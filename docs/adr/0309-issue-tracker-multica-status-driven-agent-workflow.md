---
status: accepted
date: 2026-11-16
supersedes: []
amends:
  - 0100-issue-tracker-migrated-to-linear
superseded_by: []
amended_by:
  - 0313-triage-parks-in-backlog-with-needs-labels
  - 0314-in-review-is-verification-drop-custom-verifying-status
  - 0315-status-means-can-start-ready-frontier-goes-todo
codified_in: []
---

# 0309. Issue tracker 迁至自托管 Multica：状态驱动交接，agent 当队友

Date: 2026-11-16

## Status

Accepted。本 ADR 在一个 grill-with-docs 会话里拍完，大佬给的原则是：「不考虑任何历史负担，按 mattpocock skills 与 Multica 的最佳实践，要 agent coding 时代最 AI native 的方案」。

**取代** [ADR-0100](./0100-issue-tracker-migrated-to-linear.md)。下列条款被替换：

- §1：tracker 从 Linear 改为 Multica。
- §3、§4：状态/label 两轴划分改为本文 D3、D4。
- §5：「阻塞用原生 blocking 边」改为 stage，见 D5。

D3 的「待分诊」状态、D4 的 `needs-triage` / `needs-info` 落点、D6 入口表的外部报告一行、「已知妥协」2 **由 [ADR-0313](./0313-triage-parks-in-backlog-with-needs-labels.md) 修订**（2026-11-17）：去掉待分诊，未放行的票都停在 `backlog`，分诊进度改用 `needs-*` 标签。

D3 的「验证中」状态与「审核中」角色、D5 父票收尾、D7 的 `sigla-reviewer` / `sigla-qa`、D8 的合并去向 **由 [ADR-0314](./0314-in-review-is-verification-drop-custom-verifying-status.md) 修订**（2026-11-17）：去掉验证中，「审核中」改承载验证，逐票不设代码审查关。

D3 的 `backlog` / `todo` 角色、D5 的 stage 放行、D6 入口状态 **由 [ADR-0315](./0315-status-means-can-start-ready-frontier-goes-todo.md) 修订**（2026-11-17）：状态 = 能不能开工，就绪且在 frontier 上的票进 `todo`，放行由 `scripts/multica-advance.mjs` 机械执行。

ADR-0100 中仍然有效的是：

- §2：代码、PR、CI 留在 GitHub。
- §8：CI 不开票。
- 「状态与 label 正交」这个原则本身。本文把它推得更彻底。

## 背景

现状有三个问题：

1. **Linear 免费档有建票上限。** 2026-11-10 撞上过一次。之后每开一条新流水线，都要先归档 Done 票腾额度，`linear-archive-done` 这个 skill 就是为此而写的。
2. **执行编排是自造的。** to-spec → to-tickets 拆出的子票，靠仓库里的 `ticket-pipeline` skill 推进：状态文件、拓扑排序、逐票新开 Claude Code 会话、`audit.mjs` 收尾。tracker 只是被动存档，「下一张该谁做、做完交给谁」全由脚本和人搬运。
3. **团队要全员（人 + agent）切到同一个载体**，并且 Codex / OpenCode 这类非 Claude 的 agent 也要能操作。

我们自托管了 Multica（`https://multica.sigla.pro/sigla`，上游 multica-ai/multica v0.10）。它把 coding agent 当成工作区成员，原生提供以下能力：

- 状态驱动的交接：进入某一列时，交给成员或唤醒 agent。
- 负责人是 agent 的票离开 `backlog` 就自动开跑。
- 子票 stage 分批推进，配合 child_done 唤醒父票负责人。
- PR 自动关联，合并后推到指定状态。
- 本机 daemon 执行 Claude Code / Codex / OpenCode。
- `multica` CLI（`--output json`、PAT 认证）。

已核实的缺口：

- 没有 blocks / blocked-by 关系。数据库有 `issue_dependency` 表，但 API、CLI、UI 都没有暴露。
- 没有 team 概念。
- 没有 Linear 导入。
- 没有状态转换守卫。
- `issue list` 单次最多 100 条。

## 决策

### D1 分层：方法、翻译、载体互不渗透

- **方法层**是 mattpocock engineering skills（`/to-spec` `/to-tickets` `/triage` `/wayfinder` `/implement` `/code-review`），只说 canonical 角色名，不随 tracker 改动。
- **翻译层**只有 `docs/agents/issue-tracker.md` 与 `docs/agents/triage-labels.md`。换 tracker 只重写这两份。
- **载体 + 执行层**是 Multica。

### D2 工作区形状

- 票号前缀改为 **`SIG-`**，删除 5 张测试票。`SIGLA-<n>` 永远指 Linear 冻结存档，两个前缀在正则上互不包含。
- 只建**一个项目 `Sigla`**，所有票都进这个项目。原因：交接只能挂在项目绑定的工作流上，Default 工作流不交接。按功能区建项目或打 label，等真有消费者再说。
- 项目绑定工作流 **「Sigla 交付」**。

### D3 状态库：9 个状态，日常看板显示 8 列

| 分类 | 状态 | key | 角色 / 含义 | 进入时交接 |
|---|---|---|---|---|
| 未开始 | 待分诊（新建） | `unstarted_2` | `needs-triage`；`needs-info` 也落在这里，见 D4 | 不交接 |
| 未开始 | 待规划 | `backlog` | 规格齐、负责人已定；agent 在这一列不起跑 | 不交接 |
| 未开始 | 待办 | `todo` | 已放行；负责人是 agent 时自动开跑 | 不交接（靠负责人启动） |
| 已开始 | 进行中 | `in_progress` | 已认领 | 不交接 |
| 已开始 | 已阻塞 | `blocked` | 只用于被外部卡住，配评论说明卡在谁身上 | 不交接 |
| 已开始 | 审核中 | `in_review` | 等 code review | → `sigla-reviewer`（通过 → 验证中，打回 → 进行中） |
| 已开始 | 验证中（新建） | `started_2` | testnet / 真机 QA；签名活路径必经 | → `sigla-qa` |
| 已完成 | 已完成 | `done` | 只有 audit 五项全过才能进入 | — |
| 已关闭 | 已取消 | `cancelled` | `wontfix` / 重复（看板默认隐藏） | — |

实测（2026-11-16 配置时）：

- 自定义状态的 key 由系统生成，不能指定；脚本与文档一律按上表的 key 引用，不按中文名。
- 工作流编辑器有硬约束：待规划、待办固定在最前，已阻塞、已完成、已取消固定在最后。所以实际列序是：待规划、待办、待分诊、进行中、审核中、验证中、已阻塞、已完成、已取消。列序只影响看板的展示，语义以上表为准。
- 工作区自带 `Bug` 标签（首字母大写）。role `bug` 映射到这个标签，映射关系写在 `triage-labels.md`。

**启动实现不靠交接，靠负责人。** 原因：交接是按列配置的，如果在「待办」列设「交给 agent」，`ready-for-human` 的票也会被派出去。改由分诊时把负责人定好：agent 票指给 `sigla-implementer`，人票指给人，票离开 `backlog` 时由 Multica 原生行为决定开不开跑。

### D4 角色落点：会离开的放状态，Done 之后仍成立的放标签

| mattpocock 角色 | 落点 |
|---|---|
| `needs-triage` | 状态「待分诊」 |
| `needs-info` | 状态「待分诊」+ 负责人改为提出者 + Triage Notes 评论 |
| `ready-for-agent` / `ready-for-human` | 标签（执行模式，每张实现票恰好一个） |
| `wontfix` | 状态「已取消」；被否的增强需求另写 `.out-of-scope/` |
| `bug` / `enhancement` | 标签（性质，每张实现票恰好一个），取代 Bug / Feature / Improvement |
| `wayfinder:<type>` | 标签，只打在 wayfinder 票上，不与上面两组同时出现 |
| duplicate | 「标记为重复」关系 + 已取消 |

`needs-info` 不单独占一列：`issue-tracker.md` 记录过它的历史使用次数是 0。Multica 用负责人表达「球在谁手上」，这是它的原生用法。

不建自定义属性。设计稿四元组仍是正文里的「设计稿」段落，脚本按段落解析，保持单一真相源。

### D5 依赖用子票 stage，编排交给父票 agent

- `/to-tickets` 拆出的依赖按拓扑层写成 stage 1/2/3…，曳光弹和预备重构放在 stage 1。
- 父票（`/to-spec` 的产物）负责人是 `sigla-orchestrator`。最早一个未完成的 stage 全部 done/cancelled 后，Multica 发 child_done 唤醒它，它把下一批子票从「待规划」推到「待办」。全部 stage 走完后，它跑统一 review，再把父票推到「审核中」。
- 跨父票的阻塞：把票推到「已阻塞」，配一条评论指明 blocker。

### D6 票的入口

| 来源 | 入口状态 | 标签 | 负责人 |
|---|---|---|---|
| `/to-spec` 父票 | 待规划 | `ready-for-agent` + 性质 | `sigla-orchestrator` |
| `/to-tickets` 子票 | 待规划 + stage | ready-* + 性质 | agent 票 → `sigla-implementer`；人票 → 建票人 |
| `/wayfinder` map 与子票 | 待规划 | 只打 `wayfinder:*` | HITL → 人；research → agent |
| dogfood / parity-audit / 外部报告 | 待分诊 | `bug` 或 `enhancement` | 建票人 |
| 设计稿票 | 待规划 | `ready-for-human` | 大佬 |

建票一律**显式传 `--status`、`--assignee`、`--project Sigla`**，不依赖默认值：Multica 默认新票进 `todo`，如果负责人恰好是 agent 就会立刻开跑。由 Claude Code hook 拦截漏传的情况。`/triage` 是 HITL，不派给 agent。

### D7 执行者：4 个 Claude Code agent

| agent | 职责 |
|---|---|
| `sigla-orchestrator` | 负责父票，按 stage 放行，最后做统一 review；取代 `ticket-pipeline` |
| `sigla-implementer` | 负责 `ready-for-agent` 子票；跑 `/implement` `/tdd`，守 CLAUDE.md 的闸、worktree、`check:prepush` |
| `sigla-reviewer` | 接「审核中」交接；跑 `/code-review`（Standards + Spec），通过就推进，不通过就打回 |
| `sigla-qa` | 接「验证中」交接；`verify` / `verify-mobile` 取证、发证据评论、跑 audit 后推 Done；签名活路径交回给人 |

skill 的唯一来源是仓库的 `.agents/skills`：daemon 在仓库工作目录里起 agent，自然读得到。不往 Multica 的 Skills 页复制。

### D8 GitHub 集成

- 在服务端配置 `GITHUB_APP_SLUG` 与 `GITHUB_WEBHOOK_SECRET`。
- PR 标题或分支名里出现 `SIG-<n>` 就自动关联。
- **PR 合并后推到「验证中」，不推到「已完成」**：合进 develop 会自动部署 testnet，正好接上 QA。Done 仍由 audit 闸决定。

### D9 AI native 三项，作为 P2 / P3 的完成标准

1. **知识出个人 memory。** 本机 `~/.claude/.../memory/` 里的通用踩坑经验迁进仓库（`docs/`、skill、`CONTEXT.md`）或票本身，memory 只留个人偏好。否则团队成员、Multica agent、非 Claude 的 runtime 都读不到。
2. **执行不止一台机器。** 至少再起一个 Claude Code runtime（Ubuntu VM），让同一个 stage 内的子票能并行，每次运行用独立 worktree。签名与真机 QA 留在本机。
3. **度量闭环。** 每周看三个数：agent 一次通过率、被打回的次数、每张票的花费，数据来自 Multica 执行日志。哪类票总被打回，就改对应的 skill 或 spec 模板（`/retro`）。

### D10 切换：一刀切，Linear 冻结只读

| 阶段 | 做什么 | 完成标准 |
|---|---|---|
| **P0 准备** | 配好 Multica（前缀、状态、工作流、项目、9 个标签、GitHub App）；每人安装 `multica` 并 `setup self-host`；完成仓库改造（见「后果」） | 用 multica 跑通一次 to-spec → to-tickets → audit |
| **P1 切换日** | Linear 冻结只读，`tracker-guard` 拦截写入；开放票用脚本重建到 Multica，Linear 原票留 `→ SIG-<n>` 指针；SIGLA-2438 / 2479 / 2499 在途流水线在 Linear 跑完；新票一律开在 Multica，执行仍由 Claude Code 会话 + 改造后的 `ticket-pipeline` 负责 | 新开 Linear 票数 = 0 |
| **P2 试点** | 建 4 个 agent，挑一个小 PRD 交给 orchestrator；验证 daemon 环境能跑 worktree / prepush / ego-browser / audit；起第二个 runtime | 一个父票由 agent 全程走到已完成，零人工搬运 |
| **P3 全面** | ready-for-agent 票默认交给 implementer；删除 `ticket-pipeline`；D9 三项落地 | 人只在分诊（`needs-*` 票）、ready-for-human 与签名 QA 三处出手 |

## 已知妥协（工具缺口，不是最佳实践）

1. **stage 不是阻塞边。** mattpocock 的 to-tickets / wayfinder 要求用 tracker 原生的 blocking 关系。stage 会丢掉同一层内部的细边。Multica 暴露 `issue_dependency` 之后应切回阻塞边，并修订本文 D5。
2. **`needs-info` 借用「待分诊 + 负责人」表达**，偏离了「状态角色」的原意。换来的是少一列。
3. **「已完成」守在约定和 audit 脚本上，不在平台上。** Multica 没有状态转换守卫，任何人或 agent 都能直接推到已完成。
4. **P1 是过渡态**：执行仍由桌面会话负责，目标形态是 P3。

## 后果

- 重写 `docs/agents/issue-tracker.md` 与 `docs/agents/triage-labels.md`。`CLAUDE.md`、`AGENTS.md`、各壳 `AGENTS.md` 里新票写 `SIG-<n>`，旧引用 `SIGLA-<n>` 保持不动。冻结存档表新增 Linear 一行。
- 删除 `.linear.toml`、`.claude/hooks/pre-bash-linear-assignee.sh`、`linear-archive-done` skill（自托管没有建票额度）。
- 新增 `.claude/hooks/pre-bash-multica-create.sh`：`issue create` 必须带 `--status` / `--assignee` / `--project`。`.claude/settings.json` 放行 `Bash(multica:*)`。
- `scripts/tracker-guard.mjs` 新增拦截：往 Linear 写入（create / update / comment）。
- `ticket-pipeline`：P1 改用 `multica --output json` + stage 排序；`commits.mjs` 同时认 `SIG-` 与 `SIGLA-`；`audit.mjs` 改调 multica。P3 删除。
- `pnpm design:handoff` 改为回写 Multica 正文。`design-ticket` / `dogfood` / `parity-audit` / `mobile-trade-parity-audit` / `diagnose-mobile` / `sigla-pages` / `verify` / `react-doctor` 里的开票与评论命令同步替换。
- Multica 是 v0.10 的年轻项目：升级可能改变交接或 stage 语义，升级前先读 changelog。
- 团队每人都需要 Multica 账号与 PAT（`mul_` 前缀）。仓库不保存任何 token。
