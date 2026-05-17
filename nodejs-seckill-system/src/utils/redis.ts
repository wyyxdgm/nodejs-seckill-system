import { createClient, RedisClientType } from 'redis';
import { config } from '../config';

let redisClient: RedisClientType | null = null;

/**
 * Redis连接管理
 * 核心应用场景：
 * 1. 库存缓存（String类型）
 * 2. 分布式锁（SETNX + Lua脚本）
 * 3. 限流计数器（滑动窗口算法）
 * 4. 订单去重（Set类型）
 */
export async function initRedis(): Promise<RedisClientType> {
  if (redisClient && redisClient.isOpen) {
    return redisClient;
  }

  redisClient = createClient({
    socket: {
      host: config.redis.host,
      port: config.redis.port,
      reconnectStrategy: (retries) => {
        if (retries > 10) {
          console.error('❌ Redis重连失败，超过最大重试次数');
          return new Error('Redis连接失败');
        }
        console.log(`🔄 Redis重连中... 第${retries}次`);
        return Math.min(retries * 100, 3000); // 指数退避
      },
    },
    password: config.redis.password,
    database: config.redis.db,
  });

  redisClient.on('error', (err) => {
    console.error('❌ Redis错误:', err);
  });

  redisClient.on('connect', () => {
    console.log('✅ Redis连接成功');
  });

  await redisClient.connect();
  return redisClient;
}

export function getRedisClient(): RedisClientType {
  if (!redisClient || !redisClient.isOpen) {
    throw new Error('Redis未连接');
  }
  return redisClient;
}

/**
 * 分布式锁实现（基于SETNX）
 * 核心要点：
 * - NX: 不存在才设置
 * - PX: 毫秒级过期时间
 * - Lua脚本保证原子性
 */
export async function acquireLock(
  key: string,
  value: string,
  expireMs: number = 5000
): Promise<boolean> {
  const client = getRedisClient();
  const result = await client.set(key, value, {
    NX: true,
    PX: expireMs,
  });
  return result === 'OK';
}

/**
 * 释放锁（Lua脚本保证原子性）
 * 只有锁的持有者才能释放
 */
export async function releaseLock(key: string, value: string): Promise<boolean> {
  const client = getRedisClient();
  const script = `
    if redis.call("get", KEYS[1]) == ARGV[1] then
      return redis.call("del", KEYS[1])
    else
      return 0
    end
  `;
  const result = await client.eval(script, {
    keys: [key],
    arguments: [value],
  });
  return result === 1;
}

/**
 * 滑动窗口限流
 * 核心算法：ZSET + 时间戳
 * 精度高于固定窗口，避免边界突发
 */
export async function isRateLimited(
  key: string,
  limit: number,
  windowMs: number
): Promise<boolean> {
  const client = getRedisClient();
  const now = Date.now();
  const windowStart = now - windowMs;

  // 使用事务保证原子性
  const results = await client.multi()
    .zRemRangeByScore(key, 0, windowStart) // 移除过期记录
    .zCard(key) // 获取当前窗口内请求数
    .zAdd(key, { score: now, value: `${now}-${Math.random()}` }) // 添加当前请求
    .pExpire(key, windowMs) // 设置过期时间
    .exec();

  const count = results[1] as number;
  return count >= limit;
}
