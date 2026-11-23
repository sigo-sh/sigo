// 沙箱的 CPU 上限（spec §2；SIGLA-1865 FINDINGS §7 按线上实测校准）：
// - 单次求值 100 ms：线上 1000 根三指标 + BigNumber 冷调用 p95 4–5 ms，余量 ≥ 20 倍。模拟部署逐根推进时用（SIGLA-1877）。
// - 单次回测 5 s（spec 原定 30 s，收紧）：线上 1 年 15m（35k 根）48–110 ms，最长可回溯的 15m 段推算 ≤ 150 ms，余量 30 倍以上。
//   模拟部署启动时的预热（最多 5000 根，SIGLA-1877）也走这一档。
// `cpuMs` 是兜底不是精确的闸：新 isolate 第一次超限要烧到约 2 s + 2 × cpuMs 才掐（FINDINGS §2）。本地 workerd 不执行它。
export const SANDBOX_CPU_MS = { evaluate: 100, backtest: 5_000 } as const;

/** Dynamic Worker 的兼容日期：和本 Worker 一致（本地 / 测试池的 workerd 只认不晚于自己版本的日期）。 */
export const GUEST_COMPATIBILITY_DATE = "2026-07-20";

/**
 * 关掉 Node 兼容层：开着时 `node:process` 的 hrtime、`node:crypto` 能直接拿到时间和随机数（FINDINGS §3 第 4 条）。
 * compat date ≥ 2026-08-04 时 `nodejs_compat` 默认开启，这里显式关，日期往后挪也不会漏。
 */
export const GUEST_COMPATIBILITY_FLAGS = ["no_nodejs_compat", "no_nodejs_compat_v2"] as const;
