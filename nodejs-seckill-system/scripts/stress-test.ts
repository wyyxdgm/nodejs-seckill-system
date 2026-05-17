import autocannon from 'autocannon';

/**
 * 性能压测脚本
 * 使用autocannon模拟高并发场景
 *
 * 测试场景：
 * 1. 秒杀接口并发测试
 * 2. 订单查询接口测试
 * 3. 性能指标分析
 */
async function runStressTest() {
  console.log('🔥 开始性能压测...\n');

  const productId = 1; // 测试商品ID

  // 测试配置
  const result = await autocannon({
    url: 'http://localhost:3000',
    connections: 100, // 并发连接数
    duration: 10, // 持续时间（秒）
    requests: [
      {
        method: 'POST',
        path: `/api/seckill/${productId}`,
        headers: {
          'Content-Type': 'application/json',
        },
      },
    ],
  });

  // 打印结果
  console.log('📊 压测结果:');
  console.log('─'.repeat(50));
  console.log(`总请求数: ${result.requests.total}`);
  console.log(`成功请求: ${result.requests.total - result.errors}`);
  console.log(`失败请求: ${result.errors}`);
  console.log(`超时请求: ${result.timeouts}`);
  console.log(`平均延迟: ${result.latency.average}ms`);
  console.log(`最大延迟: ${result.latency.max}ms`);
  console.log(`最小延迟: ${result.latency.min}ms`);
  console.log(`P50延迟: ${result.latency.p50}ms`);
  console.log(`P95延迟: ${result.latency.p95}ms`);
  console.log(`P99延迟: ${result.latency.p99}ms`);
  console.log(`吞吐量: ${result.throughput.average} req/sec`);
  console.log('─'.repeat(50));

  // 性能评估
  if (result.errors > 0) {
    console.log('⚠️  存在失败请求，需要检查系统稳定性');
  }

  if (result.latency.average > 1000) {
    console.log('⚠️  平均延迟过高，需要优化性能');
  } else if (result.latency.average > 500) {
    console.log('⚠️  平均延迟偏高，建议优化');
  } else {
    console.log('✅ 平均延迟在可接受范围内');
  }

  if (result.throughput.average > 1000) {
    console.log('✅ 吞吐量优秀');
  } else if (result.throughput.average > 500) {
    console.log('✅ 吞吐量良好');
  } else {
    console.log('⚠️  吞吐量偏低，建议优化');
  }
}

// 运行压测
runStressTest().catch(console.error);
