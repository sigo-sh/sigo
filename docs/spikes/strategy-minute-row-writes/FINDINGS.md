# SIG-224｜策略采集 SQLite 行写实测

179 币的 1m 缓冲从 **54,129,600 行 / 30 天**降至 **559,440 行 / 30 天**，减少 **98.97%**。稳定采集时，即使所有 179 币每分钟都有数据，这部分也只占 Workers Paid 月包含额度的约 **1.12%**。按超额单价等值是 $54.13 → $0.56。实际账单取决于该账户的总用量。[Cloudflare DO 定价](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [Cloudflare D1 行与索引计量](https://developers.cloudflare.com/d1/platform/pricing/)

## 1m 缓冲

取 24 个顺序小时，每小时让 179 币各收 60 根，按现行上限每批确认 12 个已结束的小时块。将每个块保留期结束后的清理计回所属小时，每分钟推进一次清理水位。实测仓储语句的 `cursor.rowsWritten`，涵盖游标、封存和清理。初始化、REST 回补、断线重试、HL 权重账、alarm 与 R2 I/O 另计。数据是固定样例，存储是真 workerd SQLite。

| 行写阶段 | v6 每小时 | v7 每小时 | v6 每天 | v7 每天 |
| --- | ---: | ---: | ---: | ---: |
| 收盘入库 + 游标 | 53,700 | 120 | 1,288,800 | 2,880 |
| 合并批次 + 封存确认 | 10,740 | 418 | 257,760 | 10,032 |
| 清理 | 10,740 | 239 | 257,760 | 5,736 |
| 总计 | **75,180** | **777** | **1,804,320** | **18,648** |

- v6 每分钟每币入库与推进游标实测共 5 行。封存标记和删除各实测 1 行。表里采用 workerd 返回的计数，索引开销以该计数为准。
- v7 每分钟跨币只写一个 SQLite 批次，同事务一次推进游标。UTC 小时结束后将批次合并成按币小时块，合并与回收批次同事务。R2 成功后每币只确认一次，整小时过期后整块删除。裁剪水位保留分钟级读取边界。
- 去掉索引或每分钟改写每币的小时行仍有至少 7,732,800 次月写。跨币合写让刚收盘的根仍可立即读，持久化批次在 DO 重启后仍可用。REST 回补直接生成按币小时块，写入随小时数增长。WS 补到迟来的分钟会增加批次写，冷启动与故障场景请结合线上行写指标估算。
- 盘中检查和 `recentMinutes` 同时读取跨币批次和按币小时块，连续归档里的实测根优先于本地合成行。R2 固定键、内容与读端接口沿用现状。

### 停住币的额外行写

WS 超过 2 根不推的币约每 5 分钟发一次 REST 探测。独立深审实测，空返回每次约写 4.9 行，包括带索引和自增的权重流水、清旧和游标 JSONB 写入。按 30 天折算约 4.2 万行 / 币，10–20 个币持续停住约增加 42–85 万行，和 1m 稳态实测同量级。Workers Paid 超出包含额度后为 $1 / 百万行，按单价折合 $0.42–$0.85。上线后用生产 DO 的 `rowsWritten` 核对停住币数、探测频率和实际写入，再决定是否优化。[Cloudflare DO 定价](https://developers.cloudflare.com/durable-objects/platform/pricing/)

复测命令在仓库根运行，用同一夹具跑旧实现和当前实现。Miniflare 4.20260722.0 / workerd 1.20260722.1。

```sh
node apps/strategy/scripts/measure-collector-rows.mjs bc87138a46
node apps/strategy/scripts/measure-collector-rows.mjs
```

## 其余采集缓冲

| 179 币稳态 | 每小时 | 每天 | 30 天 | 超额牌价等值 |
| --- | ---: | ---: | ---: | ---: |
| assetCtx（SIG-191） | 360 | 8,640 | 259,200 | $0.26 |
| 预测资金费率（SIG-192） | 598 | 14,352 | 430,560 | $0.43 |

- assetCtx 按主网既有实测约每 15 秒一帧回放，`rowsWritten` 实测每小时 240 次保存、60 次确认、60 次清理。重复覆盖同一分钟候选算一次写。若今后推送明显变密，可以针对帧频优化写入，但需先确定断线时最后有效样本的持久化策略。[HL 订阅说明](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions) · [主网推送实测](../hl-batch-asset-ctxs/FINDINGS.md)
- 预测资金费率每分钟一次成功取样，真实 DO SQLite KV 每小时共 359 次 `put` 和 239 次成功 `delete`。隐藏表不能用 `sql.exec` 查询，按 API 操作逐次计数。体量在本票目标量级，暂保留现有缓冲。[Cloudflare DO SQLite API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)

## 验证

- `pnpm -F @sigla/strategy test` 通过 1,079 项。采集用例包含 REST 回补、连续覆盖、WS 平推无成交分钟、R2 写成后丢回执重试。
- `pnpm -F strategy exec vitest run --configLoader runner --project integration --no-file-parallelism recentMinutes.integration.test.ts collectorRows.integration.test.ts` 通过 5 项。覆盖 v6 旧数据升级、同一 SQLite 上重建采集实例、小时内截止仍给完整候选块、发布前后分钟一致且继续用于盘中检查，以及行写预算。
- `VITEST_MAX_WORKERS=1 pnpm -F strategy exec vitest run --configLoader runner --testTimeout=60000` 通过 apps/strategy 全部 154 项测试，含 Workers 集成测。并行首轮的默认 15 秒超时出现在既有官方模板回测；单 worker 全量复跑通过。
- `pnpm -F strategy check-types` 与 `pnpm -F @sigla/strategy check-types` 均通过。ArchiveCollector 迁移追加快照和 `pnpm schema-docs check strategy-collector-do` 均通过。
- `pnpm check --only gates,typecheck,lint,test` 的 gates、typecheck、lint 均通过。首轮 test 由并行 workerd 进程的 `ECONNRESET` 中断。以 `VITEST_MAX_WORKERS=1 TURBO_ENV_MODE=loose pnpm check --only test` 重跑，strategy、Bot、server、mobile 和 desktop 测试通过。Web 单独跑全量得到 3,793 通过，红项为 develop 已知的 `SpotMarketHeaderView` 四项和 `BalancesView` 一项。
- 回滚修正 rebase 到本地 develop `1374cdbe4f` 后，`pnpm -F @sigla/strategy test src/application/archive` 通过 49 项。单 worker 运行采集、alarm、盘中和行写 Workers 集成测，7 文件共 22 项通过。回滚用例在原 v7 草稿上复现缺表，修正后用 v6 SQL 读取游标、覆盖率和待发布分钟，继续写入、封存和裁剪。
- rebase 后迁移快照、`pnpm schema-docs check strategy-collector-do`、字典登记审计、相关包 typecheck 和 lint 均通过。数据字典把 JSONB 空对象渲染为 `{}`，核对全部 10 个存储的 BLOB 种子产物。workerd 复测仍为每小时 777、每天 18,648 行。

## 交付和发版

- ArchiveCollector SQLite 追加 **v7**，已发布 v1–v6 原样保留。v7 新建三个表，同事务复制旧归档分钟、连续游标和 REST 重试时间，保留旧表、列和索引。
- 旧 Worker 可按 ADR-0318 直接回滚并继续使用同一 SQLite。新版本的批量游标独立推进，回滚后旧 Worker 从自己的最后游标恢复，期间的分钟由既有 REST 路径回补，受 HL 的既有历史窗口约束。R2 分块继续按固定键重试。旧表和列的删除另开票，在新版本稳定至少一个发布周期后安排。[ADR-0318](../../adr/0318-ordered-release-pipeline-gradual-mainnet-and-auto-rollback.md) · [HL candleSnapshot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot)
- 本票可独立发布 strategy，应用层使用 rebase 后的 develop 版本和写法指南。
