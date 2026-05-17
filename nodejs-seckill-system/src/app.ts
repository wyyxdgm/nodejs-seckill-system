import express, { Express, Request, Response } from 'express';
import http from 'http';
import { config } from './config';
import { initDatabase } from './utils/database';
import { initRedis } from './utils/redis';
import { initRabbitMQ } from './utils/rabbitmq';
import { initWebSocket } from './utils/websocket';
import {
  securityMiddleware,
  requestLogger,
  errorHandler,
  notFoundHandler,
} from './middlewares/security';
import { SeckillController } from './controllers/SeckillController';

const app: Express = express();
const server = http.createServer(app);

// 控制器实例
const seckillController = new SeckillController();

/**
 * 中间件配置
 */
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(securityMiddleware);
app.use(requestLogger);

/**
 * 路由配置
 */
const router = express.Router();

// 健康检查
router.get('/health', (req: Request, res: Response) => {
  res.json({
    success: true,
    message: '服务运行正常',
    timestamp: new Date().toISOString(),
    env: config.app.env,
  });
});

// 秒杀接口
router.post('/seckill/:productId', seckillController.seckill);

// 订单查询
router.get('/order/:orderNo', seckillController.getOrderStatus);

// 支付接口
router.post('/payment/pay', seckillController.createPayment);

// 微信支付回调
router.post('/payment/wechat/notify', seckillController.wechatNotify);

// 初始化库存（测试用）
router.post('/init/:productId', seckillController.initStock);

app.use('/api', router);

// 404处理
app.use(notFoundHandler);

// 错误处理
app.use(errorHandler);

/**
 * 启动服务
 */
async function startServer() {
  try {
    console.log('🚀 正在启动服务...');

    // 1. 初始化数据库
    await initDatabase();

    // 2. 初始化Redis
    await initRedis();

    // 3. 初始化RabbitMQ
    await initRabbitMQ();

    // 4. 初始化WebSocket
    initWebSocket(server);

    // 5. 启动HTTP服务
    server.listen(config.app.port, () => {
      console.log(`✅ 服务启动成功: http://localhost:${config.app.port}`);
      console.log(`📝 环境: ${config.app.env}`);
      console.log(`🔧 集群模式: ${config.app.clusterMode ? '已启用' : '未启用'}`);
    });
  } catch (error) {
    console.error('❌ 服务启动失败:', error);
    process.exit(1);
  }
}

/**
 * 优雅关闭
 */
process.on('SIGTERM', () => {
  console.log('📴 收到SIGTERM信号，正在关闭服务...');
  server.close(() => {
    console.log('✅ 服务已关闭');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('📴 收到SIGINT信号，正在关闭服务...');
  server.close(() => {
    console.log('✅ 服务已关闭');
    process.exit(0);
  });
});

// 启动服务
startServer();

export { app, server };
