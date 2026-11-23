/**
 * 账户模式（HL `userAbstraction`）读的 React Query key 前缀：`useAccountMode` 按它缓存，
 * perps 下单票据按它订阅缓存更新并读当帧模式（跨 context 经 `/server` 门取，ADR-0323 §5）。
 */
export const ACCOUNT_MODE_QUERY_KEY = ["account", "abstraction"] as const;
