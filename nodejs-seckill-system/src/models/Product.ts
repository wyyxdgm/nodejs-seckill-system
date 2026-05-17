import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

/**
 * 商品实体
 * 核心字段设计考虑：
 * - stock: 库存数量，秒杀核心字段
 * - version: 乐观锁版本号，防止超卖
 */
@Entity('products')
export class Product {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column({ length: 200 })
  @Index()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  price: number;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  seckillPrice: number;

  @Column({ type: 'int' })
  stock: number;

  @Column({ type: 'int', default: 0 })
  soldCount: number;

  @Column({ type: 'int', default: 0 })
  version: number; // 乐观锁

  @Column({ type: 'datetime' })
  startTime: Date;

  @Column({ type: 'datetime' })
  endTime: Date;

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

/**
 * 订单实体
 * 设计要点：
 * - status: 订单状态机（待支付→已支付→已发货→已完成/已取消）
 * - orderNo: 订单号，唯一索引，用于幂等性校验
 */
@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column({ length: 64, unique: true })
  @Index()
  orderNo: string;

  @Column()
  userId: number;

  @Column()
  productId: number;

  @Column({ length: 200 })
  productName: string;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  seckillPrice: number;

  @Column({ type: 'int' })
  quantity: number;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  totalAmount: number;

  @Column({
    type: 'enum',
    enum: ['pending', 'paid', 'shipped', 'completed', 'cancelled'],
    default: 'pending'
  })
  @Index()
  status: string;

  @Column({ type: 'datetime', nullable: true })
  paidAt: Date;

  @Column({ length: 64, nullable: true })
  transactionId: string; // 微信支付交易号

  @CreateDateColumn()
  @Index()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
