import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { Order } from '../models/Product';

let io: Server | null = null;

/**
 * WebSocket服务
 * 核心应用场景：
 * 1. 订单状态实时推送
 * 2. 秒杀成功通知
 * 3. 支付结果通知
 */
export function initWebSocket(httpServer: HttpServer): Server {
  if (io) {
    return io;
  }

  io = new Server(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST'],
    },
    transports: ['websocket', 'polling'],
  });

  io.on('connection', (socket: Socket) => {
    console.log(`🔌 客户端连接: ${socket.id}`);

    // 用户加入房间（按userId分组）
    socket.on('join', (userId: string) => {
      socket.join(`user:${userId}`);
      console.log(`👤 用户 ${userId} 加入房间`);
    });

    // 心跳检测
    socket.on('ping', () => {
      socket.emit('pong');
    });

    socket.on('disconnect', () => {
      console.log(`❌ 客户端断开: ${socket.id}`);
    });
  });

  console.log('✅ WebSocket服务已启动');
  return io;
}

/**
 * 通知用户订单创建成功
 */
export async function notifyOrderCreated(userId: number, order: Order): Promise<void> {
  if (!io) {
    console.warn('WebSocket未初始化');
    return;
  }

  io.to(`user:${userId}`).emit('order:created', {
    orderNo: order.orderNo,
    productName: order.productName,
    totalAmount: order.totalAmount,
    status: order.status,
    message: '秒杀成功！请尽快完成支付',
  });

  console.log(`📢 已通知用户 ${userId}: 订单 ${order.orderNo} 创建成功`);
}

/**
 * 通知用户支付结果
 */
export async function notifyPaymentResult(
  userId: number,
  orderNo: string,
  success: boolean
): Promise<void> {
  if (!io) {
    return;
  }

  io.to(`user:${userId}`).emit('payment:result', {
    orderNo,
    success,
    message: success ? '支付成功' : '支付失败',
  });
}

export function getIO(): Server {
  if (!io) {
    throw new Error('WebSocket未初始化');
  }
  return io;
}
