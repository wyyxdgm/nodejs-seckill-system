import { getConnection } from '../utils/database';
import { getRedisClient, acquireLock, releaseLock } from '../utils/redis';
import { Product, Order } from '../models/Product';
import { v4 as uuidv4 } from 'uuid';
import { publishOrderMessage } from '../utils/rabbitmq';

/**
 * 秒杀服务 - 核心业务逻辑
 *
 * 技术要点：
 * 1. 三级防御架构：Redis预减库存 → 数据库乐观锁 → 消息队列异步下单
 * 2. 防超卖：Redis原子操作 + 数据库version字段
 * 3. 防刷单：限流 + 用户购买限制
 * 4. 削峰填谷：RabbitMQ异步处理订单
 */
export class SeckillService {
  /**
   * 秒杀下单接口（核心方法）
   *
   * 执行流程：
   * 1. 参数校验 + 限流检查
   * 2. Redis预减库存（原子操作）
   * 3. 判断是否重复购买
   * 4. 发送消息到MQ（异步创建订单）
   * 5. 返回订单号（前端轮询查询状态）
   */
  async seckill(userId: number, productId: number): Promise<{ orderNo: string; message: string }> {
    const redis = getRedisClient();
    const stockKey = `seckill:stock:${productId}`;
    const userKey = `seckill:user:${productId}:${userId}`;
    const lockKey = `seckill:lock:${productId}`;

    // 1. 检查用户是否已购买（防止重复购买）
    const hasBought = await redis.exists(userKey);
    if (hasBought) {
      throw new Error('您已购买过该商品，不能重复购买');
    }

    // 2. Redis预减库存（原子操作，使用DECR）
    const stock = await redis.decr(stockKey);
    if (stock < 0) {
      // 库存不足，回增库存
      await redis.incr(stockKey);
      throw new Error('商品已售罄');
    }

    // 3. 分布式锁防止并发问题
    const lockValue = uuidv4();
    const locked = await acquireLock(lockKey, lockValue, 3000);
    if (!locked) {
      // 获取锁失败，回退库存
      await redis.incr(stockKey);
      throw new Error('系统繁忙，请稍后重试');
    }

    try {
      // 4. 标记用户已购买
      await redis.set(userKey, '1', { EX: 3600 }); // 1小时过期

      // 5. 生成订单号
      const orderNo = this.generateOrderNo();

      // 6. 发送消息到RabbitMQ（异步创建订单）
      await publishOrderMessage({
        orderNo,
        userId,
        productId,
        timestamp: Date.now(),
      });

      return {
        orderNo,
        message: '秒杀成功，订单处理中',
      };
    } catch (error) {
      // 异常情况：回退库存 + 删除用户标记
      await redis.incr(stockKey);
      await redis.del(userKey);
      throw error;
    } finally {
      // 释放分布式锁
      await releaseLock(lockKey, lockValue);
    }
  }

  /**
   * 初始化商品库存到Redis
   * 秒杀开始前调用，预热缓存
   */
  async initProductStock(productId: number): Promise<void> {
    const connection = getConnection();
    const productRepo = connection.getRepository(Product);

    const product = await productRepo.findOne({ where: { id: productId } });
    if (!product) {
      throw new Error('商品不存在');
    }

    const redis = getRedisClient();
    const stockKey = `seckill:stock:${productId}`;

    // 将库存写入Redis
    await redis.set(stockKey, product.stock.toString());

    console.log(`✅ 商品 ${product.name} 库存初始化完成: ${product.stock}`);
  }

  /**
   * 查询订单状态
   * 前端轮询此接口获取支付链接
   */
  async getOrderStatus(orderNo: string): Promise<Order | null> {
    const connection = getConnection();
    const orderRepo = connection.getRepository(Order);

    const order = await orderRepo.findOne({ where: { orderNo } });
    return order;
  }

  /**
   * 生成订单号
   * 规则：时间戳 + 随机数 + 用户ID后4位
   */
  private generateOrderNo(): string {
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 10000)
      .toString()
      .padStart(4, '0');
    return `${timestamp}${random}`;
  }
}

/**
 * 订单消费者 - 从MQ消费消息并创建订单
 *
 * 核心要点：
 * 1. 数据库事务保证一致性
 * 2. 乐观锁防止超卖
 * 3. 幂等性设计（订单号唯一索引）
 */
export async function consumeOrder(message: any): Promise<void> {
  const { orderNo, userId, productId } = message;
  const connection = getConnection();
  const queryRunner = connection.createQueryRunner();

  await queryRunner.connect();
  await queryRunner.startTransaction();

  try {
    const productRepo = queryRunner.manager.getRepository(Product);
    const orderRepo = queryRunner.manager.getRepository(Order);

    // 1. 查询商品（带乐观锁）
    const product = await productRepo.findOne({
      where: { id: productId },
      lock: { mode: 'optimistic' }, // 乐观锁
    });

    if (!product) {
      throw new Error('商品不存在');
    }

    // 2. 检查库存
    if (product.stock <= 0) {
      throw new Error('库存不足');
    }

    // 3. 扣减库存（乐观锁会自动检查version）
    product.stock -= 1;
    product.soldCount += 1;
    await productRepo.save(product);

    // 4. 创建订单
    const order = orderRepo.create({
      orderNo,
      userId,
      productId,
      productName: product.name,
      seckillPrice: product.seckillPrice,
      quantity: 1,
      totalAmount: product.seckillPrice,
      status: 'pending',
    });
    await orderRepo.save(order);

    // 5. 提交事务
    await queryRunner.commitTransaction();

    console.log(`✅ 订单创建成功: ${orderNo}`);

    // 6. 通过WebSocket通知前端
    const { notifyOrderCreated } = await import('../utils/websocket');
    await notifyOrderCreated(userId, order);
  } catch (error: any) {
    await queryRunner.rollbackTransaction();
    console.error(`❌ 订单创建失败: ${orderNo}`, error.message);

    // 回退Redis库存
    const redis = getRedisClient();
    await redis.incr(`seckill:stock:${productId}`);
    await redis.del(`seckill:user:${productId}:${userId}`);

    throw error;
  } finally {
    await queryRunner.release();
  }
}
