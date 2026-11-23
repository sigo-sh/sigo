---
status: accepted
date: 2026-07-10
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0062: 文件夹命名铁律 —— 全仓 src 目录树一律 kebab-case

- 状态：Accepted
- 日期：2026-07-10
- 决策者：founder / web 壳
- 关联 grill：本次 grill-with-docs 会话（"`apps/web/src/pages/trade/orderForm` 的 camelCase 文件夹合理吗？`order-form` 会不会更好？React 社区最佳实践是怎样的？"）
- 关联：
  - [ADR-0053](./0053-shell-directory-restructure.md)（两壳目录重排）—— 定「壳内目录分桶」的物理落点；本 ADR 补「这些桶/域子目录的**命名 casing**」这一维，是其正交补充。
  - [ADR-0049](./0049-headless-kernel-jsx-back-to-shell.md)（JSX 回壳）—— 交易页 JSX 渲染器落 `apps/web/src/pages/trade/<域>/`，本 ADR 规范这些域子目录名。
  - [ADR-0020](./0020-react-doctor-as-agent-guardrail.md)（react-doctor 作 agent 护栏）+ ADR-0061 §决策4 —— 「约定必须机器化强制、文档拦不住手滑」的先例，本 ADR §强制 同构复用（改用 eslint-plugin-check-file 内联闸）。

## 背景

问题源于一个具体不适：`apps/web/src/pages/trade/` 下的 feature 文件夹用 camelCase（`orderForm/` `openOrders/` `marketData/`），而同层还混着 PascalCase（`SymbolSelector/`）和全小写（`positions/` `chart/`）——**同一类东西三种写法**。

**勘察发现：仓库其实已经有两套活着的答案在打架，且新层早已收敛。**

| 层 | 文件夹 | 组件文件 | hook/函数文件 | 类/model 文件 |
|---|---|---|---|---|
| `packages/widgets`（产品组件） | **kebab** `order-book/` `buy-sell-toggle/` `components/` `hooks/` `model/` | PascalCase `OrderBook.tsx` | camelCase `useOrderBookLayout.ts` | PascalCase `OrderBook.ts` |
| `packages/uikit`（shadcn 底子） | **kebab** `chart/` `ui/` `hooks/` | kebab `dropdown-menu.tsx`（shadcn 生成原样） | kebab `use-draggable.ts` | — |
| `apps/web/src/pages/trade`（旧层） | **camelCase** `orderForm/` `openOrders/` `marketData/` ← 漂移 | PascalCase | camelCase | PascalCase |

两个 `packages/*` 在**文件夹**上完全一致：kebab-case。camelCase 文件夹在 `packages/*` 里一个都不存在——它是 `apps/web/src/pages` 独有的历史漂移。`apps/mobile/src` 则已 100% kebab。

**关于「React 社区最佳实践」**：文件夹 casing 没有唯一权威（React 官方文档不规定）。PascalCase（组件目录，Airbnb 系）、camelCase、kebab-case 三派并存。kebab 唯一站得住的**技术**论据是大小写 footgun（见下），其余是审美。因此本 ADR 不诉诸「社区共识」，而以**仓库自身既定事实**（`packages/*` 已投票 kebab）+ 两条工程理由作决策依据。

## 决策

**全仓 `src` 目录树一律 kebab-case，作为 canonical 命名，`apps/web` 的 camelCase/PascalCase 文件夹收编对齐。**

**关键区分：文件夹命名 与 文件命名 是两个独立决策，不用同一把尺子。**

### 1. 文件夹 = 容器 → 一律 kebab-case

`order-form/` `open-orders/` `market-data/` `symbol-selector/` `account-popover/` `components/` `hooks/`。

无论它装的是一个 feature 组、单个组件、还是分类桶——**同一条规则通吃**。单组件目录也不例外（`symbol-selector/` 里住 `SymbolSelector.tsx`）：`packages/widgets` 的 `order-book/`、`buy-sell-toggle/` 就是「组件目录却用 kebab」，本 ADR 不发明 widgets 自己都不遵守的例外。

两条硬理由（非审美）：

1. **消除大小写 footgun**：全小写文件夹在 macOS/Windows（大小写不敏感）与 Linux CI（敏感）之间零踩坑。camelCase/PascalCase 文件夹一旦有人改 casing，git 会进「本地绿、CI 红」的坏状态。
2. **消灭「这文件夹算不算组件」的分类纠结**：正是这个纠结当初把 `pages/trade` 撕成三档。kebab 一条规则通吃，永远不用判断。

### 2. 文件 = 按「它导出什么」命名（本 ADR 不机器强制，留 review）

- 组件 / 类 / entity / model → **PascalCase**：`OrderForm.tsx` `Position.ts` `OrderBookDepthProjection.ts`
- hook / 纯函数 / util → **camelCase**（跟导出符号走）：`useOrderDraft.ts` `formatSize.ts`
- 类型 / 入口 → 小写：`types.ts` `index.ts`
- **例外**：`packages/uikit/src/ui/*` 保持 kebab 文件（`dropdown-menu.tsx`）——它是 shadcn `npx shadcn add` 生成/vendored 的上游产物，跟上游对齐比跟内部对齐更省事，逆着改会给「每次加 shadcn 组件都要返工」制造持续债。

### 3. 强制：eslint-plugin-check-file 内联闸

`check-file/folder-naming-convention: KEBAB_CASE`（`error`），跑在现有 `eslint .` 里 → 编辑器内联报错 + 自动进 `eslint-baseline` 双向闸。手滑当场红，不用等 CI。

- scope：`apps/*/src/**` `packages/*/src/**` `contexts/*/src/**`
- carve-out：`$locale` 等 TanStack 文件路由参数目录（带 `$`）；`xx-XX` locale 码目录（BCP-47，合法非 kebab）；`__tests__`/`__mocks__`/`__snapshots__` 等 Jest/Vitest 双下划线约定目录（`**/__*__/**`）。
- 只管**文件夹**——文件层的 casing（决策 2）ESLint 难以内容感知地表达（组件 Pascal vs hook camel），故不入闸，留 review。

## 权衡 / 被否决的方案

- **保留 camelCase 现状 / 只改 `orderForm` 一个** —— 否决。单独改 = 制造更大不一致；保留现状 = 两层分裂长期存在（新人得记「packages 用 kebab、pages 用 camel」这种无道理规矩）。
- **kebab 管「组」、Pascal 保「单组件目录」（`SymbolSelector/`）** —— 否决。凭空发明一条 `packages/widgets` 都不遵守的规矩，又把「算 group 还是 component-dir」的分类纠结请回来。「文件夹装组件」的信号靠里面那个 PascalCase 文件已给足。
- **文件也一起标准化（把 uikit kebab 文件翻成 Pascal）** —— 否决。文件层唯一不一致就是 uikit-shadcn 那处，而那处是**故意**跟上游对齐；去翻它 = 持续返工债。
- **只落 ADR + review，不上机器闸** —— 否决。命名漂移这类不变量，文档拦不住手滑；内联 + baseline 的即时反馈远胜「另跑一个脚本」。

## 影响 / 迁移

- 本次迁移 = **只动文件夹**，共 6 个源码文件夹（全在 `apps/web/src`；`apps/mobile` 已全 kebab、`contexts/*` 源码零非-kebab）：
  - `pages/trade/`：`orderForm→order-form` `openOrders→open-orders` `marketData→market-data` `SymbolSelector→symbol-selector`
  - `account/components/`：`AccountPopover→account-popover` `Settings→settings`
- blast radius：~21 处相对 import 路径 + 1 处文档目录树（`pages/trade/AGENTS.md`）。纯机械、零金融/HL 语义风险，`tsc -b` 兜底验证。
- ⚠️ `Settings→settings` 是纯大小写翻转，必须两步 `git mv`（经中转名）绕过大小写不敏感文件系统的 git 迷糊。
- 文件一律不动；`contexts/*/dist/*` 是构建产物（从 src 重生），不迁、lint 天然忽略。

## 强制现状

- ✅ eslint-plugin-check-file 已装 + 规则已上（`error`），双向验证：现状零违规 / camelCase 探针文件夹被咬 / `$locale`+locale 码目录豁免正常。
- ✅ `tsc -b` typecheck baseline 全绿（import 全解析）。
