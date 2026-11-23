# Issue tracker: Multica

> 🔴 **本文件是手写的，不是 `/setup-matt-pocock-skills` 生成的。** 那个 skill 只有 github / gitlab / local 三个模板、没有 Multica；重跑它会走「other → 从零重写本文件」，把下面这些实测踩坑全冲掉。要它别动，或改完后从 git 恢复。

本仓库的 issue / PRD 住在自托管的 **Multica**（<https://multica.sigla.pro/sigla>，workspace slug `sigla`），只有一个项目 **`Sigla`**，票号前缀 **`SIG-`**。全部操作走 `multica` CLI（v0.10），一律 `--output json` 给机器读。依据 [ADR-0309](../adr/0309-issue-tracker-multica-status-driven-agent-workflow.md)。

> **代码仍在 GitHub**（`origin` 用 SSH host alias `github.com-zion`）。搬走的只有 issue/PRD 这条轴：**代码、PR、CI、code review 留在 GitHub，规划与票务在 Multica。**

本仓库所有 Multica 命令里要用到的常量：

| 名字 | 值 |
| --- | --- |
| 项目 `Sigla` 的 id（`--project` 只认 UUID / 十六进制前缀，不认名字） | `9c6385d7-43e7-4e30-bf18-8f1708d3c97e` |
| 工作流 | 「Sigla 交付」（项目已绑定，建票不用传） |
| 服务端 | `https://multica.sigla.pro`（API 与前端同域） |

## 动手前：安装、登录、验证

1. **安装**：`multica` 不在 npm，是独立二进制。macOS：`brew install multica-ai/tap/multica`；其他平台按上游 [multica-ai/multica](https://github.com/multica-ai/multica) 的 release 安装。升级前先读上游 changelog（v0.10 年轻项目，交接 / stage 语义可能变）。装完 `multica version` 应输出 `multica 0.10.x`。
2. **指向自托管服务端**：

   ```bash
   multica setup self-host --server-url https://multica.sigla.pro --app-url https://multica.sigla.pro
   ```

   这一步写 `~/.multica/config.json`（`server_url` / `app_url` / `workspace_id`），然后走浏览器 OAuth。🔴 不要跑 `multica setup` / `multica setup cloud`：那会指向 multica.ai 官方云。SSH-only 的机器按命令打印的 tunnel 提示做，或改用下面的 PAT。
3. **登录**（换机器、token 失效时）：`multica login`（浏览器）；无浏览器的机器用个人 PAT：在 Web 端 Settings 生成 `mul_` 前缀的 token，再 `multica login --token`（不带值会交互提示输入，别把 token 写进命令行历史）。
4. **验证**：

   ```bash
   multica auth status          # Server 应为 https://multica.sigla.pro，User 是你自己
   multica workspace list       # 当前默认 workspace 前面有 *，应为 sigla；不是就 multica workspace switch sigla
   multica issue get SIG-6 --output json | jq .identifier   # 能读到票即通
   ```

- 🔴 **仓库不保存任何 Multica token。** 每人用自己的账号认证，token 只在本机 `~/.multica/config.json`。
- `.claude/settings.json` 放行 `Bash(multica:*)`。需要当前版本参数时跑 `multica <command> <subcommand> --help`，不要凭记忆拼 flag。
- 多行 Markdown（正文、评论）一律先写临时 `.md` 文件，再传 `--description-file` / `--content-file`；正文用简体中文，术语保留英文。不要把多行正文塞进 shell 参数。
- 🔴 `--description-file` / `--content-file` / `--attachment` 默认**只读当前工作目录内**的文件；临时文件放在 scratchpad 等仓库外路径时，加 `--allow-external-file`。

## 冻结的历史存档（都要读，都别再往里写）

🔴 **别把这几份当成接力棒，它们是重叠的。** Linear 上 `SIGLA-1` 建于 **2026-06-11**，比 GitHub 那轮还早两个月；2026-08-05 ~ 08-16 之间两边**同时在开票**。所以查历史时**按内容找，不要按时间段推断该去哪个存档**。

| 存档 | 时间范围 | 状态 |
| --- | --- | --- |
| `.scratch/<feature>/PRD.md` + `issues/<NN>-*.md` | ~2026-08-05 之前 | 76 份，冻结只读，可引证 |
| GitHub issues | 2026-08-05 ~ 2026-08-17 | 冻结只读，可用 `gh issue view <n> --json …` 读 |
| Linear team `Sigla`（票号 `SIGLA-<n>`） | 2026-06-11 ~ 切换日（SIG-14） | 不建新票，可用 `linear issue view SIGLA-<n> --json` 读；切换日前存量票照常推进，见下节 |
| **Multica 项目 `Sigla`（票号 `SIG-<n>`）** | 2026-11-16 起 | **唯一在写的 tracker** |

**新的 issue/PRD 一律开在 Multica。** 存档补的是 **Multica 里没有的那些 PRD 与讨论**。仓库里既有的 `SIGLA-<n>` 引用（ADR、FINDINGS、commit、注释）保持原样，它们永远指 Linear。

`.scratch/` 现在只收**证据**：spike FINDINGS、recon 笔记、实测数据、dogfood 产物。

## 切换日前的 Linear 存量票（SIG-14 之前）

SIG-14 切换日（`pnpm tracker:linear-to-multica --apply`）之前，Linear 上**已有的** `SIGLA-<n>` 票照常推进，**继续用原 Linear 命令操作**：

- 三条在途流水线 SIGLA-2438 / 2479 / 2499（父票及其全部子票）。
- SIGLA backlog 的分诊（`needs-triage` / `needs-info` → `ready-for-agent` / `ready-for-human` / Canceled，走 [`triage-batch`](../../.agents/skills/triage-batch/SKILL.md) skill，Linear 侧标签映射见 [`triage-labels.md`](./triage-labels.md)「Linear 存量票」）与 `ready-for-agent` 票的实现收尾。

做法：

- 读写命令照旧：`linear issue view SIGLA-<n> --json`、`linear issue comment add SIGLA-<n> --body-file <path>`、`linear issue update SIGLA-<n> --state Done` 等；建票仍须 `--assignee self`（`.claude/hooks/pre-bash-linear-assignee.sh` 仍在拦）。
- `Bash(linear:*)` 放行与 Linear assignee hook 都保留，删除归 SIG-15。
- **新工作一律开在 Multica**：新票、新 PRD、分诊时发现的旁注问题都建在 Multica，Linear 只推进存量票。

## Tracker 收口机器闸

`scripts/tracker-guard.mjs` 守住「GitHub issues 冻结只读」，根命令是 `pnpm tracker:guard`，已接入 CI gates job（`scripts/ci-gates.sh`）。它扫描 Git 已跟踪文件和未忽略的新文件，拦三类当前生产者：

- `.github/**` 的 issues 写权限；
- `.github/**` 当前 workflow/action 中的 GitHub CLI 开票命令与 `peter-evans/create-issue-from-file` action；
- 根 `.agents/skills/**` / `.claude/skills/**` 中把 GitHub issues 当 tracker 的开票指令。

冻结存档仍可读：例如 `gh issue view <n> --json title,body` 不会命中。修改探针后跑 `pnpm tracker:guard:fixtures`（红绿环）。命中时删除 GitHub 开票权限或动作，改用本文件的 `multica issue create` 流程；不要加路径白名单绕过。Linear 写入的冻结闸随 SIG-15 加入。

## 票号写法

Multica 的票号是 `SIG-123`，**不是 `#123`**。commit message、PR 描述、issue 正文里一律写全 `SIG-123`，写 `#123` 会被 GitHub 解释成它自己的编号。`SIG-<n>` 与 Linear 的 `SIGLA-<n>` 在正则上互不包含（`SIG-` 后面紧跟数字），脚本按 `\bSIG-\d+` / `\bSIGLA-\d+` 分开认。

给读 commit message 的 skill 的兜底：本仓库新票号形如 **`SIG-<n>`**，旧票号 **`SIGLA-<n>`** 指 Linear 冻结存档。`/code-review` 这类 skill 默认只认 `#123` / `Closes #45`，读到这一行就知道该找什么。

PR 标题或分支名里出现 `SIG-<n>` 时，Multica 的 GitHub App 自动关联 PR（ADR-0309 D8，接入归 SIG-9；接好之前别把自动关联当既成事实）。

## 状态与标签分两根轴

**状态 = 生命周期**，一张票同一时刻只有一个。🔴 **状态一律按 key 引用，不按中文名**（自定义状态的 key 由系统生成）；判「开放 / 完成」按 `status_category`，不按名字。

| 显示名 | key | status_category | 角色 / 含义 |
| --- | --- | --- | --- |
| 待规划（Backlog） | `backlog` | `backlog` | **开不了工**：未分诊（`needs-*`）、被前序 stage 挡住、或被刻意搁置（独立票带 `ready-*` 留在这里 = 搁置）；agent 负责人在这一列不起跑（ADR-0313 / ADR-0315） |
| 待办（Todo） | `todo` | `todo` | **能开工、没人认领**：规格齐（`ready-*` / wayfinder 决策票）且在 frontier 上；负责人是 agent 时进来就开跑 |
| 进行中（In Progress） | `in_progress` | `in_progress` | 已认领；父票在任一子票开工时进来 |
| 审核中（In Review） | `in_review` | `in_review` | 交付待验证：testnet / 真机取证、对照 AC 逐条核、跑 audit；签名活路径必经人验；PR 合并后自动进入（ADR-0314） |
| 已阻塞（Blocked） | `blocked` | `blocked` | 只用于被外部卡住，配评论说明卡在谁身上 |
| 已完成（Done） | `done` | `done` | 只有 audit 全过才能进入 |
| 已取消（Cancelled） | `cancelled` | `cancelled` | `wontfix` / 重复 |

- **开放** = `status_category` ∉ {`done`, `cancelled`}。**未开始** = `status_category` ∈ {`backlog`, `todo`}。
- 🔴 **状态库只用 7 个内置状态，不建自定义状态**（ADR-0313 / ADR-0314）。未开始类：官方文档写明只有内置 `backlog` 能挡住 agent，自定义 `unstarted` 状态里分配 agent 当场开跑；且服务端把 `backlog` / `todo` 钉在前两列。分诊进度用 `needs-*` 标签表达（ADR-0313）。
- 当前清单以 `multica issue-status list` 为准。看板列序 = 所用工作流的步骤序（「全部任务」看板跟 `Default`，项目看板跟 `Sigla 交付`），不代表语义；服务端把 `backlog` / `todo` 钉在前两步，其余可调：`multica workflow get <工作流> --output json` 取 `.steps` 改序 → `multica workflow update <工作流> --steps-file <path> --dry-run` 看迁移计划 → 去掉 `--dry-run` 落地。

**标签 = 分类轴**，可叠加，且**不随生命周期变化**（唯一例外是分诊时被摘掉的 `needs-*`）：执行模式 `needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human`（每张非 wayfinder 开放票恰好一个，分诊前是 `needs-*`，分诊后是 `ready-*`）+ 性质 `bug` / `feat`（每张实现票恰好一个）+ `wayfinder:*`（只打在 wayfinder 票上）。角色 ↔ 落点的映射见 [`triage-labels.md`](./triage-labels.md)。

🔴 **不要用标签表达状态，也不要用状态表达分类。** 已完成的票保留它当初的标签——否则事后回答不了「这票当初是 AFK 票还是 human 票」。

`multica issue label add` 只收标签 **UUID**（当前清单 `multica label list --full-id`）：

| 标签 | UUID |
| --- | --- |
| `bug` | `d23b74b9-7b1f-41f5-85de-81b5e5947eb6` |
| `feat` | `73e1ec1f-3334-4bf5-ad81-2a5ff9fd717f` |
| `ready-for-agent` | `5ca49bc8-d5d8-4ca7-864e-761b87863d07` |
| `ready-for-human` | `0f551689-6a87-4107-9429-e0ae7e5f6fc4` |
| `needs-triage` | `f16fa81b-0e93-4dff-96a8-36e32d7b16d0` |
| `needs-info` | `d7b7358b-7208-4f09-aa09-d2af4ef145be` |
| `wayfinder:map` | `77bb3961-210d-4098-bca5-982f27205789` |
| `wayfinder:research` | `d3c1f7d2-2780-4f6e-a1d2-dce0813d52da` |
| `wayfinder:prototype` | `177a9238-c8d6-4430-9a37-2310e2d32e16` |
| `wayfinder:grilling` | `234e9a33-26b6-4df8-bfb1-6d740ffc6512` |
| `wayfinder:task` | `077bfef1-c156-4729-86ab-568ca392b37a` |

## 建票契约

🔴 **每次 `multica issue create` 都显式传 `--status`、负责人（`--assignee <名字>`、`--assignee-id <uuid>`，或交互式 `--assignee-picker` 当场选）、`--project`，不依赖默认值。** Multica 默认新票进 `todo`，负责人恰好是 agent 就会立刻开跑；不带项目就挂不上「Sigla 交付」工作流。

```bash
multica issue create \
  --title "<标题>" \
  --description-file <path> \
  --status backlog \
  --assignee-id "$(multica user profile get --output json | jq -r .id)" \
  --project 9c6385d7-43e7-4e30-bf18-8f1708d3c97e
```

- `<path>` 在仓库外（scratchpad 等）时加 `--allow-external-file`，否则整条命令被拒。
- **标签建票后追加**（create 没有 `--label`）：`multica issue label add SIG-123 <label-uuid>`，每个标签一条。
- **入口状态与负责人**（ADR-0309 D6，按 ADR-0315 修订：能开工就 `todo`，开不了工才 `backlog`）：

  | 来源 | `--status` | 标签 | 负责人 |
  | --- | --- | --- | --- |
  | `/to-spec` 父票 | `todo` | `ready-for-agent` + 性质 | P1 期间是维护者本人（P2 起 `sigla-orchestrator`） |
  | `/to-tickets` 子票 | `backlog` + `--parent` + `--stage`，全部建完跑 `node scripts/multica-advance.mjs <父票>` | ready-* + 性质 | P1 期间是建票人（P2 起 agent 票给 `sigla-implementer`） |
  | `/wayfinder` map | `todo` | `wayfinder:map` | 建票人 |
  | `/wayfinder` 决策票 | `backlog` + `--parent <map>`，建完跑 `multica-advance.mjs <map>` | `wayfinder:<type>` | 建票人 |
  | dogfood / parity-audit / 外部报告 | `backlog` | `needs-triage` + `bug` 或 `feat` | 建票人 |
  | 设计稿票 | `todo` | `ready-for-human` | 大佬 |

- 自己的 user id：`multica user profile get --output json | jq -r .id`；成员与 agent 列表：`multica workspace member list`、`multica agent list`。`--assignee` 是模糊匹配，脚本里优先用 `--assignee-id`。
- 正文要链接 ADR、spike 等仓库文件时，先把这些文件提交并推上去，再建票；否则 develop 链接是死链。
- 机器闸（仅 Claude Code）：`.claude/hooks/pre-bash-multica-create.sh` 拦下缺 `--status` / 负责人（`--assignee` / `--assignee-id` / `--assignee-picker`）/ `--project` 任一的 `multica issue create`，同一条命令里建多张票逐张检查；引号感知切词（引号值里的假 flag 不算数），`env` / `xargs` / `bash -c` / `eval` / `$( )` / 反引号里的建票递归检查，解析不了就拦（fail closed）；`grep "multica issue create"` 这类搜索不拦。红绿环：`pnpm tracker:multica-hook:fixtures`。Codex / OpenCode 没有这道闸，靠本节约定。

## 常用操作

完整参数以本机 `--help` 为准。下面 `SIG-123` 位置也接受 UUID。

- **读票**：`multica issue get SIG-123 --output json`（正文、状态、`status_category`、标签、`parent_issue_id`、`stage`）
- **读评论**：`multica issue comment list SIG-123 --output json --compact`（已 resolve 的线程默认折叠，要全文加 `--full`）。JSON 里正文在 `content`，不是 `body`；用 `tracker.mjs` 的规整函数读，别自己猜字段。
- **读历史**（何时进的某状态、卡了多久）：`multica issue timeline SIG-123 --activity-only --output json`
- **评论**：`multica issue comment add SIG-123 --content-file <path>`；回复某条评论加 `--parent <comment-id>`。`--content-file` 默认要求文件在当前目录内，评论文件放 scratchpad 时带 `--allow-external-file`；命令里有括号或嵌套 shell（`$(…)`）会被钩子拦，复杂逻辑写成脚本文件再调
- **改状态**：`multica issue status SIG-123 <key>`（key 见上表）。负责人是 agent 时，推到会触发它的状态就会开跑；只想改状态不开跑加 `--no-start`
- **改负责人**：`multica issue assign SIG-123 --to-id <uuid>`（或 `--to <名字>`；`--unassign` 清空；`--no-start` 不触发 agent）
- **加 / 减标签**：`multica issue label add SIG-123 <label-uuid>` / `multica issue label remove SIG-123 <label-uuid>`；看当前标签 `multica issue label list SIG-123 --output json`。增减是逐个的，不存在 Linear 那种「全量替换」坑
- **改正文**：先 `multica issue get SIG-123 --output json | jq -r .description > <path>` 取最新正文，在临时文件里做最小修改，再 `multica issue update SIG-123 --description-file <path>`。🔴 整篇替换，没有原子 patch；改前必须重新读最新正文
- **改标题 / 父票 / stage**：`multica issue update SIG-123 --title …` / `--parent SIG-60`（`--parent ""` 清除）/ `--stage 2`
- **标记重复**：`multica issue status SIG-123 cancelled --duplicate-of SIG-100`
- **搜索**（标题 + 正文 + 评论）：`multica issue search "<关键词>" --project 9c6385d7-43e7-4e30-bf18-8f1708d3c97e --output json`；含已完成 / 已取消加 `--include-closed`
- **列票**：`multica issue list --project 9c6385d7-43e7-4e30-bf18-8f1708d3c97e --status <key> --output json`；只要部分字段加 `--fields identifier,title,status,status_category`

### 分页：`issue list` 单次最多 100 条

`--limit` 上限 100（默认 50）。要全集就按 `has_more` 翻页，`--offset` 每次加上本页条数：

```bash
offset=0
while :; do
  page=$(multica issue list --project 9c6385d7-43e7-4e30-bf18-8f1708d3c97e \
    --limit 100 --offset "$offset" --output json \
    --fields identifier,title,status,status_category)
  printf '%s' "$page" | jq -c '.issues[]'
  [ "$(printf '%s' "$page" | jq .has_more)" = true ] || break
  offset=$((offset + $(printf '%s' "$page" | jq '.issues | length')))
done
```

开放票 = 上面输出再按 `status_category` 过滤掉 `done` / `cancelled`。

### 已知 CLI 坑

1. 🔴 **`multica issue create --output json` 可能输出非法 JSON**（实测 2026-11-16），别直接 `| jq` 取结果。建完用标题搜回票号，再用 `multica issue get <票号> --output json` 读权威结果。
2. `--description-file` / `--content-file` 默认拒读工作目录外的文件，见「动手前」。
3. `--project` 只认 UUID 或十六进制前缀，传项目名 `Sigla` 报 `resolve project: expected a UUID prefix`。
4. `multica issue search` 对数字 / 形如票号的查询按编号优先匹配，且不校验前缀（见 `--help`）：搜 `SIGLA-2438` 会把编号 2438 的 `SIG-` 票（若存在）排在最前。查 Linear 旧票去 Linear 存档。

## 拆票：曳光弹式垂直切片

一个功能要拆成多张票时，每张都是一刀**垂直切片**：窄但完整地穿过 schema → API → headless → UI → 测试，做完单独可演示 / 可验证；第一刀是打通全链路的曳光弹，重构类预备票排在最前。按层拆只用于一处机械改动波及全仓的宽重构（expand → 分批迁移 → contract）。照稿还原票是唯一常规例外：设计稿判官（ADR-0190 / 0191）要求钉稿后统一还原。大佬可用 `/to-tickets` 驱动；先有规格（`/to-spec`）再拆。

## 父子与 stage（取代阻塞边）

Multica 没有 blocks / blocked-by 关系（ADR-0309「已知妥协」1）。依赖用**父票 + 子票 stage** 表达，不要在正文里写「Blocked by: SIG-12」这种散文充当机器关系。

- **父子**：建子票时传 `--parent SIG-60`（接受票号或 UUID）；事后改用 `multica issue update SIG-61 --parent SIG-60`。
- **stage**：`/to-tickets` 拆出的依赖按拓扑层写成 `--stage 1/2/3…`（≥1），曳光弹和预备重构放在 stage 1。同一 stage 内的票互不依赖、可并行；stage N 全部 `done` / `cancelled` 才轮到 stage N+1。不设 stage 的子票（unstaged）不参与排队。
- **ready-for-human 子票的 stage**：stage 闸把同 stage 的未完成票都当 blocker。没有 agent 票依赖的 ready-for-human 子票（设计稿、人工验收等）不许放进比 agent 票更早的 stage——按它真正挡住谁来排（挡住哪张票就排在那张票的前一层），什么都不挡就放最后一个 stage；否则它没做完，后面无关的 agent 票全卡在 frontier 外。
- **读子票**：`multica issue children SIG-60 --output json` → `{ stages: [{ stage, total, done, issues: [...] }], unstaged: [...] }`，每张子票带 `status` 与 `status_category`。
- **跨父票阻塞**：把被挡的票推到 `blocked`，并发一条评论写明 blocker 票号和卡点；blocker 结束后推回原状态。

## Frontier 查询（哪些票现在能开工）

**放行**（ADR-0315）：`node scripts/multica-advance.mjs <父票>`（`--all` 扫全项目，`--dry-run` 只看计划）把 frontier 上带 `ready-*` / `wayfinder:<非 map>` 的 `backlog` 子票推 `todo`，有子票开工时把父票推 `in_progress`。`close.mjs` 收尾后自动对父票跑一次；子票被取消或手动推 `done` 后手动跑。正常情况下 frontier 上的票都已在 `todo`，下面的查询用来核对。

**frontier = 最早一个未完成 stage 里、状态分类为未开始（`backlog` / `todo`）的子票。** 「未完成 stage」= 其中至少一张票的 `status_category` 不是 `done` / `cancelled`。认领看状态，不看负责人（票一出生就有负责人）。

```bash
multica issue children SIG-60 --output json | jq -r '
  [.stages[] | select(any(.issues[]; .status_category != "done" and .status_category != "cancelled"))][0].issues[]?
  | select(.status_category == "backlog" or .status_category == "todo")
  | .identifier'
```

输出为空有两种情况：最早未完成 stage 里的票都已认领（进行中 / 审核中 / 已阻塞），或全部 stage 都已完成。用 `multica issue children SIG-60` 的表格输出区分。unstaged 子票不受 stage 约束，未开始即可开工。

## PR 作为需求入口

**否。** _(若本仓库要把外部 PR 也纳入 triage 队列，把这行改成「是」；`/triage` 读这个开关。)_

代码在 GitHub、票在 Multica，靠前缀区分：`SIG-42` 一定是 Multica 票，`SIGLA-42` 一定是 Linear 存档，`#42` 一定在 GitHub 上。`#42` 本身仍有歧义（GitHub issue 与 PR 共享编号空间），引用时说全：`GitHub issue #42` / `PR #42`。

## skill 说「publish to the issue tracker」时

在 Multica 建一张票，按「建票契约」显式带状态、负责人、项目，再追加标签：

```bash
multica issue create --title "<标题>" --description-file <path> \
  --status <入口状态 key> --assignee-id <uuid> \
  --project 9c6385d7-43e7-4e30-bf18-8f1708d3c97e
multica issue search "<标题>" --project 9c6385d7-43e7-4e30-bf18-8f1708d3c97e --output json   # 取票号（create 的 JSON 不可靠）
multica issue label add SIG-<n> <label-uuid>
```

子票再加 `--parent SIG-<父> --stage <n>`。

## skill 说「fetch the relevant ticket」时

```bash
multica issue get SIG-<n> --output json
multica issue comment list SIG-<n> --output json --compact
multica issue children SIG-<n> --output json   # 父票时
```

`SIGLA-<n>` 是 Linear 存档：`linear issue view SIGLA-<n> --json --show-resolved-threads`。

## 设计稿交接与读取（ADR-0190 / ADR-0191 / ADR-0193 / ADR-0194）

设计稿住在 claude.ai 的 **Sigla Design** canvas（<https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X>）：按功能区分页，每页上 web 下 mobile，artboard 文件名 `web-*.dc.html` / `mobile-*.dc.html`。canvas 是唯一可编辑的活稿；仓库根 `design/` 是它的**只读镜像**（`design/project/` 与 canvas 的 `project/` 逐路径对应，`design/canvas.lock.json` 记 version 与每个文件的 sha256），任何 agent（Claude / Codex / Cursor）都从这里读稿。镜像只由 `design-pull` skill 从 canvas 整体拉取，永不手改，`pnpm design:check`（在 `arch:audit` 里）逐字校验。票面钉住哪张稿，哪张就是判官。Multica 不建自定义属性（ADR-0309 D4），「设计稿」是 description 里的一个固定段落。

### 交接（票进 `ready-for-agent` 之前）

1. **拉取**（Claude 会话）：跑 `design-pull` skill，把 canvas 整体拉进 `design/`、重算 lock、单独 commit（`chore(design): pull canvas <version>`）并推上去。交接人负责这一步——用 Codex / Cursor 的实现者拉不了 canvas。
2. description 加这一段，四项缺一不可（version 取 lock 的 `version`，sha256 取 lock 里该 artboard 的值），并挂一张该 artboard 的截图（Play 全屏视图截取，mobile 默认暗色）。用 `pnpm design:handoff` 从 lock 生成并回写，不手抄：

   ```bash
   pnpm design:handoff SIG-123 'web-trade' 'mobile-trade*'                                   # 只打印段落
   pnpm design:handoff SIG-123 'web-trade' 'mobile-trade*' --write --screenshot <截图.png>…    # 回写票正文 + 上传截图
   ```

   `--write` 先读最新正文，已有「## 设计稿」段（到下一个 `## ` 标题或文末）整段替换，没有则追加到文末，段外正文逐字不变；重新交接时直接再跑一遍。`--screenshot` 可重复，每张作为 Multica 附件上传到本票、以图片链接嵌在段内，随段一起被下次交接替换（旧附件留在票上，不再被引用）。段落长这样：

   ```markdown
   ## 设计稿

   - canvas：https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X
   - version：1792900951-46bc
   - artboard：project/web-trade.dc.html · sha256：`<design/canvas.lock.json 里该文件的 sha256>`
   - 截图：![web-trade.png](<上传后的附件链接>)
   ```

   一张票涉及多张 artboard（例如同一功能的 web + mobile），每张各占一行 artboard / sha256，canvas 与 version 共用。票号前缀决定后端：`SIG-` 写 Multica；`SIGLA-` 只给切换日前的 Linear 存量票（见「切换日前的 Linear 存量票」）写 Linear 正文，不支持 `--screenshot`。`.dc.html` 不挂附件——冻结版本在 git 历史里（`git log -- design/project/<artboard>`）。

### 实现（开工时，任何 agent）

- **先认领**：开工前 `multica issue get SIG-123` 看状态、`multica issue comment list SIG-123` 看最新评论——别的会话可能已在做或已做完（状态不是 `backlog` / `todo` 就停下核对）；确认没人做，第一时间 `multica issue status SIG-123 in_progress`，再动手查代码或服务器。会话早先读过的票面不算数，开工这一刻重读。
- 票面**有**「设计稿」段：读 `design/project/<artboard>`，比对 `design/canvas.lock.json` 里该文件的 sha256 与票面 sha256（也可 `shasum -a 256 design/project/<artboard>` 自算，结果相同）。
  - 相同 → 照稿实现，还原契约走 `coding-standards` skill `references/uikit-composition.md`「从设计稿还原时」（ADR-0061）。屏用 `<dc-import name="MobileX">` 引的 kit 部件读同目录的 `design/project/MobileX.dc.html`。
  - 不同 → 先 `git pull` 再比（本地镜像可能比交接那次旧）。仍不同、或文件不存在（被改名 / 删除）→ **停下来问交接人**是否纳入本票，不自行择一。version 变了但 sha256 没变不算漂移（version 是整个 canvas 的，改别的页也会变）。
- 票面**没有**「设计稿」段：没有设计稿判官。已上线的屏以现行代码 + 其 ADR / 票的裁决为准（ADR-0190 决策 2），不去翻旧稿补判官。
- 交接后 canvas 上又改了：镜像不会自己更新。交接人负责重新拉取、更新票面四元组；用 Claude 的实现者可直接读活稿发现这类漂移，发现了同样停下来问。
- 看渲染效果：`design/` 只含源码，离线渲染不了（依赖 Design 类型运行时）。用票上的截图，或 ego-browser（已登录 claude.ai）打开 canvas 的 Play 视图，不在编辑态点画布。

### mobile 稿（ADR-0193）

- **可钉范围**：Trade、Wallet & Account、Explore、Onboarding、Bot 五个功能区的 mobile 行已于 2026-10-25 全部迁成可编辑 artboard 并对齐现行 App，都可以钉。旧原型只在 tag `design-legacy-final` 里，不是判官，不拿来补判官。
- **文件名**：一屏一个 artboard，`mobile-<屏>.dc.html`；底部弹层 `mobile-<屏>-sheet-<名>.dc.html`，背景是它所在的屏。只能从深链或门后进入的屏，入口写在 artboard 标题里（如「Referrals · 入口：/join 深链」）。
- **Mobile kit 与代码同名**：「Mobile kit」页的 `Mobile<Name>.dc.html` 对应 `apps/mobile/src/ui` 里的 `<Name>`（`MobileButton` ↔ `Button`、`MobileSettingsRow` ↔ `SettingsRow`）。照稿实现时直接用同名组件，尺寸档 / `variant` / `tone` 按 kit 的调节项取，不在屏里手搓同形件。
- 🔴 **屏的 sha256 不包含 kit**：屏用 `<dc-import>` 引 kit，改 kit 会改所有屏的渲染，但屏文件的 sha256 不变。所以改组件的票钉 `Mobile<Name>.dc.html` 本身，配套改 `apps/mobile/src/ui`；改屏的票只钉屏，屏的漂移判定照旧只比屏文件。
- **尺寸单位**：画布 402×874，数值是渲染后的 pt。`apps/mobile` 的 NativeWind `inlineRem=14`，照稿写任意值（`h-[40px]`），不要把 px 换算成 rem 档。
- **主题**：每屏有 `theme` 调节项（`mobile-dark` / `mobile-light`），交接截图默认用暗色。
- 实现后核对现行 App 走 `verify-mobile` skill（iOS simulator），不是 ego-browser。

## 实现票的收尾（`ready-for-agent` / `ready-for-human`）

`/implement` 这类 skill 只管到「commit 到当前分支」为止，**tracker 的状态不会自己动**。收尾是实现者当轮的活，不留给人——AFK 票的全部意义就是人不在场。

**开工第一件事**：

```bash
multica issue assign SIG-123 --to-id "$(multica user profile get --output json | jq -r .id)" --no-start
multica issue status SIG-123 in_progress --no-start
```

`in_progress` 就是认领信号，frontier 据此排除这张票；没有这一步，两个 agent 能同抢一张票。改负责人是把它改成实际干活的人（建票人自己接手时不变）。

**完成判据 = commit 落到 feature 分支且本票相关的测试 / AC 验证绿。** 全量质量门（typecheck / lint / affected 测试 / react-doctor / fixtures）在 CI，不等它（ADR-0308 §10）；想推前早知道跑 `pnpm check`。不等合并进 develop / main：下游消费者是 stage 闸和下一票的 agent，它们问的是「能不能开工」，这个信号在 commit 那刻就成立；发布态由 release 晋升 PR 承载。分支若被丢弃或回滚 ⇒ 把票改回 `todo` 并说明。

收尾三步，缺一不可。AC 都验过、证据写进文件后，`node .agents/skills/ticket-pipeline/scripts/close.mjs SIG-123 <evidence.md>` 一条命令做完三步、对父票跑 `multica-advance.mjs` 放行下一批，并跑 audit 五项核对（在票的提交所在 worktree 里跑）；下面是它做的事，也是手动做法：

1. **勾 AC**：重新读取最新正文，在临时 Markdown 文件中把已验证的 `- [ ]` 改为 `- [x]`，再整篇提交。AC 里「反证跑过」「既有断言全绿」这类只有实现者知道结果，**勾选就是签字**。流水线子票的合入闸 AC（`pnpm check` / `ci-ok` 那条）留空，由编排者合 develop 前统一勾（ticket-pipeline 第 5 步）。

   ```bash
   multica issue get SIG-123 --output json | jq -r .description > <ac.md>
   # 编辑 <ac.md>，只改勾选框
   multica issue update SIG-123 --description-file <ac.md>
   ```

2. **证据评论**：带四样——commit SHA + 分支 + 闸的**具体数字**（测试条数 / 反证转红了哪几条 / baseline 有无新增）+ 🔴 **与票面的偏差**。偏差最要紧：换过的夹具、砍掉的超纲实现、票面没要求却补的用例，只写进 commit message 就等于没写——别人回头查的是票。存量债导致的红闸也在这里说清是存量，否则下一个人会当成本票的回归。

   ```bash
   multica issue comment add SIG-123 --content-file <evidence.md>
   ```

   CI 结论不回写票：develop 上 CI 红由专职 agent 自动接手修（ADR-0308 §10），修复提交挂引入红灯的原票号，票**保持 `done`**。

3. **推到已完成**：

   ```bash
   multica issue status SIG-123 done
   ```

   **自己验不了的票不推 `done`，推 `in_review`**（ADR-0314）：签名活路径、实现者跑不了的设备。负责人改为验证者，证据评论里写清还要验什么；验证者验过再推 `done`，不过就退回 `in_progress`。

（临时文件在仓库外时，`update` 与 `comment add` 都要加 `--allow-external-file`。）

**标签不动**（理由见「两根轴」）。

**改完状态核两个数**（机器闸，不是装饰）：

- 父票的 stage 计数应当加一：`multica issue children <父票> --output json`，本票所在 stage 的 `done` 增加；
- 重跑一次「Frontier 查询」：本 stage 收齐后，下一 stage 的票应当出现在 frontier 里，且已被放行到 `todo`（`close.mjs` 自动跑 `multica-advance.mjs`；手动收尾的自己跑）。

票不推进到 `done`，后一 stage 的票在 frontier 查询里**真的**开不了工。

## Wayfinding operations

`/wayfinder` 用。**map 是一张票，决策票是它的子票。**多个会话并行做同一张 map 的票时，按 [`parallel-sessions.md`](./parallel-sessions.md) 协作（认领、ADR 预分配号、按路径提交、map 正文串行改）。

- **Map**：一张打 `wayfinder:map` 标签的票，正文放 Destination / Notes / Decisions-so-far / Not yet specified。按「建票契约」建（`--status todo`，负责人 = 建票人），再 `multica issue label add SIG-<map> 77bb3961-210d-4098-bca5-982f27205789`。
- **决策票**：同样建票（`--status backlog`），加 `--parent SIG-<map>`，再打 `wayfinder:<type>` 标签；第二遍连好 stage 后跑 `node scripts/multica-advance.mjs SIG-<map>`，frontier 上的进 `todo`，`<type>` ∈ `research` / `prototype` / `grilling` / `task`（UUID 见标签表）。HITL 票负责人给人，research 可给 agent（P2 起）。
- **依赖**：决策票之间有先后时用 `--stage` 分层，见「父子与 stage」。
- **Frontier**：见上面「Frontier 查询」，父票传 map 票号。
- **认领**：`multica issue status SIG-123 in_progress --no-start`（必要时先 `assign` 给自己）—— 本次会话的第一次写操作。认领信号是状态，不是负责人。
- **结票**：`multica issue comment add SIG-123 --content-file <path>` → `multica issue status SIG-123 done` → 重新读取 map 最新正文，把结论指针（链接 + 一句话）追加到 Decisions-so-far 后用 `multica issue update SIG-<map> --description-file <path>` 提交。CLI 没有原子 patch，并发 map 编辑必须串行化。
