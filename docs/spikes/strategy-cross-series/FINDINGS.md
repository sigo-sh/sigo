# SIG-200 跨币、多周期观察点的沙箱负载

2026-11-19 在 Apple M3 Max 上运行生产的 Dynamic Worker 沙箱装配和引擎，使用 Node 26.11.1、Miniflare 4.20260722.0、workerd 1.20260722.1。负载以 BTC 15m 决策，读取 ETH / SOL / HYPE 15m 和 ETH 4h。每组读取收盘价的 0–3 根偏移，合计 4 组、16 个读取组合。真实策略编译到 DSL 后通过沙箱 RPC 求值，运行 EMA、穿越与模拟成交。起跑前向逐根求值注入 5,000 根判断历史。

```sh
pnpm -F strategy sandbox:build
node docs/spikes/strategy-cross-series/probe.mjs
```

| 项目 | 35,040 根判断 K 线 | 48,960 根判断 K 线 |
| --- | ---: | ---: |
| 逐根求值 CPU，首个调用 / 200 次平均 | 20 ms / 4.80 ms | <10 ms（计数精度）/ 4.75 ms |
| 回测 CPU，首个整段 / 5 次平均 | 1,010 ms / 842 ms | 1,140 ms / 1,142 ms |
| 逐根求值完整输入 | 252,140 B | 252,140 B |
| 回测完整输入 | 6,624,189 B | 9,254,945 B |
| 观察点数值 | 429,244 | 599,764 |
| 观察点数值载荷 | 3,433,952 B | 4,798,112 B |

CPU 用 `ps` 读本机 workerd 进程实际核时增量，粒度 10 ms，包含 Loader、RPC、V8 和沙箱的开销。第二列负载复用已启动的 Dynamic Worker。输入大小用 V8 structured clone 编码估算，全部输入均经过实际本地 RPC，两个回测分别产生 153、214 笔成交。逐根观察点值固定 16 个 double（128 B），完整输入还包括现有的引擎快照。Cloudflare RPC 上限为 32 MiB。[Workers RPC](https://developers.cloudflare.com/workers/runtime-apis/rpc/#limitations)

本机实测 CPU 各低于 100 ms 与 5 s。按 [早先沙箱 spike](../strategy-dynamic-workers/FINDINGS.md#6-冷启动与-cpu) 的线上/本机 2–3 倍比率估算，本次回测仍有余量。由最接近上限的样本定 4 组选择器、16 个读取组合、最多 50,000 根判断 K 线和 600,000 个投影值。回测超限返回 `observation_data_limit`，可缩短区间或减少引用。[策略 spec §14.5](../../strategy/spec.md#145-取值口径)

本机用 Inspector 读沙箱调用后的 `Runtime.getHeapUsage`。48,960 根样本的回测 isolate 已用 JS 堆、附属堆和 backing store 合计约 25.2 MB。连续跑 200 次逐根求值后合计约 115.6 MB，V8 已分配 JS 堆约 177 MB。V8 的堆在本机长批次中继续扩张。128 MB 的上限由线上 Workers 执行，本机数据未覆盖瞬时峰值。工作进程的 RSS 同时含 Loader 与多个 isolate。上线后用现有 `sandbox_trace` 看 CPU 和 `exceededMemory`。若回测触线，先下调投影或判断根数上限，再按时间分块传入并承接引擎快照。若逐根求值频繁触线，优先压缩 5,001 根的快照列和还原时的临时数组。[Workers isolate 内存上限](https://developers.cloudflare.com/workers/platform/limits/#memory)

HL 的 K 线开盘时间使用 `t`，读归档时用引用周期计算收盘边界。UTC 聚合边界沿用仓库的原生 K 线对账实测。主 DEX perp 以归档采集的主 DEX 市场为准。[HL Candle snapshot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot) · [HL Perpetuals](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals) · [UTC 聚合实测](../hl-candle-aggregation/FINDINGS.md)
