/** 平台 storage 端口：web 注入 `localStorage`（同步），mobile 注入 `expo-sqlite/kv-store`（异步），测试注入内存实现。 */
export type MaybePromise<Value> = Value | Promise<Value>;

export interface MarketSelectorStorage {
  readonly getItem: (key: string) => MaybePromise<string | null>;
  readonly setItem: (key: string, value: string) => MaybePromise<void>;
  readonly removeItem: (key: string) => MaybePromise<void>;
}

export function isPromiseLike<Value>(value: unknown): value is PromiseLike<Value> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "then" in value &&
    typeof value.then === "function"
  );
}
