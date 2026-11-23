---
status: accepted
date: 2026-06-09
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0020-i18n-source-text-id-and-react-intl-removal
  - 0094-locale-single-declarative-registry
  - 0095-web-copy-catalog-consolidated-into-shell
  - 0332-i18n-single-source-catalog-generated-per-shell
codified_in: []
---

# i18n 方案重审：Lingui + context 自持 catalog + 共享原语下沉（否决 react-intl 死重）

## Status

accepted（2026-06-09，`/grill-with-docs` 会话产出；同日 tracer spike 验证工具链可行）。**部分 superseded by [ADR-0020](./0020-i18n-source-text-id-and-react-intl-removal.md)**（2026-06-16）：决策 4（explicit-ID）翻转为 source-text-as-id；「迁移期 react-intl 并存」过渡态与远程热更通道（决策 5 的远程覆盖、`MESSAGES_SERVER`）废弃。库选型 Lingui、决策 3（uikit agnostic）、决策 7（URL 前缀）仍有效。

**又部分 superseded by [ADR-0094](./0094-locale-single-declarative-registry.md)**（2026-08-12）：决策 6（语言清单由实有 catalog 派生）翻转为**声明式 registry** `@sigla/i18n-locales`。
**又部分 superseded by [ADR-0095](./0095-web-copy-catalog-consolidated-into-shell.md)**（2026-08-12）：决策 2（per-context 自持 catalog）对 **web UI 文案**失效——文案统一落 `apps/web/src/locales/lingui` 单 catalog，`packages/*` 不再自持 `.po`（判据「谁渲染这段文案，文案就归谁的壳」是决策 2「文案跟依赖箭头走」的结论，不是例外，见下方 ADR-0092 落点澄清）。决策 2 对**领域术语**（真住在 context 里的串）原样成立。

> **决策 2 的落点澄清（[ADR-0092](./0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors.md)，2026-08-09；不构成 supersede）**：决策 2 原文写的是 `features/<ctx>/src/ui/locales/` 持文案，而 `ui/` 桶已被 [ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md) 抽掉（JSX 全在 `apps/*` 壳、context 包只剩 headless）。⇒ 对**壳的 UI 文案**，决策 2 的判据「文案跟依赖箭头走」得出的结论**就是「落壳」**——这是它的结论，不是例外。决策 2 对**领域术语**（真住在 context 里的串）原样成立。附带事实：`lingui.config.ts` 与 `scripts/i18n-catalog-coverage.mjs` 至今仍扫早已不存在的 `features/` 桶 ⇒ `contexts/` 从没被扫过，往 `contexts/*` 塞串今天物理上走不通（生产裸 hash id、dev 全绿），见 [#53](https://github.com/berthlab/berth/issues/53)。

方向已定 = Lingui。**tracer-bullet 已在本栈跑通**（见下「Spike FINDINGS」），但 9 语言 × ~4200 key 的 vendor 翻译**整体迁移尚未完成**——现状仍以 react-intl 为主，仅 `Error.tsx` 一个组件迁到 Lingui 作样例锚点。剩余按「Consequences」分阶段推进。

## 背景

排查「项目的多语言方案是怎样的」时发现现状是**两个割裂的世界**：

**`apps/web`（壳层）——成熟但被架空的 react-intl：**

- 库 `react-intl@7`，但**核心价值 ICU MessageFormat 全程未用**：`src/locales/*.json` 里 **0 处 plural、0 处 select**；占位符全是 `{{x}}`（Mustache 双花括号），而 ICU `formatMessage` 只认单花括号 `{x}`。
- 真正干活的是 `useTranslation.tsx` 里手写的 `.replace(/\{\{(.*?)\}\}/gi, ...)` 正则——react-intl 被降级为 `messages[id]` 查表器 + 一个 Context provider，却背着 40KB+ ICU 运行时。
- `IntlProvider` 配 `onError={() => {}}`，把「缺 key / 格式错误」**全部静默吞掉**，无任何缺 key 检测能力。
- 18 种语言声明（`languages.ts`），实有 9 个 JSON（`en/zh-CN/zh-TW/ja/ru/de/es/fr/it`），其余 7 种运行时回退 `en-US`。
- catalog = 每语言**单一大文件**（en-US ~4200 key），点分命名（`error.title`），手维护，无 `@formatjs/cli` 抽取/编译。
- locale 进 URL path 前缀（`/zh-CN/trade`，`useLocalizedPath` + `LangSwitch`）；检测链 App bridge → `?lang=` → localStorage(Zustand) → `en-US`；`MESSAGES_SERVER` env 支持远程语言包覆盖。
- `UIKitLocaleProvider` 把 react-intl 翻译 + date-fns locale **手动注入** `@sigla/uikit`（uikit 自己不带文案）。

**`features/*`（bounded context 层，CLAUDE.md 宣称的「唯一前进方向」）——零 i18n：**

- 整个 `features/` + `packages/` **没有一处** `useTranslation/react-intl` 引用。
- 移植进来的 perps 富交易 UI 全是**硬编码且中英混杂**：`label="触发价（标记价）"`、`"暂未接入"`、`"方向"/"买入 / 做多"` 与 `"Size"`、`"Mark"`、`"24h Change"` 并存。每移植一个 panel 就增殖一批文案欠债。

核心矛盾：壳层有完整 i18n、业务层完全脱节；而架构铁律（`domain/application/infrastructure` 禁 React、只 `ui/` 准进 React）本就允许 i18n 落在 `features/*/ui`，只是从未落。

## 决策

### 1. 库选型：绿地选 Lingui，否决 react-intl

抛开历史负担，按最佳实践选 **Lingui（`@lingui/react`）**，i18next 为亚军。针对本项目：

- **服务 DDD bounded-context**：文案在 `ui/` 内联书写（`<Trans>Mark price</Trans>` / `` t`Size` ``），`lingui extract` 每个 `features/*` 包抽自己的 catalog，lazy-load + merge。
- **杀掉两个真实痛点**：① 不再手编 `error.title` 式 key 名（ID 从源码自动抽）；② key 与用法漂移由抽取工具机器对账（取代被吞掉的 `onError`）。
- **ICU 内置**：俄语/乌克兰语 Slavic 复数将来要用随时有（现存 0 处），不必再引第二套。
- **运行时 ~5KB** vs react-intl 40KB+。
- **工具链兼容**：Babel 宏挂在 `@vitejs/plugin-react` 的 Babel pass 上，与 `babel-plugin-react-compiler` 共存（皆编译期），TanStack Start SSR 支持。

**绿地不选 react-intl**：最重的运行时换最少的杠杆（ICU 全程没用），还得手命名 key——本项目正是这个反例。

### 2. catalog 归属：context 自持 + 共享原语下沉

文案归属跟着既有依赖箭头走，一一对应，不发明新规矩：

```
shared-kernel / uikit  ←  features/*  ←  apps/web
   共享原语文案            各 context 业务文案     壳层文案 + merge/lazy-load
```

1. **`@sigla/uikit` 自带原语 catalog**——cancel/confirm/buy/sell/日期选择器文案（即今天 `UIKitLocaleProvider` 注入的那批）。uikit 自包含。
2. **每个 `features/<ctx>` 在 `ui/` 层持有业务文案**（如 `features/perps/src/ui/locales/`），各包独立 `lingui extract`，文案随代码走、随包发布。perps 硬编码就地转 `<Trans>`。
3. **`apps/web` 只留壳层文案 + 负责 merge/lazy-load**，按路由/context 动态加载各包编译产物。

### 3. `@sigla/uikit` 保持 i18n-agnostic（2026-06-09 修订）

**原决策「uikit 自带原语 catalog + 删桥接」已废，改为：uikit 不自持 catalog。**

uikit 是 shadcn/Radix 通用原语层，其 label 由消费方注入（`buyLabel`/`cancelLabel` 带英文默认值）——这正是 primitives kit 的标准解耦做法。给通用原语层硬塞 `@lingui/react` 依赖 + 绑死本 app 的 catalog 是反模式（收益≈删 30 行桥接，代价是 kit 不再 app-agnostic + 多依赖，且 date-fns `Locale` 是运行时库配置、非翻译，桥接删不净）。

故：**`UIKitLocaleProvider` 桥接保留**，只把喂入的源从 react-intl `t` 改成 Lingui `t`（仍注入那几个 label + date-fns locale）。uikit 纯净度优先于「删一个小 hack」。

### 4. key 策略：explicit-ID + context 前缀命名空间

Lingui 默认 source-text-as-id，本项目**不用默认**，改显式 ID：

- **vendor 翻译流程要求 ID 稳定**：source-text-id 下改一句英文原文 = 换 ID = 打散其余 8 种语言条目，每次文案微调触发重译。explicit-ID 把 ID 与文案解耦，英文随改、翻译不动。
- **命名空间对齐归属**：`perps.order.size` / `funds.deposit.confirm`，前缀即 context，与决策 2 的 catalog 归属一一咬合，杜绝跨 context 同名英文（`"Size"`）碰撞。
- **顺带降迁移成本**：现存 4200 key 本就是 explicit-ID（`error.title`），explicit-ID 的 Lingui 能原样复用一大批旧 key，不必全部重起。

代价：仍要起 key 名——但 key 是 context 局部 + 带前缀，比今天 4200 个全局扁平 key 轻得多。

### 5. 抽取流程：中央单 config 多 catalog + CI 卡缺译（2026-06-09 修订）

**原决策「各包独立 lingui extract」受 `@lingui/vite-plugin` 约束修正**（见 Spike FINDINGS #5）：插件只读 app 一份 `lingui.config`，app import 各包 `.po` 前必须在该 config 登记其 catalog path，否则插件校验「不属于任何 catalog」报错。故：

- **app 的 `lingui.config` 单一 config 列多 catalog**：app 壳层 + 每个 context 一条（`path`/`include` 指向各包），`.po` 物理仍落各包内（归属不变），但 extract/校验从 app 侧统一跑。各包**不再各自带 config**（避免双 config 写同一 PO 漂移）。
- **CI 加 `lingui extract --check`**（app 侧一条，覆盖全 catalog）：源码改文案但 catalog 未同步即红——补上今天完全缺失的缺 key 检测（现状缺 key 静默回退英文，无人察觉）。
- **各包 catalog 不预编译 `.js`**：app 侧 `@lingui/vite-plugin` 运行时编译各包 `.po`（包作 source 被 app 构建链 transform），无需 commit compile 产物。
- 远程 `MESSAGES_SERVER` 覆盖机制可留作运营热更通道，但不进 CI 校验闭环。

### 6. 语言覆盖：声明 = 实有，由 catalog 动态派生

- 现状 18 声明 / 9 实有，7 种语言切过去静默回退英文却仍列在切换器里——UX 谎言。
- 收敛：要么补齐 7 种翻译，要么从 `languages.ts` 摘掉无 catalog 的语言。最佳实践 = **languages 列表由 catalog 实有动态派生**，杜绝声明漂移。
- 回退链保留 `→ en-US` 不变。

### 7. 暂不动 URL locale 前缀路由

`/zh-CN/trade` 形态与库选型正交，SEO/deeplink 已依赖，保留。

## 为什么（real trade-off）

- **Lingui vs i18next**：i18next 把 `namespace = context` 映射同样干净、生态最大、lazy-load 原生，但**仍需手维护 key 名**。Lingui 用编译期宏把「文案即源码、ID 自动管理」做到位，更契合本项目「最小仪式、文案属 ui 层」的取向。若团队排斥构建期宏，i18next 是合理回退。
- **Lingui 的真实坑（source-text-as-id）**：默认拿英文原文当 ID，改原文即变 ID，会打散其余语言条目。9 语言 vendor 翻译流程下需配 explicit-ID 或依赖 Lingui catalog migration + translation memory——属可控但**必须在抽取流程里定**（留作 follow-up 节点）。
- **context 自持 vs 集中**：纯集中（文案全留 `apps/web/locales`）破坏 context 自包含、每改一句文案都要动 `apps/web`、与 `@sigla/*` 包可独立发布冲突。天真全自持又会让 cancel/confirm/买/卖在每个 context 重复——故「业务自持 + 共享原语下沉」。
- **为何 Status=proposed 而非 accepted**：现状 react-intl 可用、9×4200 vendor 翻译迁移是大工程且对用户零即时价值，撞「最小变更铁律」。先记录方向，迁移另案分阶段。

考虑过的备选：

1. **本决策（采纳为目标态）**：Lingui + context 自持 + 删桥接 + 保留 URL 前缀。
2. **保留 react-intl 不动运行时，只治理 catalog 归属**：迁移成本最低，但 ICU 死重与 source-text 痛点不解，且仍手命名 key。作为「若不迁库」的保守回退。
3. **换 ~30 行自写查表器**：删 react-intl 依赖、复用现有 `{{}}` 正则。去死重但失去抽取/类型/ICU 生态，自造轮子，弃。
4. **正经用起 react-intl（{{}} 改 ICU {x}、开 plural）**：充分利用已付费运行时，但要改 9×4200 条 vendor 文案、收益在交易场景偏低，弃。

## Spike FINDINGS（2026-06-09 tracer）

tracer 切片：装 Lingui → 配置 → 迁 `Error.tsx`（3 个 explicit-ID `<Trans>`）→ extract/compile → `I18nProvider` 与 `IntlProvider` 并存。结论：**dev transform + 生产 build（含 9 页 prerender SSR）双双绿**。过程踩到两个真实坑：

1. **Lingui v6 要求 Node 22+**，本仓 `engines: node>=18`、机器 Node 20.19（v6 CLI 用了 `node:fs.globSync`，Node 20 无此 export，`lingui extract` 直接 SyntaxError）。→ **锁 Lingui v5.9.5**（支持 Node 20，宏路径 `@lingui/react/macro` 与 v6 一致）。升 Node 22 是另一笔账，不为 i18n 单独推。

2. **🔴 预存生产 bug：React Compiler 此前一直没在跑。** `@vitejs/plugin-react` 升到 **v6（oxc/Rolldown 版）后不再消费 `babel` 选项**，vite.config 里 `viteReact({ babel: { plugins: [react-compiler] } })` 被静默忽略——transform 产物里 0 个 `_c(`。CLAUDE.md「React Compiler 已开」与实际不符。Lingui 宏（babel 插件）同样走不了这条死路。
   → 修法（v6 官方 React Compiler 路子）：独立挂一趟 **`@rolldown/plugin-babel`**，`presets: [reactCompilerPreset({target:"19"})]` + `plugins: ["@lingui/babel-plugin-lingui-macro"]`，enforce:pre 在 oxc 剥 JSX/TS 前先跑。**一并修复 React Compiler**（修后 `_c(` / `compiler-runtime` 回归）+ 接通 Lingui 宏。

3. **SSR 复杂度低于预期**：`AppRoot` 是 client-only（`__root` lazy 加载），无「每请求一个 i18n 实例」问题，单 client 端 `i18n` 实例即可；prerender build 正常。

4. **explicit-ID 复用旧 key 成立**：`Error.tsx` 沿用旧 `error.title/home/reload` 三个 key，PO 用现成 9 语言翻译填充，extract 标 `js-lingui-explicit-id`。验证了决策 4 的「复用旧 key」假设。

工具链落点：`@rolldown/plugin-babel` + `@babel/core` + `@types/babel__core`（devDep）；`lingui.config.ts`；`src/types/lingui-po.d.ts`（`.po` 模块声明）；`package.json` 加 `i18n:extract/check/compile`；catalog 落 `src/locales/lingui/{locale}/messages.po`。

### per-package 验证（2026-06-09 第二颗 tracer，决策 2 linchpin）

切片：`features/perps` 的 `MarketHeaderView` 6 个硬编码英文 label → `useLingui().t` explicit-ID（`perps.marketHeader.*`）。**生产 build（prerender 渲染 perps 行情条）+ 浏览器 QA（en/zh 真实 trade 页 8/8）双绿**。证实「context 自持 catalog」端到端可行，并定下几条落地事实：

5. **宏能伸进 workspace 包源码**：`@sigla/*` 经 pnpm 软链进 `node_modules`，但包入口导出**裸 src TSX**、vite 默认 `preserveSymlinks:false` 解析到**真实路径** `packages|features/*/src`（不在 `node_modules` 下）→ `@rolldown/plugin-babel` 默认 `exclude:/node_modules/` 不跳过 → 宏正常 transform 包源码。无需额外 include 配置。
6. **`@lingui/vite-plugin` 单 config 约束 → 中央多 catalog**（见决策 5 修订）：插件只读 app 一份 `lingui.config`，import 各包 `.po` 前其 catalog path 必须在该 config 登记，否则报「不属于任何 catalog」。故各包 catalog path 集中登记在 app config，`.po` 物理仍落各包。各包**不带自己的 `lingui.config`**（删之避免双 config 漂移）。
7. **跨包不破边界**：perps catalog 经 **subpath 导出** `@sigla/perps/i18n`（`exports` 加 `"./i18n"`）暴露 `perpsMessages`，app `i18n.load(perpsMessages)` 浅合并进单一 i18n 实例——不深 import `@sigla/perps/src/*`，守住 context 铁律。perps 仅加 `@lingui/react`+`@lingui/core` runtime dep（宏 transform/extract 由 app 侧工具链统一做，perps 不需 cli/macro devDep）。
8. **决策 3 推翻**：实操确认 uikit 该保持 agnostic（见决策 3 修订），未对 uikit 动 Lingui。

## Consequences

- 这是**技术选型决策**，非领域术语——不进 `CONTEXT.md`（glossary 只放领域语言）。
- 迁移切换成本极高（9 语言 × ~4200 key + provider + 各 context 接线 + 抽取流程 + 桥接删除），故立 ADR 留痕、标 proposed。
- 整棵设计树已 grill 完，决策 1–7 覆盖：库选型、catalog 归属、桥接删除、key 策略、抽取流程+缺 key 检测、语言覆盖收敛、URL 路由保留。无悬空 follow-up。
- 迁移期间防回潮（**已落地 2026-06-09**）：`react/jsx-no-literals` 拦 `features/*/src/ui/**.tsx` 新增硬编码 JSX 文案（豁免 `<Trans>`/`<Plural>`/`<Select>` + 符号白名单），纳入 `eslint-baseline.json`（92 处存量冻结、新增阻断）；`no-restricted-imports` 禁 `features/ui` 引 react-intl；CI `.github/workflows/i18n.yml` 跑 `i18n:check` 卡 catalog drift。
  - ⚠️ 工具坑：`eslint-plugin-react@7.37` 的 `jsx-no-literals` + `elementOverrides` 在 `.ts`（无 JSX）变量声明上 null-deref crash → 规则 scope 必须限 `.tsx`。
- 落地进度（分阶段）：✅ 工具链（commit `1e42856`/`19e0afb`）✅ per-package（perps `6cbc5f8`）✅ backfill 工具（`f7cd0f9`，4040/4216=95.8% 自动）✅ app-shell 样板（Header/Logout `88ee98b`）✅ 护栏（`3c005be`）。剩余：批量铺量（逐组件 extract+backfill）+ 176 手工 key（86 HTML/90 引号）+ uikit 桥接改喂 Lingui + languages 动态派生 + cherry-pick compiler 修复回 main。
