---
status: accepted
date: 2026-07-23
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 让本仓对通用 `/code-review` 可读：修仓不 fork、根级 `CODING_STANDARDS.md` 是投影、决策留痕

大佬希望外部通用工具 `/code-review`（以及任何吃「标准文档」约定的通用工具）能读懂本仓、给出准确的两轴（Standards / Spec）review。本 ADR 固化为达成这一目标而拍的一批**有争议、会被后来 agent 翻案**的元决策，并据实记录基线实测（`.scratch/code-review-legibility/issues/01-baseline-evidence.md`）几乎推翻全部立项直觉的过程事实。它 justify 三件交付物：根级 `CODING_STANDARDS.md`（薄投影 + 小 payload）、删腐掉的 `docs/code-review-guide.md`、一道 supersede 探针。

## Status

accepted（2026-07-23，`code-review-legibility` wayfinder/grilling 会话收口，八张票全关后 `/to-spec` 收拢）。判官 = `~/.claude/skills/code-review/SKILL.md`（外部通用 skill 原文）+ 本仓 `AGENTS.md`。完整论证过程留档 `.scratch/code-review-legibility/`（`MAP.md` + `PRD.md` + `issues/*`）；本 ADR 只落结论与不可丢的过程事实，不复述论证。

## 决策

### D1 — 走 A（修仓库），不 fork `/code-review` 进 `.claude/skills/`

**修仓库，让任何吃「标准文档」约定的通用工具都受益，skill 一字不改。** fork 一份仓库专属的 review skill 会把维护成本转嫁到我们身上，且只服务这一个工具；修仓库（放一份 skill step 3 明文提名的 `CODING_STANDARDS.md`）是一次性投入、对所有 literal-read 外部工具通用。若日后通用 skill 的形状被证明根本喂不动本仓，那是重画终点、另开一轮，不在本决策。

### D2 — 不把 1750 行标准内容搬出 `.claude/`

**真相源仍在 `coding-standards` skill 的 `references/*`，根级文档只做投影。** 把标准正文搬到仓库根会制造第二事实源、翻转维护成本，且与本仓「按需层承载全文规范、always-on 层只放路由」的既定分工（见 `CLAUDE.md` 顶部「monorepo 宪法 + 路由器」定位）冲突。投影的翻转成本不值。

### D3 — 不建 `CONTRIBUTING.md`

**读者 = agent，人类流程文档在本仓是 cargo cult。** `CONTRIBUTING.md` 是给人类贡献者的协作流程约定；本仓没有人类贡献者读它，照搬只是形似开源仓的仪式。真正要被外部工具撞上的文件名是 `CODING_STANDARDS.md`（step 3 亦提名 `CONTRIBUTING.md`，但其体裁是流程而非标准，选前者）。

### D4 — 根级 `CODING_STANDARDS.md` 是**投影**，不是源（双读者关系）

文档存在**两类读者**，路径必须分开：

- **外部通用工具**（主要目标）——靠 step 3 literal-read 撞上仓库根的标准名文件，顺投影跳进真相源。
- **本仓自己的 agent**——走既有的 `AGENTS.md → coding-standards` skill，**一字不改**。

`CODING_STANDARDS.md` 的 S0 声明「本文是投影、真相源在 skill」是这层关系的唯一护栏。**本仓老教训：新能力不配正确的发现关系 = 埋雷**——不写明「投影非源」，本仓 agent 会把根级文件误当新的标准真相源，制造漂移。故根级文档**不加**进 `AGENTS.md` 的任务路由表（零新入口 = 零新漂移面），发现入口只靠「根位置 + 标准文件名」对外部工具自然成立。

### D5 — 两条已知豁免的来由（reviewer 误报源）

根级文档列出两条「本仓已决、别当 smell 报」的架构豁免，其来由固化于此：

- **[ADR-0052](./0052-money-value-object-deferred-usdc-vo-plus-branded-quantities.md)（Money VO 本期 defer）** —— 域层直接用 BigNumber 运算是**该 ADR 明确认定的 intended substrate**（评估过 Money VO、决定本期不做），不是 Primitive Obsession 泄漏；reviewer 若按 Fowler baseline 会误报「该封装 Money 值对象」。
- **[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)（纯 headless 内核、JSX 回壳）** —— 两个可部署壳各自渲染 JSX 是**该 ADR 定案的有意架构**（context 只出纯 headless 单 `.` 门、JSX 全在 `apps/*` 壳内自渲染），不是 Duplicated Code；reviewer 若按 DRY baseline 会误报「两壳重复渲染逻辑该抽取」。

### D6 — 确立 ADR 引证写法规范

**代码 / 文档里的 ADR 引证须「编号 + 理由并存」，引证不得替代理由。** 实测 1024 条引证行里 1007 条（98%）已自然合规——这条是把既成事实固化，不是新增负担。它的反面正是下文 N2 的撒谎通道：只甩一个 `ADR-00XX` 编号、不给理由的引证，reviewer 无从核实其真伪。**本 ADR 自身遵守此规范**——上文每一处 ADR 引证都并附了「为何引它」的理由。

## 反直觉推翻（据实记，含过程事实）

立项直觉几乎全错。据实记下，因为这些结论最易被后来 agent 遗忘或重议：

### F1 — 本仓可读性**远好于**立项判断（4 假设推翻 3）

基线实测（票 01）四条立项假设中推翻三条：标准源两轮子 agent 全命中、Spec 轴没断、Fowler override 实际生效、`AGENTS.md` router 跳转可行。真正的痛点不是「读不到」，而是下面 N1 / N2 两条更隐蔽的问题 + 一个 400 词帽（本 ADR 范围外）。**「立项直觉几乎全错」本身是要记的过程事实**——它是「先实测再定方案」这条本仓规矩的又一个实例。

### F2 — 🔴 约束力与被引证频率**反相关**

票 01 实测：**[ADR-0065](./0065-prediction-polymarket-context-integration.md)（Polymarket context 集成）被引 107 次却几乎全部集中在单一 prediction 特性内**（`contexts/prediction` + `apps/web` prediction 页），是一条**约束面很窄**的特性决策；而 **[ADR-0007](./0007-bounded-context-per-package-vertical-slice.md)（三桶目录 + 三层 React-free + 三铁律）**——本仓约束力最强的架构决策之一——代码里仅被引 1 次。原因不是它不重要，而是**它已被 lint 强制**（三铁律有 lint error + CI 空集探针兜底），没人需要引它。

**可迁移教训：任何从代码引证频率派生的 ADR 索引，都会系统性漏掉最有约束力的那批。** 故根级文档的 B2 清单**不做自动派生索引**，改由「仓里已有明文标记的约定」人工收编。（2026-07-23 重测仍成立：0065 现已被引 ~124 次、区域分布依旧压在 prediction 一处；0007 在 `.ts/.tsx` 里仅 4 处。频率涨了，反相关不变。）

### F3 — N1：发现成功依赖 reviewer **恰好是 Claude Code**

仓库里**没有任何 skill step 3 提名的文件名**（`grep -Ei 'CODING_STANDARDS|CONTRIBUTING|STYLE'` 当时零命中）。票 01 的 reviewer 是靠**认识 `AGENTS.md` / `.claude/skills/` 惯例**才找到标准的——「a literal reading of step 3 would have surfaced nothing」。换一个非-Claude-Code 品种的 reviewer，literal-read step 3 会一无所获。**这是根级 `CODING_STANDARDS.md`（= step 3 明文提名物 + 根位置）要解决的核心问题**：文件名撞上即命中，不再依赖 reviewer 品种。

### F4 — N2：diff 可以对 reviewer 撒谎，而 reviewer 不核

票 01 的 Standards 轴在 400 词预算 + 「读 ADR 太贵」的双重压力下，**跳过全部 8 份 ADR**，改信代码文件头里**自称**的 ADR 引证，并据此压制了一条 smell。⇒「在文件头写一句『ADR-00XX 批准了这么做』」即可让 reviewer 放行。本 ADR justify 的 supersede 探针只堵这条撒谎通道的**一个可机械化侧面**（引证 token 不得指向已 supersede 的 ADR），**不治**「新 ADR 该进清单却没进」（人工判断）与「凭空捏造一个不存在关系的引证」（需语义核验，探针管不了）。

## 删 `docs/code-review-guide.md`（据实记）

**删它的正当性 = 「它就是腐了」——引证不存在的 `trade-core` / `packages/trade-core` 包**（本仓无此包）。它是一份给人类的「怎么请求 AI review」操作指南，非代码规范；`grep -rn code-review-guide`（全类型）零引用，删它不留悬挂链接。

**据实修正一个立项时的假设**：票 01 实测两轮子 agent **都正确拒绝了它**（体裁一眼可辨），它**不是「被捡起的诱饵」实例**。ADR 不编造「腐文档被 reviewer 捡起并据此给错建议」的故事——真实理由就是「它腐了 + 名字最像标准文档会误导后来的子 agent」，这已足够。

## 落点 / 交付物

本 ADR justify 三件事（实现拆在 `.scratch/code-review-legibility/issues/impl-0{1,2,3}-*.md`）：

1. **根级 `CODING_STANDARDS.md`**（impl-02）——薄投影（S1 路由表）+ 小 payload（S2「机器管不着、要靠 review」清单 + S3 两条豁免 + S4 两句立场），≤70 行硬顶，S0 声明「投影非源、指回本 ADR」。
2. **删 `docs/code-review-guide.md`**（impl-01，本 ADR 同批）。
3. **supersede 探针**（impl-03）——校验代码 ADR 引证未指向已 supersede 者，堵 N2 的可机械化侧面，带 fixture 红绿环（前置：清 22 处存量再接 CI）。

## 已知代价 / 边界

- **只承诺 N1 + 部分取舍引导 + N2 的可机械化侧面。** 不治 400 词帽——「读到了写不下」（票 01 实测两轴共丢约 10 条真发现）只能靠缩小 review 范围解决，不归本方案管。
- **无第二消费者。** 扫遍 50 个 user skill 只有 `/code-review` 提这类文件名，`CODING_STANDARDS.md` 不服务 `/simplify` / `/security-review` / `web-design-guidelines`。
- **供 supersede 探针守不住的缺口须据实写进探针注释与文档**：它守「已存在的引证过期」，守不住「新 ADR 该进清单却没进」——那步是人工判断，别假装没有。
