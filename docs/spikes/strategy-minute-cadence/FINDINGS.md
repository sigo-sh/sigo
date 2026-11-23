# SIG-206 1m 判断周期的成本实测

## 方法

- 本机测：Node 26，Apple M3 Max。用真引擎（`stepEngine` / `warmupEngine` / `runBacktest`）和 HL mainnet BTC 1m 样例（2026-11-17 整天）代替沙箱。
- 没部署，线上沙箱没测；Worker 不部署是本票的约束。
- 脚本：[`measure.mts`](./measure.mts)。原始结果：[`results/local.json`](./results/local.json)。
- 复跑：在 `contexts/strategy` 下执行 `../../node_modules/.bin/tsx ../../docs/spikes/strategy-minute-cadence/measure.mts`。
- 脚本：结构化示例和三个官方模板，杠杆 3。
- 一天 1m 部署的模拟：
  - 先用 5000 根预热，再推进 1,440 根。
  - 每根把输入和输出各过一遍 JSON，近似 RPC 的序列化。
- 回测：8,640 / 35,040 / 43,200 / 100,800 根，1m 样例日循环接出来。
- SQLite 行数：用部署用例测试装配（node:sqlite）推进 120 根 1m，比 `total_changes()` 前后差。

## 结果

| 项 | 实测 |
|---|---|
| 1m 部署每天进沙箱 | 1,440 次（每根收盘一次 RPC，15m 是 96 次） |
| 引擎每根 CPU | p50 约 0.45 ms，p95 约 1.75 ms，最大 4–59 ms（偶发 GC），一天合计 0.84–1.04 s |
| 每次进出沙箱的快照 | 约 170 KB（带最近 5000 根），JSON 往返约 2 ms / 次，一天约 2.8–3.0 s |
| 预热 5000 根 | 6–28 ms |
| 1m 回测 43,200 根（30 天） | CPU 0.4–1.15 s，行情 5.1 MB |
| 1m 回测 100,800 根（70 天） | CPU 0.9–2.1 s，行情 12 MB |
| 每根 SQLite 行改动 | 约 2.7 行（部署行、权益点、事件）。加上索引与 `setAlarm`，估约 5–6 个计费行 |

- 两次运行（2026-11-19）的数在上表区间内。
- 线上 CPU 比本机慢，按 SIGLA-1865 的线上与本机对照，大约慢 1–2 倍（[strategy-dynamic-workers FINDINGS §6–7](../strategy-dynamic-workers/FINDINGS.md)）。

## 结论

- 单根求值离 100 ms 上限很远。一个 1m 部署一天约 $0.0135，一个月约 $0.41，超出包含额度后计。
  - 最大的两项是 SQLite 写（约 $0.008 / 天）和 R2 读（每次推进约 8 次，一天约 11,520 次、约 $0.0041），沙箱请求和 CPU 合计约 $0.0005 / 天。
  - 单价：[Dynamic Workers](https://developers.cloudflare.com/dynamic-workers/pricing/)、[Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/)、[R2](https://developers.cloudflare.com/r2/pricing/)。
  - 明细见 spec §14.7。
- 回测：1m 一次最多读 30 天、5m 最多 90 天。依据是线上单次回测 5 s CPU、沙箱 128 MB 内存和 RPC 载荷要留余量，而 100,800 根本机已到 2 s、12 MB。
- 待线上复核：部署之后用 tail `cpuTime` 核一天的沙箱 CPU，以及 DO 计费行写的实际数。
