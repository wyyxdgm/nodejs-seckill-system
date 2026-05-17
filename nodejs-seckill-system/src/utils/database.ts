import { createConnection, Connection, ConnectionOptions } from 'typeorm';
import { config } from '../config';
import { Product, Order } from '../models/Product';

let connection: Connection | null = null;

/**
 * 数据库连接管理
 * 核心要点：
 * 1. 连接池配置（connectionLimit）应对高并发
 * 2. 单例模式避免重复连接
 * 3. 自动重连机制
 */
export async function initDatabase(): Promise<Connection> {
  if (connection && connection.isConnected) {
    return connection;
  }

  const options: ConnectionOptions = {
    type: 'mysql',
    host: config.database.host,
    port: config.database.port,
    username: config.database.username,
    password: config.database.password,
    database: config.database.database,
    entities: [Product, Order],
    synchronize: config.app.env === 'development', // 生产环境禁用自动同步
    logging: config.app.env === 'development',
    extra: {
      connectionLimit: config.database.connectionLimit,
    },
    poolSize: config.database.connectionLimit,
  };

  try {
    connection = await createConnection(options);
    console.log('✅ MySQL数据库连接成功');

    // 监听连接断开事件
    connection.on('error', async (err) => {
      console.error('❌ 数据库连接错误:', err);
      connection = null;
      // 5秒后重连
      setTimeout(() => initDatabase(), 5000);
    });

    return connection;
  } catch (error) {
    console.error('❌ 数据库连接失败:', error);
    throw error;
  }
}

export function getConnection(): Connection {
  if (!connection || !connection.isConnected) {
    throw new Error('数据库未连接');
  }
  return connection;
}
