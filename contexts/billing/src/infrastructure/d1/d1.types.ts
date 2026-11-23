// 只描述适配器实际使用的 D1 能力，Cloudflare Env 不进入本包（同 contexts/users 的 d1.types）。
export interface BillingSqlStatement {
  bind(...values: unknown[]): BillingSqlStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ readonly results: T[] }>;
  run(): Promise<{ readonly meta: { readonly changes: number } }>;
}

export interface BillingD1 {
  prepare(sql: string): BillingSqlStatement;
  /** 一组语句在同一事务里执行（D1 `batch`）：任一失败整批回滚。 */
  batch(statements: BillingSqlStatement[]): Promise<unknown[]>;
}
