---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0242-bot-long-thread-cold-archive-compaction-and-recall
  - 0258-bot-computer-trail-audit-and-retention
superseded_by: []
amended_by:
  - 0363-bot-layering-dependency-table-revision-and-closing-gate
codified_in: []
---

# 0328. 冷归档正文落 R2、SQLite 只留索引；所有者 DO 存储设硬上限

Date: 2026-11-18

## Status

Accepted（2026-11-18，SIG-51 打磨会话代拍板，大佬授权「不背历史包袱、按最佳实践代拍板」）。落地票见 SIG-51 子票。

- **修订** [ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) §1（载体）：归档仍是「被压缩、搬出热尾的线程原文，永久保留」，载体从同一 SQLite 里的 `<session>::archive` 改为 R2 分代对象。§12 线程回读的索引、分词、排序、上限、污染规则不变，只换取正文的来源。
- **取代** [ADR-0258](./0258-bot-computer-trail-audit-and-retention.md) §6 的「超线只告警，不拦截」与「只有真实用量逼近上限时，才另写 ADR 评估把大块输出卸到 R2」：本 ADR 就是那份评估。2 GB 告警线保留。
- 与 [ADR-0327](./0327-bot-agent-layering-capability-contexts-and-composition-root.md) 同期：归档存储归核心 `contexts/bot`（线程的一部分），表前缀 `bot_`。

## Context（2026-11-18 实测）

- `apps/bot/src/owner/coldArchive.ts` 的 `moveSpanToArchive` 在一个 SQL 事务里把热尾前缀的 Think 私有表行（`cf_agents_session_messages` / `_message_chunks` / `_attachment_refs`）的 `session_id` 改成 `<session>::archive`。正文从不离开所有者 DO 的 SQLite，冷归档只让模型看不见它，不省存储。
- 读归档的路径：`thinkRuntime.ts` 的 `loadOlder`（`walkOlder` 经 Think 的归档 session 句柄）、`threadSearch.ts` / `threadIndex.ts`（`storedMessages`）、`skillThreadCopies.ts` / `connectorRetention.ts`（按 id 读与改写）、`archiveProbe.ts`。
- `BotOwner.ts:3978-3995`：`sql.databaseSize` 超 KV `computer.ownerStorageWarnMb`（缺省 2 GB）只写一条结构化告警，不拦截。单个 DO 的 SQLite 上限 10 GB（<https://developers.cloudflare.com/durable-objects/platform/limits/>），撞上后写入失败，所有者的聊天、Routine、审批一起不可用。
- 线程无限变长（一 bot 一线程，ADR-0242 Context），云电脑轨迹也落同一库（ADR-0258 粗算重度用户一年约 1.2 GB）。

## Decision

### 1. 归档正文落 R2，按「代」写对象

- 新 R2 桶 `sigla-bot-archive-<network>`，绑定 `BOT_ARCHIVE`（只绑 `apps/bot`）。
- 每次搬家（一代）写一个对象：`owners/<ownerId>/bots/<botId>/archive/<generation>.json.gz`，内容是本代按根→叶顺序的消息行（含 chunks 与 attachment refs 的原始行），gzip（`fflate`，bot 已依赖）。`generation` 是该 bot 的单调整数。
- SQLite 只留 `bot_archive_messages(bot_id, message_id, generation, ordinal, parent_id, role, recorded_at, PRIMARY KEY(bot_id, message_id))` 与已有的 `bot_thread_archive` 状态行（叶子、污染来源、端点位）。线程回读的 FTS 映射表 `bot_thread_index` 不动（contentless，本就不存正文）。

### 2. 搬家顺序与崩溃安全

1. 前置：要搬的行必须已建线程回读索引（`messagesNeedingIndex` 为空），否则先补索引再搬。归档之后不再从正文补索引。
2. 读出行 → `put` R2 对象（键由 `generation` 决定，重放即覆盖同一对象，幂等）。
3. 一个 `transactionSync`：删热尾 Think 私有表里这些行 → 写 `bot_archive_messages` → 推进 `bot_thread_archive`（`generation + 1`、叶子、污染来源）→ 跑 `inTransaction`（压缩记录）。
- 第 2、3 步之间崩溃：R2 里多一个无人引用的对象，下次重试同 `generation` 覆盖它。第 3 步失败整体回滚，热尾不变。不存在「SQLite 已删、R2 未写」的状态。

### 3. 读路径

- 新端口 `ArchiveStore`（核心 `domain` 声明，`apps/bot` 用 R2 实现）：`readGeneration(botId, generation)`、`messagesByIds(botId, ids)`（经 `bot_archive_messages` 定位到代、按代批量取）、`rewriteGeneration(botId, generation, rows)`（connector 留存清除时用）、`deleteBot(botId)`、`deleteOwner()`（按前缀列举删除）。
- DO 内存里按 `(botId, generation)` 缓存最近 8 代的解码结果（DO 驱逐即丢，无一致性问题：对象只在留存清除时被改写，改写走同一个 `ArchiveStore` 并失效缓存）。
- `loadOlder` 跨入归档时按 `bot_archive_messages` 的 `(generation, ordinal)` 倒序翻页；`thread_search` 命中归档消息时按 id 取正文；`skillThreadCopies` / `connectorRetention` / `archiveProbe` 都改走 `ArchiveStore`。Think 的 `<session>::archive` session 不再存在，`coldArchive.ts` 里对它的 SQL 删除。
- 删 bot、硬删所有者（`ownerPurge.ts`）时同步删对应 R2 前缀；删除失败记待办，alarm 重试。

### 4. 所有者 DO 存储硬上限

| 线 | 缺省 | 来源 | 越线行为 |
|---|---|---|---|
| 告警线 | 2 GB | KV `BOT_CONFIG.computer.ownerStorageWarnMb`（保留） | 每日一条结构化告警（现状） |
| 硬上限 | 6 GB | KV `BOT_CONFIG.ownerStorage.hardCapMb`，校验 `告警线 < 硬上限 ≤ 8 GB`，不过回退缺省 | 拒绝新增写入型工作 |

- 越过硬上限时：不受理新的聊天 Run、Routine Run、云电脑 / 桌面命令、上传，返回错误码 `owner_storage_full`（客户端出提示，推送一次）；读、删除、审批结算、所有者设置照常可用，好让所有者自己腾空间。同时立刻排一次强制压缩搬家（把可搬的热尾全部搬去 R2）与 ADR-0258 留存清理，回到线下即自动恢复。
- 判定点：Run 受理入口与命令受理入口各查一次 `sql.databaseSize`（同步读，代价可忽略）。
- 为什么 6 GB：给单次压缩事务、迁移与 SQLite 页碎片留出余量，离 10 GB 平台上限至少 2 GB；上限进 KV 便于不发版调整，上限的上限 8 GB 进代码。

### 5. 加密与隐私

R2 与 DO 存储同为平台静态加密。归档对象只含线程原文，不含 BYOK 凭证、连接密钥（它们本就不在线程里）。不另做应用层加密：威胁模型与 DO SQLite 相同，加一层只多一把 key 的轮换负担。

## Considered Options

- **维持现状（只告警）**：撞 10 GB 时所有者全部功能不可用，且无自愈路径。否决。
- **归档对象按消息一对象**：对象数随消息线性增长，`loadOlder` 一页要几十次 GET。否决，按代聚合。
- **正文进 R2、FTS 也搬到外部检索服务**：FTS 是 contentless 映射，本就很小；搬出去多一个依赖与一致性面。否决。
- **硬上限直接拒绝一切写**：所有者连删东西、结算审批都做不了，自己腾不出空间。否决，只拒新增工作。

## Consequences

- `apps/bot` 多一个 R2 绑定（两网各一桶，testnet 由 agent 直接建，mainnet 建桶前问大佬）。
- `thinkSchema.integration.test.ts` 守的 Think 私有表结构仍是依赖：搬家要从这些表读行与删行。
- 无存量用户：落地时不迁移旧的 `::archive` session，旧库随 ADR-0327 §4 的清库一次重建。
