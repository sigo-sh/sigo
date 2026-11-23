---
status: accepted
date: 2026-06-16
supersedes: []
amends:
  - 0012-i18n-lingui-and-per-context-catalog-ownership
superseded_by: []
amended_by: []
codified_in: []
---

# i18n 收口：全面 Lingui、source-text-as-id、彻底拔除 react-intl

## Status

accepted（2026-06-16，`/grill-with-docs` 会话产出）。**部分 supersede [ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md)**：翻转其决策 4（explicit-ID → source-text-as-id）；废其「迁移期 react-intl 并存」过渡态与远程热更通道。ADR-0012 的库选型（Lingui）、决策 2（per-context 自持 catalog）、决策 3（uikit 保持 agnostic + 桥接保留）、决策 7（保留 URL locale 前缀）继续有效。

## 背景

ADR-0012 立的是「方向 = Lingui，但 react-intl 仍为主力、分阶段迁移」的过渡态。实测现状（2026-06-16 grill 摸底）发现 react-intl 的**活体面极小**，与 catalog 体量严重背离：

- **运行时只剩 3 个活体消费组件**：`ThemeSwitch`（`header.toggleTheme`）、`DeeplinkDialog`（`deeplink.*`）、`UIKitLocaleProvider`（经 `useTranslation` 注入 `public.cancel/confirm` 等 ~5 串）。加 hook 本体 `useTranslation.tsx`（`useIntl` + `{{}}` 正则）与 `AppRoot` 的 `IntlProvider`。**合计 ~8 key**。
- **无动态 `t(变量)` / 错误码式查表**（grep 零命中）→ 4216 key 不存在隐式消费，可静态分析。
- **`window.__messages` 是死写**（仅 `AppRoot` 赋值、`env.ts` 声明类型，全仓零读取）。
- **`MESSAGES_SERVER` 远程热更通道休眠**：`VITE_MESSAGES_SERVER` 既不在 `.env.example` 也不在 `.env.local`，`LangSwitch` 的 ky 拉取永不触发。
- **4216-key JSON** 是旧 app 的 vendor 翻译堆，对应的组件大多尚未 port 进本 rewrite，于本仓近乎全 dead weight。

即「清理 react-intl」与「9 语言 × 4216 key 内容大迁移」是**两件解耦的事**——features 层硬编码文案从未走 react-intl。拔 react-intl 运行时是小手术。

大佬明确指令：**不背任何历史设计负担，按最佳实践全面切 Lingui。**

## 决策

### 1. ID 策略：source-text-as-id（翻转 ADR-0012 决策 4）

全面采用 Lingui 招牌 DX——`<Trans>Size</Trans>` / `` t`Size` ``，**停止手工命名 key、停止传 explicit `id`**。

ADR-0012 当初选 explicit-ID 有两条支柱，现皆失效：
- 支柱①「复用现存 4216 explicit-ID 旧 key」= 历史负担，按指令作废。
- 支柱②「9 语言 vendor 翻译要求 ID 稳定（改英文原文 ≠ 换 id）」——经确认**翻译走内部/AI 现产现用，无外部 TMS 按稳定 key 托管**，该约束不成立。

代价（接受）：source-text-as-id 下改英文原文 = 换 id → 其余 8 语言该条变 untranslated，靠 backfill/AI 重灌；同英文不同义需 Lingui `context` 参数消歧。已迁的 ~15 条 explicit-ID（`perps.marketHeader.*`、`error.title`、Header/Logout）一并改写为源文本式，保持单一风格。

### 2. react-intl 运行时彻底拔除

迁 3 个活体组件 → 删 `useTranslation.tsx`（连带 `{{}}` 正则 hack）→ `AppRoot` 去 `IntlProvider`（只留 `I18nProvider`）→ 卸 `react-intl` npm 依赖。删死写 `window.__messages` + `env.ts` 对应类型。

### 3. 废远程热更通道

删 `MESSAGES_SERVER` 接线（`env.ts` / `LangSwitch` ky 拉取）+ `localeStore` 的 `remoteMessages` / `loadRemoteMessages`。休眠态、从未配置，无回潮价值。

### 4. catalog 按 locale lazy-load + 语言清单由实有派生

弃 9 语言全量静态 import（ADR-0012 tracer 的权宜），改动态 import 当前 locale 的 PO。语言切换器列表由实有 catalog 派生，废 18 声明/9 实有的 UX 谎言（兑现 ADR-0012 决策 6）。

### 5. 4216 旧 JSON → legacy-tm 种子源（运行时删）

不整删（烧掉 9 语言翻译资产）、不当运行时 catalog。**移出运行时**（任何代码不再 import），保留为标注 `legacy-tm/` 的种子源；复用既有 `scripts/i18n-backfill.mjs` 按**英文值匹配**回填——每次 `lingui extract` 出现新 `<Trans>English</Trans>`，英文命中旧 JSON 的 en 值即自动灌 9 语言译文，不命中交 AI。命中率不值钱再删，可逆。

> source-text-as-id 使「旧译能否复用」只取决于英文串是否复现（`Confirm`/`Buy`/`Size` 必复现），与组件是否被 port 无关——故 port/不 port 不影响本决策。

### 6. catalog 范围：per-context 自持 + 共享原语下沉

维持 ADR-0012 决策 2（per-context 自持，文案随包走、合 DDD 边界）。source-text-as-id 下跨 context 同名英文（`Size`）会被 extract 进多个 PO、`i18n.load` 浅合并后加载覆盖——以「共享原语下沉」收口：`Confirm/Cancel/Buy/Sell` 等通用原语走 uikit 注入层（既有 `UIKitLocaleProvider` 模式，喂入源由 react-intl `t` 改 Lingui `t`），各 context catalog 只持有自身独有串。残余重复均同英文 → 同译文，覆盖无害。

### 7. 护栏保留并收紧

`react/jsx-no-literals`（features ui 层硬编码拦截）、CI `i18n:check`（catalog drift）保留。`no-restricted-imports` 禁 react-intl 在依赖卸载后转为「永久禁止复活」。

## 为什么（real trade-off）

- **explicit-ID vs source-text-as-id**：explicit-ID 唯一不可替代的价值是「英文原文与 id 解耦 → 外部 TMS 稳定锚点」。本项目翻译走 AI 现产现用、无 TMS，该价值归零，剩下的全是「手工命名 key」的纯成本。source-text-as-id 拿掉命名仪式 = 地道 Lingui。
- **为何敢拔 react-intl 而非继续并存**：ADR-0012 标过渡态是基于「迁移是 9×4216 大工程」的判断；实测活体面仅 ~8 key，过渡态的成本前提不成立，并存反而是双 provider/双 catalog 的长期负担。
- **4216 JSON：留 TM 而非整删**：翻译是数据不是设计负担，保留成本≈一个脚本 + 一组 legacy 文件，收益是通用串免重译 + 术语一致；纯可逆，不进运行时即不污染。

## Consequences

- 技术选型决策，不进 `CONTEXT.md`（glossary 只放领域语言）。
- ADR-0012 的 Spike FINDINGS / 工具链落点（`@rolldown/plugin-babel` + Lingui v5.9.5 + vite-plugin + CI）继续有效，本 ADR 不重述。
- 落地后 react-intl 在本仓零引用；`i18n` 模块收敛为：单 `i18n` 实例 + `activateLinguiLocale` + lazy catalog loader，无 `remoteMessages`/`__messages`/`IntlProvider`。
