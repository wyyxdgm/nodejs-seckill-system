import * as amqp from 'amqplib';
import { config } from '../config';
import { consumeOrder } from '../services/SeckillService';

let channel: amqp.Channel | null = null;
const ORDER_QUEUE = 'seckill_orders';

/**
 * RabbitMQ连接管理
 * 核心应用场景：
 * 1. 订单异步处理（削峰填谷）
 * 2. 解耦秒杀接口和订单创建
 * 3. 消息持久化保证可靠性
 */
export async function initRabbitMQ(): Promise<amqp.Channel> {
  if (channel) {
    return channel;
  }

  try {
    const connection = await amqp.connect(config.rabbitmq.url);

    connection.on('error', (err) => {
      console.error('❌ RabbitMQ连接错误:', err);
      channel = null;
    });

    connection.on('close', () => {
      console.log('🔄 RabbitMQ连接关闭，准备重连...');
      channel = null;
      setTimeout(() => initRabbitMQ(), 5000);
    });

    channel = await connection.createChannel();

    // 声明队列（持久化）
    await channel.assertQueue(ORDER_QUEUE, {
      durable: true, // 持久化队列
    });

    // 设置预取数量（公平分发）
    await channel.prefetch(10);

    console.log('✅ RabbitMQ连接成功');

    // 启动消费者
    await startConsumer();

    return channel;
  } catch (error) {
    console.error('❌ RabbitMQ连接失败:', error);
    throw error;
  }
}

/**
 * 发布订单消息到队列
 */
export async function publishOrderMessage(orderData: any): Promise<void> {
  if (!channel) {
    throw new Error('RabbitMQ未连接');
  }

  const message = Buffer.from(JSON.stringify(orderData));

  const sent = channel.sendToQueue(ORDER_QUEUE, message, {
    persistent: true, // 消息持久化
    deliveryMode: 2, // 持久化消息
  });

  if (!sent) {
    throw new Error('消息发送失败');
  }

  console.log(`📤 订单消息已发送: ${orderData.orderNo}`);
}

/**
 * 启动消费者
 * 核心要点：
 * - 手动ACK保证消息不丢失
 * - 错误处理和重试机制
 */
async function startConsumer(): Promise<void> {
  if (!channel) return;

  await channel.consume(
    ORDER_QUEUE,
    async (msg) => {
      if (!msg) return;

      try {
        const orderData = JSON.parse(msg.content.toString());
        console.log(`📥 收到订单消息: ${orderData.orderNo}`);

        // 处理订单
        await consumeOrder(orderData);

        // 手动ACK确认
        channel!.ack(msg);
      } catch (error: any) {
        console.error('❌ 订单处理失败:', error.message);

        // 拒绝消息并重新入队（最多重试3次）
        const headers = msg.properties.headers || {};
        const retryCount = headers['x-retry-count'] || 0;

        if (retryCount < 3) {
          channel!.nack(msg, false, true); // 重新入队
          console.log(`🔄 消息重新入队，重试次数: ${retryCount + 1}`);
        } else {
          channel!.ack(msg); // 超过重试次数，确认消息（避免死循环）
          console.error('❌ 消息重试次数超限，已丢弃');
        }
      }
    },
    {
      noAck: false, // 手动ACK
    }
  );

  console.log('🎧 订单消费者已启动');
}
