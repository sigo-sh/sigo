# Triage Labels

skill 们用五个 canonical triage 角色 + 两个 category 角色说话。本文件把它们映射到本仓库 tracker 里的**真实落点**。

tracker 是自托管 **Multica**（项目 `Sigla`，票号 `SIG-<n>`，见 [`issue-tracker.md`](./issue-tracker.md)）。落点依据 [ADR-0309](../adr/0309-issue-tracker-multica-status-driven-agent-workflow.md) D3 / D4，按 [ADR-0313](../adr/0313-triage-parks-in-backlog-with-needs-labels.md) / [ADR-0315](../adr/0315-status-means-can-start-ready-frontier-goes-todo.md) 修订：**状态 = 能不能开工（开不了工 `backlog`，能开工 `todo`），分没分诊看标签。**

🔴 状态一律按 **key** 引用（全是内置 key：`backlog` / `todo` / `cancelled` …），不按中文名；标签用 **UUID** 加减（`multica issue label add/remove <票号> <label-uuid>`，UUID 表见 `issue-tracker.md`「状态与标签分两根轴」）。

## 映射表

| skill 里的角色 | 本仓库的落点 | 怎么写 | 含义 |
| --- | --- | --- | --- |
| `needs-triage` | 状态 `backlog` + 标签 `needs-triage` | `multica issue label add SIG-123 f16fa81b-0e93-4dff-96a8-36e32d7b16d0` | 待评估，维护者还没判定 |
| `needs-info` | 状态 `backlog` + 标签 `needs-info` + **负责人改为提出者** + `## Triage Notes` 评论 | 见下「needs-info 三步」 | 等提出者补信息 |
| `ready-for-agent` | 标签 `ready-for-agent` | `multica issue label add SIG-123 5ca49bc8-d5d8-4ca7-864e-761b87863d07` | 规格完整、票面引用的仓库文件（ADR / CONTEXT.md 等）已在 develop，可交 AFK agent |
| `ready-for-human` | 标签 `ready-for-human` | `multica issue label add SIG-123 0f551689-6a87-4107-9429-e0ae7e5f6fc4` | 需要人来实现 |
| `wontfix` | **状态** 已取消 `cancelled` | `multica issue status SIG-123 cancelled` | 不会被处理 |
| category `bug` | 标签 `bug` | `multica issue label add SIG-123 d23b74b9-7b1f-41f5-85de-81b5e5947eb6` | 缺陷 |
| category `feat` | 标签 `feat` | `multica issue label add SIG-123 73e1ec1f-3334-4bf5-ad81-2a5ff9fd717f` | 新功能 / 改进 |
| duplicate | 「标记为重复」+ 已取消 | `multica issue status SIG-123 cancelled --duplicate-of SIG-100` | 与另一张重复 |

- 🔴 **性质标签只有 `bug` / `feat` 两个，不新建 `Bug` / `feature` / `enhancement` 等同义标签。** 同一件事两个标签就是两个真相源。
- 🔴 **执行模式组四选一**：每张非 wayfinder 的开放票有且只有一个 `needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human`；另有且只有一个性质（`bug` / `feat`）。`wayfinder:*` 只打在 wayfinder 票上，不与这两组同时出现。
- 🔴 **放行闸**：只有带 `ready-*` 的票能离开 `backlog`。带 `needs-*` 的票不推 `todo`、不认领。
- 分诊完：摘掉 `needs-*`、打上 `ready-*`、推到 `todo`（ADR-0315：就绪即可开工），负责人按 [`issue-tracker.md`](./issue-tracker.md)「建票契约」的入口表定。负责人是 agent 时进 `todo` 就会开跑。要刻意搁置的就绪票留在 `backlog`，评论写明原因与何时重看。批量分诊用 [`triage-batch`](../../.agents/skills/triage-batch/SKILL.md) 的 `set.sh`，它一步做完摘加，别手拼。
- 收件箱：保存视图「待分诊」（筛 `needs-triage` / `needs-info`）；CLI 等价 `multica issue list --status backlog --output json --fields identifier,title,labels | jq '[.issues[] | select(any(.labels[]?; .name=="needs-triage" or .name=="needs-info"))]'`。

### needs-info 三步

Multica 用负责人表达「球在谁手上」，所以 `needs-info` 不单独占一列，票留在 `backlog`：

```bash
multica issue label remove SIG-123 f16fa81b-0e93-4dff-96a8-36e32d7b16d0   # 摘 needs-triage
multica issue label add SIG-123 d7b7358b-7208-4f09-aa09-d2af4ef145be      # 加 needs-info
multica issue assign SIG-123 --to-id <提出者 user id> --no-start
multica issue comment add SIG-123 --content-file <triage-notes.md>   # 正文以 `## Triage Notes` 开头，列出要补的信息
```

提出者的 user id 从 `multica issue get SIG-123 --output json` 的 `creator_id`（或 `requester_id`）取。补完信息后由分诊人重新分诊，负责人按入口表改回。

🔴 **`needs-*` 是唯一会被摘掉的标签**（ADR-0313）：Multica 只有 `backlog` 一个能挡住 agent 的停放状态，分诊进度只能落标签。真相源仍只有一个——不存在同名状态。`wontfix` 照旧落状态 `cancelled`。skill 说「apply the needs-triage / needs-info label」时就是加标签。

其余标签是纯分类，**不随生命周期变化**：票推进到 `done` 之后标签保持不动，否则事后回答不了「这票当初是 AFK 票还是 human 票」。

## Linear 存量票（SIG-14 切换日前）

切换日前 Linear 上的 `SIGLA-<n>` 存量票照常分诊（见 [`issue-tracker.md`](./issue-tracker.md)「切换日前的 Linear 存量票」）。Linear 侧同样**全是标签**：

| 角色 | Linear 落点 |
| --- | --- |
| `needs-triage` / `needs-info` | 标签 `needs-triage` / `needs-info`，状态停在 Backlog |
| `ready-for-agent` / `ready-for-human` | 标签，分诊后状态仍停在 Backlog |
| `wontfix` / duplicate | 状态 `Canceled`（重复在评论里写「重复于 SIGLA-x」） |
| category | 标签 `Bug` / `Feature` / `Improvement`（团队自带，分诊不改） |

🔴 增删标签只用 `linear issue update SIGLA-<n> --add-label <名> --remove-label <名>`。`--label` 会**整组替换**，会把 `Bug` / `Feature` 一起冲掉。批量分诊用 [`triage-batch`](../../.agents/skills/triage-batch/SKILL.md) skill 的 `set.sh`，它按票号前缀分派 Linear / Multica。

## 团队里的其它标签

`wayfinder:map` / `wayfinder:research` / `wayfinder:prototype` / `wayfinder:grilling` / `wayfinder:task` 归 `/wayfinder` 用。

triage 只读写上表里的状态与标签，不碰其余。

## 标签是否存在

11 个标签都已在工作区建好（9 个 2026-11-16；`needs-triage` / `needs-info` 2026-11-17，ADR-0313）。当前清单：`multica label list --full-id`。若哪天缺了：`multica label create --name <label> --color <#hex>`（`--color` 必填），并同步更新 `issue-tracker.md` 的 UUID 表。

## `wontfix` 有第二份产物

`/triage` 按**为什么不做**把 wontfix 分两种：**已经实现过**的请求只需给出现有代码的指针然后推到 `cancelled`；**被否掉的增强**除此之外还要写进 `.out-of-scope/<slug>.md`，并在收尾评论里链过去——那个目录是「被拒需求知识库」，`/triage` 处理后来的票时会读它，用来识别旧账重提。

**本仓库还没有这个目录**；第一次否掉增强时建它，别临时另找地方（`.scratch/` 是放证据的，不是放决策的）。
