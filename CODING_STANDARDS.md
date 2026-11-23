# CODING_STANDARDS.md

> **本文是投影，不是标准真相源。** 真相源在 `.claude/skills/coding-standards/references/*`（按需层全文规范）。
> **本仓自己的 agent 别拿本文当源**——走既有路径 `AGENTS.md → coding-standards` skill，一字不改。
> 本文为吃「标准文档」约定的外部通用工具（如 `/code-review`）而设；设计理由见 [ADR-0080](./docs/adr/0080-repo-legibility-for-generic-code-review.md)。

## 标准住在哪（路由：只给指针，规则在指向处）

| 源 | 管什么 |
|---|---|
| [`.claude/skills/coding-standards/references/*`](./.claude/skills/coding-standards/references/) | 全文硬规范：`typescript` · `react`（useEffect 决策树 / API 必经 hook）· `financial-arithmetic`（金融值全程 BigNumber）· `error-handling` · `security` · `testing` · `uikit-composition` |
| [`AGENTS.md`](./AGENTS.md) | monorepo 宪法 + 任务路由器：三桶目录、三铁律、金融 / HL 硬规则、去哪查 |
| [`apps/web/AGENTS.md`](./apps/web/AGENTS.md) · [`apps/mobile/AGENTS.md`](./apps/mobile/AGENTS.md) | 各壳专属操作手册：壳目录语义、UI 组件库规则按壳分 |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | 架构现状：落点判据 / 三条铁律 / 依赖方向 / 禁止的设计 |
| [`CONTEXT-MAP.md`](./CONTEXT-MAP.md) | context 索引与关系（语言层，指向各 `contexts/<ctx>/CONTEXT.md`） |
| [`docs/adr/`](./docs/adr/) | 决策记录（为何这么设计）；引证写法见下 S2 末条 |
| [`docs/architecture/entity-of-ddd.md`](./docs/architecture/entity-of-ddd.md) | 读模型 entity 归一化投影模板（把派生从 UI / utils 收编） |

## 机器管不着、要靠 review 的（判定视角：什么样的 diff 算违规）

以下 lint / prettier / typecheck 都拦不住，须人工 review。这里用**判定视角**（「什么样的 diff 算违规」），
与 `AGENTS.md` 的**作者视角**（「该怎么写」）二分，不是同句两拷贝：

- **派生别裸算** —— 组件 / hook 里对 DTO 算业务派生（`spread` / 已成交量 / 深度占比 / `side === "buy"`）= 违规，该收进读模型 entity；**例外**：纯格式化留 UI，但 quote 金额的**舍位方向**不是格式化细节——手搓 `toFixed(N)` / `toFormat(N)` / 裸 `BigNumber.ROUND_*` = 违规（`quote-format-gate` 已是 error，存量冻 baseline），该走 `@sigla/shared-kernel` 按意图具名的四门；无量纲值（百分比 / 杠杆 / 权重）走 `formatPercent(value, decimals)`。〔源 ADR-0132 决策 5〕〔源 `AGENTS.md`「派生别在组件/hook 里裸算」〕
- **`EXPO_PUBLIC_*` 必须字面量成员访问** —— `process.env.EXPO_PUBLIC_X` 直写；别名解构（`const e = process.env; e.EXPO_PUBLIC_X`）= 违规，release / EAS 包不内联 → 运行时 undefined；**例外**：无（dev server 侥幸能跑不算通过）。〔源 `apps/mobile/AGENTS.md`〕
- **色闸刻意漏抓三项** —— 命名色（`crimson`）、经 `T.*` 对象间接的 hex、轴一结构欠还原（漏画头像 / 标签）机器判不了，须肉眼看；**例外**：TradingView 等外部系统必需的具体 hex。〔源 `uikit-composition.md` 色闸「刻意漏抓」段〕
- **ADR 引证须「编号 + 理由并存」** —— 只甩一个 `ADR-00XX` 编号、不给理由的引证 = 违规（reviewer 无从核实真伪、易被文件头假引证骗过）；**例外**：无。〔实测 98% 已自然合规，见 ADR-0080〕

## 已知豁免（别当 smell 误报）

- **[ADR-0132](./docs/adr/0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md)** —— 域层直接用 BigNumber 运算是 intended substrate（真 Money VO + branded Price/Size 量类型仍 defer，0132 只采纳格式化那一半），**不是** Primitive Obsession 泄漏，别报「该封装 Money 值对象」。
- **[ADR-0049](./docs/adr/0049-pure-headless-kernel-jsx-in-shells.md)** —— 两个可部署壳各自渲染 JSX 是有意架构（context 只出纯 headless 门），**不是** Duplicated Code，别报「两壳重复渲染逻辑该抽取」。

## 立场与边界

- **review 非穷举**：上面「靠 review」清单是易漏易误判的兜底项，不是必须逐条走完的 checklist——改了什么就查什么。
- **信息量不归本文管**：本文只解决「找不到标准 / 误报豁免」；「读到了写不下」的报告预算帽不归本文治，只能靠缩小 review 范围。
