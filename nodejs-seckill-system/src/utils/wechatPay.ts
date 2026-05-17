import crypto from 'crypto';
import axios from 'axios';
import xml2js from 'xml2js';
import { config } from '../config';
import { getConnection } from '../utils/database';
import { Order } from '../models/Product';
import { notifyPaymentResult } from './websocket';

/**
 * 微信支付服务
 * 核心流程：
 * 1. 统一下单API → 获取prepay_id
 * 2. 前端调起支付 → H5/JSAPI
 * 3. 支付回调通知 → 验签 + 更新订单状态
 *
 * 安全要点：
 * - 签名算法（MD5/HMAC-SHA256）
 * - 回调验签（防止伪造通知）
 * - 幂等性处理（订单号唯一）
 */
export class WechatPayService {
  private appId: string;
  private mchId: string;
  private apiKey: string;
  private notifyUrl: string;

  constructor() {
    this.appId = config.wechat.appId;
    this.mchId = config.wechat.mchId;
    this.apiKey = config.wechat.apiKey;
    this.notifyUrl = config.wechat.notifyUrl;
  }

  /**
   * 统一下单
   * 文档：https://pay.weixin.qq.com/wiki/doc/api/jsapi.php?chapter=9_1
   */
  async unifiedOrder(
    orderNo: string,
    totalFee: number,
    body: string,
    clientIp: string,
    openid?: string
  ): Promise<{ prepayId: string; payParams: any }> {
    const params: any = {
      appid: this.appId,
      mch_id: this.mchId,
      nonce_str: this.generateNonceStr(),
      body,
      out_trade_no: orderNo,
      total_fee: Math.floor(totalFee * 100), // 单位：分
      spbill_create_ip: clientIp,
      notify_url: this.notifyUrl,
      trade_type: openid ? 'JSAPI' : 'NATIVE',
    };

    if (openid) {
      params.openid = openid;
    }

    // 生成签名
    params.sign = this.generateSignature(params);

    // 转换为XML
    const xml = this.buildXml(params);

    try {
      // 调用微信统一下单API
      const response = await axios.post(
        'https://api.mch.weixin.qq.com/pay/unifiedorder',
        xml,
        {
          headers: { 'Content-Type': 'application/xml' },
        }
      );

      // 解析XML响应
      const result = await this.parseXml(response.data);

      if (result.return_code !== 'SUCCESS' || result.result_code !== 'SUCCESS') {
        throw new Error(result.return_msg || '统一下单失败');
      }

      const prepayId = result.prepay_id;

      // 生成前端支付参数
      const payParams = this.generatePayParams(prepayId);

      return { prepayId, payParams };
    } catch (error: any) {
      console.error('❌ 统一下单失败:', error.message);
      throw new Error('支付下单失败');
    }
  }

  /**
   * 处理支付回调通知
   * 核心要点：
   * 1. 验证签名（防止伪造）
   * 2. 幂等性处理（避免重复更新）
   * 3. 更新订单状态
   */
  async handleNotify(xmlData: string): Promise<string> {
    try {
      const data = await this.parseXml(xmlData);

      // 1. 验证签名
      if (!this.verifySignature(data)) {
        console.error('❌ 签名验证失败');
        return this.buildFailXml('签名验证失败');
      }

      // 2. 检查支付结果
      if (data.return_code !== 'SUCCESS' || data.result_code !== 'SUCCESS') {
        return this.buildFailXml('支付失败');
      }

      const orderNo = data.out_trade_no;
      const transactionId = data.transaction_id;

      // 3. 更新订单状态（幂等性处理）
      const connection = getConnection();
      const orderRepo = connection.getRepository(Order);

      const order = await orderRepo.findOne({ where: { orderNo } });
      if (!order) {
        return this.buildFailXml('订单不存在');
      }

      // 已支付订单直接返回成功（幂等性）
      if (order.status === 'paid') {
        return this.buildSuccessXml();
      }

      // 更新订单状态
      order.status = 'paid';
      order.paidAt = new Date();
      order.transactionId = transactionId;
      await orderRepo.save(order);

      console.log(`✅ 订单支付成功: ${orderNo}, 交易号: ${transactionId}`);

      // 4. WebSocket通知用户
      await notifyPaymentResult(order.userId, orderNo, true);

      return this.buildSuccessXml();
    } catch (error: any) {
      console.error('❌ 处理支付回调失败:', error.message);
      return this.buildFailXml('处理失败');
    }
  }

  /**
   * 申请退款
   */
  async refund(orderNo: string, refundFee: number, totalFee: number): Promise<void> {
    const params: any = {
      appid: this.appId,
      mch_id: this.mchId,
      nonce_str: this.generateNonceStr(),
      out_trade_no: orderNo,
      out_refund_no: `refund_${orderNo}`,
      total_fee: Math.floor(totalFee * 100),
      refund_fee: Math.floor(refundFee * 100),
    };

    params.sign = this.generateSignature(params);

    const xml = this.buildXml(params);

    // 注意：退款需要双向证书（apiclient_cert.pem, apiclient_key.pem）
    // 生产环境需要配置证书
    const response = await axios.post(
      'https://api.mch.weixin.qq.com/secapi/pay/refund',
      xml,
      {
        headers: { 'Content-Type': 'application/xml' },
        // httpsAgent: new https.Agent({
        //   cert: fs.readFileSync('path/to/cert.pem'),
        //   key: fs.readFileSync('path/to/key.pem'),
        // }),
      }
    );

    const result = await this.parseXml(response.data);

    if (result.return_code !== 'SUCCESS' || result.result_code !== 'SUCCESS') {
      throw new Error(result.return_msg || '退款失败');
    }

    console.log(`✅ 退款成功: ${orderNo}`);
  }

  /**
   * 生成签名
   * 算法：MD5(params + key)
   */
  private generateSignature(params: any): string {
    // 1. 按字典序排序参数
    const sortedKeys = Object.keys(params).sort();

    // 2. 拼接字符串
    const stringA = sortedKeys
      .filter((key) => params[key] !== '' && key !== 'sign')
      .map((key) => `${key}=${params[key]}`)
      .join('&');

    // 3. 拼接API密钥
    const stringSignTemp = `${stringA}&key=${this.apiKey}`;

    // 4. MD5加密并转大写
    const sign = crypto.createHash('md5').update(stringSignTemp).digest('hex').toUpperCase();

    return sign;
  }

  /**
   * 验证签名
   */
  private verifySignature(params: any): boolean {
    const sign = params.sign;
    const calculatedSign = this.generateSignature(params);
    return sign === calculatedSign;
  }

  /**
   * 生成前端支付参数（JSAPI）
   */
  private generatePayParams(prepayId: string): any {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonceStr = this.generateNonceStr();
    const packageStr = `prepay_id=${prepayId}`;

    const params = {
      appId: this.appId,
      timeStamp: timestamp,
      nonceStr,
      package: packageStr,
      signType: 'MD5',
    };

    const paySign = this.generateSignature(params);

    return {
      ...params,
      paySign,
    };
  }

  /**
   * 生成随机字符串
   */
  private generateNonceStr(length = 32): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  }

  /**
   * 构建XML
   */
  private buildXml(params: any): string {
    let xml = '<xml>';
    for (const key in params) {
      xml += `<${key}><![CDATA[${params[key]}]]></${key}>`;
    }
    xml += '</xml>';
    return xml;
  }

  /**
   * 解析XML
   */
  private async parseXml(xml: string): Promise<any> {
    const parser = new xml2js.Parser({ explicitArray: false });
    const result = await parser.parseStringPromise(xml);
    return result.xml;
  }

  /**
   * 构建成功响应XML
   */
  private buildSuccessXml(): string {
    return `<xml><return_code><![CDATA[SUCCESS]]></return_code><return_msg><![CDATA[OK]]></return_msg></xml>`;
  }

  /**
   * 构建失败响应XML
   */
  private buildFailXml(msg: string): string {
    return `<xml><return_code><![CDATA[FAIL]]></return_code><return_msg><![CDATA[${msg}]]></return_msg></xml>`;
  }
}
