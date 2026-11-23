---
name: parity-audit
description: 全站对齐审计——以 Hyperliquid 官方 testnet 为判官，逐功能面实操对比 testnet.sigla.pro，产出落在 Multica 待规划、带 needs-triage 与性质标签的票。无参数 = 全站编排（可断点续跑）；参数 = 功能面票前缀或名称，只审该面。触发：「对比审计 <面>」「parity audit」「重审 <面>」「和 HL 官方对齐检查」。区别于 dogfood（漫游找未知 bug）。
---

# Parity Audit（全站对齐 HL 官方）

- 我方：`https://testnet.sigla.pro/en-US/...`
- 判官：`https://app.hyperliquid-testnet.xyz/...`
- 语义终审：<https://hyperliquid.gitbook.io/hyperliquid-docs>，UI 有争议时查文档，结论附具体 URL

**会真下单、会开票**：如果不是大佬本轮明确要求审计而被触发，先说明要审的范围、等大佬确认后再开工。

官方有、我方没有 = **缺失**；我方有、官方没有 = **偏离**，两类都要报。终点是一批 Multica 票（`SIG-<n>`），**不改业务代码**。

**分工**：主线程负责编排、列矩阵、定性、开票和回写；浏览器实操全部派给 `ego-browser-runner` 子 agent（PreToolUse 闸不允许主线程开浏览器）。runner 看不到主线程上下文，每次派活都按 [`references/runner-brief.md`](./references/runner-brief.md) 写完整 brief。

## 四条不变量

1. **从零实测**：矩阵每一格都必须在本轮于官方站实际测过。旧票票面、spec、记忆、上轮结论里的「官方如此」都**不算证据**，只用于去重和 Done 判定（先例：SIGLA-73/99/203 的前提都被线上实测推翻过）。
2. **写动作真做**：真下单、真触发、真撤单，结果以 HL `/info` 回读为终审。确实测不了的格子标「未实测 + 具体理由」，理由要写清「试过什么、卡在哪」，不能只写「未实测」。
3. **共享账户**：两站登录同一个 testnet 地址。开审前先快照；只动本轮自己造的单和仓（按记下的 oid / 仓位）。Cancel All / Close All **永不提交**（只点到确认框为止）；Reverse / Market Close 只能对**本轮自己开的仓**提交，开审前就有的仓一律只点到确认框。
4. **一面一前缀**：一面一轮的所有票都用 `surfaces.md` 里该面的票前缀（子面是 `[页/子面]` 两段式），**逐字复制**；即使差异落在邻面也不换前缀，跨面事实写进正文。

## 轮次台账（断点续跑）

轮次 id = `YYYY-MM-DD-<范围>`：全站用 `all`，单面用该面 slug（如 `2026-10-06-all`、`2026-10-06-market-order`），同一天的全站轮和单面轮各用各的台账。台账目录（绝对路径，填进 brief）`<repo>/.scratch/parity-audit/<轮次>/`（gitignored）：

| 文件 | 内容 |
|---|---|
| `progress.md` | 每面一行：`pending → running → judged → ticketed → done`、覆盖率 `N/M`、票号、runner 耗时 |
| `baseline.json` | 开审前快照：`frontendOpenOrders`（带 timestamp）、`clearinghouseState`、`spotClearinghouseState` |
| `ledger-own.md` | 本轮自己造的 oid 与仓位（runner 每次下单 / 开仓即追加），清场只按它处理 |
| `<slug>.matrix.md` | 主线程列的矩阵（格子 id + 要测什么） |
| `<slug>.runner.md` | runner 回交的实测记录（runner 自己写盘） |
| `<slug>.verdict.md` | 主线程定性结果（差异 → 票号 / comment / 存疑） |

开工先找**同范围**有没有未完成的台账：有就从第一个不是 `done` 的面续跑，别新开一轮。单面调用不碰全站台账。

## 流程

### 0. 预检（全站编排跑全部；单面调用跑 2~4）

不重复跑：限流闸（3）当天已在别的台账 `progress.md` 记为 done 且无 429 的，直接引用其结论。账户态闸（2）与快照（4）只有**写面**（矩阵含下单 / 撤单 / 划转 / 签名等写动作格）才跑；**读面**整段跳过，也不建 `baseline.json` / `ledger-own.md`、不做清场。

1. **面清单对账**：派一个 runner 用 DOM 枚举两站的全部入口（顶部导航、More 菜单、账户下拉、footer、设置页各 tab），和 [`references/surfaces.md`](./references/surfaces.md) 对差。官方有、清单里没有的面：先用候选前缀在 Multica（`multica issue search`）与 Linear 冻结存档（只读）各搜一遍确认没被用过，**开第一张票之前**就写进 surfaces.md（之后一律逐字复制），收尾时报给大佬。
2. **账户态闸**：runner 核对两站是否登录同一地址，官方和 Sigla 是否都已 Enable Trading。判据看**提交按钮文案是 `Place Order`**，不看 `Buy / Long`。没过的话，runner 先点到签名请求发出为止，再由主线程请大佬签：官方在钱包扩展里签；Sigla Web 只剩扫码配对登录（SIGLA-1706），在 Sigla App 的待签确认面上签。**这道闸不绿不开工**：R2 有一半写路径是因为 Sigla 没 Enable Trading 而整批跳过的。
3. **限流闸**：runner 在 `/trade/ETH` 用 `drainEvents` 采 1 分钟自身 `/info` 请求，按「类型 × 状态码」计数。SIGLA-364（429 风暴）已 Done；如果 429 又出现，先开 🔁 回归票，再按 `browser-pitfalls.md`「限流」节的冷却技法续审。
4. **快照**：写 `baseline.json`。
5. **报时长并确认范围**（仅全站）：列出待审面（跳过 surfaces.md 里标「🙋 人工专项」的面，单独列出提醒大佬另约时间）、批次和预估时长（有台账耗时数据就按均值算，没有就按每面 45 分钟估），大佬确认后再开跑。

### 1. 每面循环（串行，一次只跑一个 runner）

串行的原因：只有一只浏览器、账户是共享的、HL REST 每 IP 1200 weight/min、testnet WS 每 IP 15 连接，并行 runner 会互相污染状态轴。

1. **去重基线**（主线程）：按前缀拉该面全部票（含 Done/Canceled）——Multica 用 `multica issue search "<前缀>" --project <id> --include-closed`，历史票在 Linear 冻结存档里只读查（`linear issue query --search`，不写）；再按面名关键词补捞，关键词里**必须带「隐藏 / 下线 / 移除 / 暂时不要」**；同时在 Multica 按 `created_at` 拉当天所有票（并行 session 可能刚在邻面开过）。如果命中「本面被刻意隐藏或下线」，先问大佬这个面还审不审（先例：Outcomes 轮 9 张票全落在用户进不去的页面上）。另外列出该面全部 Done 票：每张按 `judgement-rules.md` 的幽灵 Done 判据跑 `merge-base`（零成本，不上浏览器）；再挑出其中「已裁决偏离」的 Done / Canceled 票（按 ADR 或产品裁决刻意不对齐官方的），作为定性时的豁免清单。**不单独线上复演 Done 票**：Done 票多是对齐修复，回归必然在矩阵从零实测里表现为 ≠，到第 6 步对回去即可。
2. **列矩阵**（主线程）：先读 [`references/matrix-axes.md`](./references/matrix-axes.md) 判面型、选主轴，再叠加通用轴，加上 `surfaces.md` 里该面「上轮挂账」的每一项（每项单独一格），写进 `<slug>.matrix.md`。命中 `surfaces.md` 顶部「已知全局差异」的现象不单列格。**上限约 45 格**：超了就按 `matrix-axes.md` 记的历轮产出率砍低产出轴，或继续拆子面。**完成标准：每格有 id、写明测什么、在哪个状态下测。**
3. **派 runner**：按 `runner-brief.md` 组装 brief，把矩阵原文、Done 复验清单、该面在 surfaces 里的整段内容都贴进去。
4. **收结果、查完整性**：逐格核对。缺官方实测、缺我方实测，或「未实测」理由不具体的格子，用 `SendMessage` 发回**同一个 runner** 补测（它的上下文还在），别新开 runner。**完成标准：`已实测 + 有据未实测 = 全部格`。**
5. **定性**（主线程）：每条差异都过一遍 [`references/judgement-rules.md`](./references/judgement-rules.md)。拿不准的格子发回 runner 按规则重测（换市场、换视口、同帧重采、找正对照）；重测后仍拿不准，记为「存疑待裁决」，不开票。
6. **Done 判定**（不单独复演）：第 1 步 `merge-base` 不过的判 👻；第 5 步每条 ≠ 拿去比对 Done 清单，命中且该票 AC 覆盖此现象的判 🔁（按 `judgement-rules.md` 查冲掉它的 commit、查是否被更晚 ADR 取代）；命中「已裁决偏离」清单的判「已裁决偏离」，不开票。👻 和 🔁 都 comment 到原票，不开新票。其余 Done 票不逐张列。
7. **开票**：按下方开票规范执行。每开一张票前查两次：Multica 再搜一次，以及 `git log --all -S '<差异涉及的字面量>'`（看是否已有未推送的 commit 修过）。
8. **回写**：`progress.md` 标 `done`；`surfaces.md` 该面的「状态」改成 `<轮次> 已审（SIG-…；覆盖 N/M）`（子面还没有状态行的，新增一行），「上轮挂账」**整段替换**成本轮的未实测项。回写前先 `git diff surfaces.md`，看有没有别的 session 同期写入。

### 2. 收尾回复（单面一份；全站在全部面完成后再出一份汇总）

1. **开票清单**：票号 + 标题 + label，并分组为「建议升 ready-for-agent（证据齐、AC 可写）」/「建议 ready-for-human（需要产品取舍）」。这只是建议，label 不动。
2. **覆盖率**：每面 `已实测 N / 应测 M`，列出有据未实测的格子及理由。
3. **存疑待裁决**：包括「这个面还要不要」「官方自相矛盾」「按上下文分叉」这类问题。
4. **Done 判定**：只列 👻 / 🔁 / 已裁决偏离命中，其余不列。
5. **清场证明**（仅写面）：`ledger-own.md` 里的 oid 全部不在 `frontendOpenOrders` 中；本轮开的仓已用 reduce-only 平掉；baseline 里原有的挂单和仓位全部仍在（并行 session 新增的不算）。
6. **没发出去的 comment**：原票在 Linear 冻结存档、改写进了哪张新票的正文。

新踩的坑回写到 `judgement-rules.md`（判定类）或 `browser-pitfalls.md`（操作类），不写回本文件。

## 开票规范

- **标题**：`<票前缀> <一句话现象>`。
- **正文首行固定**：`审计轮 <轮次> · 上轮 SIG-<a>~<b>`（上轮还在 Linear 存档的写 `SIGLA-<a>~<b>`）。一轮的票用前缀 + 首行两个 token 就能全部捞出来。
- **正文段落**：现象 / 复现步骤（URL + 每步动作）/ 官方实测（原文值）/ 我方实测（原文值）/ 判定依据（文档 URL 或 `/info` 响应）/ 严重度 / AC 建议。
  - 严重度：P0 功能坏 · P1 数值或语义错 · P2 功能缺失 · P3 视觉细节。
  - 证据以可复现的文字为主（精确值、原文文案、DOM 探针、wire 片段）；截图只用于现场定性，不作为票内主证据。
- **状态与标签**（语义见 [`docs/agents/triage-labels.md`](../../../docs/agents/triage-labels.md)，命令与 UUID 见 [`docs/agents/issue-tracker.md`](../../../docs/agents/issue-tracker.md)「建票契约」）：
  - 状态一律 `--status backlog`，建完追加 `needs-triage` 标签；负责人 = 建票人（`--assignee-id <自己的 user id>`）；`--project` 必带
  - 性质二选一，建完用 `multica issue label add` 追加：`bug`（行为、数值或语义错）· `feat`（官方有、我方无，或视觉 / UX 细节）
  - 其余字段（parent、stage、别的标签）都不动
- **已有票的处理**：
  - 已有票覆盖的差异只补 comment（`multica issue comment add`），不重开。既有票在 Linear 冻结存档（`SIGLA-<n>`）时不往那边写：在 Multica 新开票，正文首段引 `SIGLA-<n>`。命中「已知全局差异」清单的现象**不 comment**，收尾里记一行「同 SIG-xxx / SIGLA-xxx」即可；只有出现在清单未列的新组件 / 新路径上才 comment。
  - Canceled 票的现象再次出现：comment 到原票，并列入收尾第 3 节。
  - 原票在 Linear 存档写不进去（冻结）：把内容写进新票正文，并在收尾第 6 节点名。
- **CLI**：`multica` CLI 的用法见 [`docs/agents/issue-tracker.md`](../../../docs/agents/issue-tracker.md)。

## 参考层（按时机读）

| 何时 | 文件 |
|---|---|
| 预检 1、去重基线、回写 | [`references/surfaces.md`](./references/surfaces.md)：功能面目录（前缀、入口、面型、批次、历轮票、上轮挂账） |
| 列矩阵前 | [`references/matrix-axes.md`](./references/matrix-axes.md)：六种面型主轴 + 每面都加的通用轴 |
| 派 runner 前 | [`references/runner-brief.md`](./references/runner-brief.md)：brief 模板与回交格式 |
| 定性每条差异前 | [`references/judgement-rules.md`](./references/judgement-rules.md) |
| runner 开浏览器前（brief 要求它读） | [`references/browser-pitfalls.md`](./references/browser-pitfalls.md) |

这些都是历轮审计攒下的踩坑，每条规则背后都有一次开错票或漏票的先例。
