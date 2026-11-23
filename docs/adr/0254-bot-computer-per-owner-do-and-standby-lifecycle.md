---
status: accepted
date: 2026-11-09
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0254. 云电脑：一所有者一台、独立 BotComputer DO、待机 = snapshot + R2 双层现场

Date: 2026-11-09

## Status

Accepted（2026-11-09，SIGLA-2159 设计会话；大佬授权「不考虑历史负担、按最佳实践代为决策」）。所属 map：SIGLA-2154「Bot 云电脑（Computer）系统设计」。术语见 `contexts/bot/CONTEXT.md`「云电脑」「待机」「工作区」「产物」「重置云电脑」。 规格见 [`docs/bot/computer.md`](../bot/computer.md)。

依据：SIGLA-2155（闭源产品形态）、SIGLA-2156（开源架构）、SIGLA-2157（Cloudflare 能力摸底）、SIGLA-2158 / SIGLA-2173 实测（`docs/spikes/bot-computer-sandbox/FINDINGS.md`）、SIGLA-2160（第一版能力范围：终端 / 文件，只给聊天 Run）。承 ADR-0216 §5、ADR-0217 §6、ADR-0218（云电脑不签名、不持密钥、副作用走写管线），本 ADR 不改它们。

## 修订（2026-11-09，Routine 使用云电脑）

[ADR-0259](./0259-bot-computer-for-routines.md) §6 修订 §5：每个所有者同时在跑的 `computer__*` 调用至多 4 条、Routine 来源至多 2 条，超出回 `computer_busy`、仍不排队。§7 关闭 Consequences 里「出现长任务后重新评估周期性 checkpoint」：Routine 只做同步命令，未引入长任务。

## Context

云电脑要定归属和生命周期，Cloudflare 侧的硬约束是：

- 容器挂在 DO 上，同名 DO = 同一台；容器内进程不算 DO 活动，DO 不活跃后实例最多再留 6 h，平台不保证运行时长。
- 磁盘随实例消失。持久化有两条路：snapshot（rootfs 增量，含装过的包；恢复 < 1 s、懒加载；**30 天 TTL**、绑定镜像、存账户镜像仓库、价格未公布、50 GB 上限是否计入不可观测）与 DirectoryBackup 写 R2（无 TTL，只覆盖指定目录）。
- alarm 每分钟续命可保活长任务；alarm 一停，实例在超时后自行停机。

竞品两派：一用户一台常驻可休眠（Grok、dot、Manus Cloud Computer）与一会话一台快照起（Claude Code web、Devin）。前者保住装过的环境与文件，后者省钱但每次重来。

## Decision

1. **粒度：一个所有者至多一台**，名下所有 bot 共用一个工作区。bot 是职能单位不是隔离单位（共享凭证、画像、配额），机器同理。每 bot 默认子目录 `/workspace/<botId>` 只是约定，不是隔离边界；跨 bot 的污染传递归「云电脑的安全边界」。
2. **持有者：新 DO 类 `BotComputer`，按所有者 id 命名**，持有机器状态（状态、snapshot id、最后使用时间、在用 Run）、容器与它自己的 alarm。`BotOwner` 仍是所有者状态与 Run 的权威，经 RPC 调 `BotComputer`。不把容器直接挂在 `BotOwner` 上：exec 流、续命 alarm 与 Routine alarm 不挤同一个 DO 和同一个 alarm 槽，机器故障不拖聊天。
3. **三态**：运行中 / 待机 / 启动中。「没有电脑」不是状态（无 `BotComputer` 存储即无）。
   - **创建**：懒创建，bot 第一次调用 `computer__*` tool 时起机。
   - **入待机**：最后一次 `computer__*` 调用结束且无进行中的 Run 在用，满 5 分钟 → 写 snapshot + R2 工作区备份 → 停实例。5 分钟已由「云电脑的成本、配额与计费」复核维持（ADR-0255 §6），阈值进 KV `BOT_CONFIG.computer`。
   - **唤醒**：只由 `computer__*` tool 调用触发。打开线程、看 / 下载产物都不唤醒。三端可见待机 / 启动中，不设手动唤醒按钮。
4. **现场三层**：
   - snapshot：整个 rootfs 增量，只留最新一份；`BotComputer` 记 id，新的写成功后主动删旧的（镜像仓库 `rootfs-snapshot-*` 与 `rootfs-set-*` 两个 tag）。
   - R2 工作区备份：只备份 `/workspace`，保留到硬删或重置。
   - 产物：已外置到 R2、挂线程消息（SIGLA-2160），不依赖电脑。
   - 唤醒顺序：snapshot 在 30 天内且镜像未变 → 从 snapshot 恢复；否则干净镜像 + R2 恢复工作区（包要重装，模型被告知环境已重建）。
5. **多 Run 并发：不排队**。每条命令是独立进程，标记发起的 Run id；Run 结束或取消即杀掉它起的全部进程（第一版无跨 Run 后台进程，SIGLA-2160）。资源争抢接受；Routine 开放时并发上限由计费票定。
6. **意外中断**：第一版运行期间不做周期性 snapshot。实例被平台停掉时，在跑的命令返回结构化 `computer_interrupted`，电脑回到上一次待机的现场，之后的改动丢失，由模型告知用户。
7. **重置云电脑**：所有者在 Bot 设置里二次确认后，销毁实例、删 snapshot 与 R2 工作区备份，产物保留；在跑的命令返回 `computer_reset`，Run 不中止。之后即「没有电脑」。
8. **与所有者联动**：
   - 已停用 / 休眠：聊天照常，所以云电脑照常可用，不做处理。全局暂停时无 Run，自然不用。
   - 硬删：`BotOwner` 的硬删路径调 `BotComputer.destroy()`——销毁实例（含容器应用实例）、删 snapshot tag、删 R2 工作区备份与产物、清空 `BotComputer` 存储；幂等可重试。
   - 删除单个 bot：不动云电脑文件（同画像，属所有者级）；该 bot 的产物随线程删。确认文案注明「云电脑里的文件不受影响，如需清除请重置云电脑」。

## Consequences

- 每个用过云电脑的所有者在镜像仓库里常驻一份 snapshot。50 GB 上限是否计入、snapshot 价格都未知：规模化前须向 Cloudflare 确认；按用户增量做配额由计费票定。
- 30 天不用 = 环境重建、文件仍在，这是用户可感知的降级，文案要说清。所有者休眠也是 30 天，两者并不联动。
- DirectoryBackup → R2 的往返耗时与大小上限**未实测**（SIGLA-2158 范围外），留给实现票的首个 spike。
- 中断丢失窗口 = 一次唤醒内的改动；Routine 开放、出现长任务后需重新评估周期性 checkpoint。
- `BotComputer` 是新 DO 类，需要一条 `new_sqlite_classes` migration；容器镜像与 `scheduling_policy: "durable_object"` 挂在它上面。下线 / 回滚须另删容器应用（删 Worker 不连带，FINDINGS「清理」）。

## Rejected

- **每 bot 一台**：成本随 bot 数（不设上限）翻倍，换来的隔离 bot 模型本身不要求。
- **每 Run 一台临时机**：装过的包、中间文件每次重来，「跑分析」体验差；竞品的会话机型面向代码仓库，那里有 git 当持久层，交易场景没有。
- **容器直接挂 `BotOwner`**：spike 证明可行，但负载、alarm 与故障面混进聊天主 DO。
- **只用 snapshot**：30 天 TTL 后用户文件全丢，且配额口径不明。
- **只用 R2 备份**：每次唤醒都要重装环境、全量回拉，丢掉 snapshot 的 < 1 s 恢复。
- **运行期周期性 checkpoint**：第一版命令都在 Run 内，丢失窗口短，不值得多付 snapshot 成本与仓库占用。
