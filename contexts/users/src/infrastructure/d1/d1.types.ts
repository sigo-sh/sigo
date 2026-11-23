// 只描述适配器实际使用的 D1 能力，Cloudflare Env 不进入应用层。
export interface UserSqlResult<T = Record<string, unknown>> {
  readonly results: T[];
  readonly meta: { readonly changes: number };
}

export interface UserSqlStatement {
  bind(...values: unknown[]): UserSqlStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<UserSqlResult<T>>;
  run(): Promise<UserSqlResult>;
}

export interface UserD1Session {
  prepare(sql: string): UserSqlStatement;
  batch<T = Record<string, unknown>>(statements: UserSqlStatement[]): Promise<UserSqlResult<T>[]>;
}
