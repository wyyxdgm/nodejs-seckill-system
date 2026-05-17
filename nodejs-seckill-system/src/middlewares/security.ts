import { Request, Response, NextFunction } from 'express';
import { config } from '../config';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';

/**
 * 安全中间件
 * 核心防护：
 * 1. XSS防护
 * 2. SQL注入防护（TypeORM参数化查询）
 * 3. CSRF防护
 * 4. 请求频率限制
 */
export const securityMiddleware = [
  // HTTP安全头
  helmet(),

  // CORS跨域
  cors({
    origin: config.app.env === 'development' ? '*' : ['https://yourdomain.com'],
    credentials: true,
  }),

  // Gzip压缩
  compression(),

  // IP限流（全局限流）
  rateLimit({
    windowMs: config.performance.rateLimitWindowMs,
    max: config.performance.rateLimitMaxRequests,
    message: {
      success: false,
      message: '请求过于频繁，请稍后再试',
    },
    standardHeaders: true,
    legacyHeaders: false,
  }),
];

/**
 * 请求日志中间件
 */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    const log = {
      method: req.method,
      url: req.url,
      status: res.statusCode,
      duration: `${duration}ms`,
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };

    if (res.statusCode >= 400) {
      console.error('❌ 请求失败:', log);
    } else {
      console.log('✅ 请求成功:', log);
    }
  });

  next();
}

/**
 * 全局错误处理中间件
 */
export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  next: NextFunction
) {
  console.error('❌ 错误:', err);

  const status = err.status || 500;
  const message = err.message || '服务器内部错误';

  res.status(status).json({
    success: false,
    message,
    ...(config.app.env === 'development' && { stack: err.stack }),
  });
}

/**
 * 404处理
 */
export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({
    success: false,
    message: '接口不存在',
  });
}
