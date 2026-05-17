import { Request, Response, NextFunction } from 'express';
import { SeckillService } from '../services/SeckillService';
import { WechatPayService } from '../utils/wechatPay';
import { isRateLimited } from '../utils/redis';

const seckillService = new SeckillService();
const wechatPayService = new WechatPayService();

/**
 * 秒杀控制器
 * 核心接口：
 * 1. POST /api/seckill/:productId - 秒杀下单
 * 2. GET /api/order/:orderNo - 查询订单状态
 * 3. POST /api/payment/pay - 发起支付
 */
export class SeckillController {
  /**
   * 秒杀下单接口
   * 核心流程：
   * 1. 限流检查（滑动窗口算法）
   * 2. 调用秒杀服务
   * 3. 返回订单号
   */
  async seckill(req: Request, res: Response, next: NextFunction) {
    try {
      const { productId } = req.params;
      const userId = (req as any).user?.id || 1; // 模拟用户ID

      // 1. 限流检查（每用户每分钟最多10次）
      const rateLimitKey = `rate_limit:seckill:${userId}`;
      const limited = await isRateLimited(rateLimitKey, 10, 60000);
      if (limited) {
        return res.status(429).json({
          success: false,
          message: '操作过于频繁，请稍后再试',
        });
      }

      // 2. 调用秒杀服务
      const result = await seckillService.seckill(userId, parseInt(productId));

      res.json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      next(error);
    }
  }

  /**
   * 查询订单状态
   */
  async getOrderStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { orderNo } = req.params;

      const order = await seckillService.getOrderStatus(orderNo);

      if (!order) {
        return res.status(404).json({
          success: false,
          message: '订单不存在',
        });
      }

      res.json({
        success: true,
        data: order,
      });
    } catch (error: any) {
      next(error);
    }
  }

  /**
   * 发起支付
   */
  async createPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const { orderNo } = req.body;
      const clientIp = req.ip;

      // 查询订单
      const order = await seckillService.getOrderStatus(orderNo);
      if (!order) {
        return res.status(404).json({
          success: false,
          message: '订单不存在',
        });
      }

      if (order.status !== 'pending') {
        return res.status(400).json({
          success: false,
          message: '订单状态不正确',
        });
      }

      // 调用微信支付
      const { prepayId, payParams } = await wechatPayService.unifiedOrder(
        orderNo,
        order.totalAmount,
        order.productName,
        clientIp
      );

      res.json({
        success: true,
        data: {
          prepayId,
          payParams,
        },
      });
    } catch (error: any) {
      next(error);
    }
  }

  /**
   * 微信支付回调
   */
  async wechatNotify(req: Request, res: Response, next: NextFunction) {
    try {
      const xmlData = req.body;
      const result = await wechatPayService.handleNotify(xmlData);
      res.set('Content-Type', 'application/xml');
      res.send(result);
    } catch (error: any) {
      next(error);
    }
  }

  /**
   * 初始化商品库存（测试用）
   */
  async initStock(req: Request, res: Response, next: NextFunction) {
    try {
      const { productId } = req.params;
      await seckillService.initProductStock(parseInt(productId));

      res.json({
        success: true,
        message: '库存初始化成功',
      });
    } catch (error: any) {
      next(error);
    }
  }
}
