---
status: accepted
date: 2026-07-05
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree
codified_in: []
---

# ADR-0059: 字面量位置中文泄漏系统治理 —— 文案「描述符上推壳层」+ CJK 字面量 lint 闸

- 状态：Accepted
- 日期：2026-07-05
- 决策者：founder / web shell + perps/outcome context
- 关联 grill：本次 grill-with-docs 会话（"当前已选英文，但很多组件还是中文，请系统处理"）
- 关联：[ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md)（Lingui + per-context catalog 归属）、[ADR-0048](./0048-i18n-convention-based-catalog-autodiscovery-and-lazy-load.md)（约定式 catalog 自动发现）、[ADR-0046](./0046-mobile-order-signer-embedded-master-direct-sign-by-custody.md) §4（下单反馈文案下沉 application、两壳共享——本 ADR **部分 supersede 其"文案"共享，保留"分类/描述符"共享**）

## 背景

用户切到 `en-US`，界面仍大面积中文（Enable Trading 说明窗、交易 toast、WalletSection 状态、改单/平仓提示…）。

**根因不是"翻译漏了"，是这些中文压根没进 Lingui 提取管线。** 它们是**字符串字面量位置**的硬编码中文——对象字段（`title:`/`note:`/`hint:`）、三元/函数返回、toast `message:`、`aria-label=`、`throw new Error("…")`。而 `<Trans>` / `jsx-no-literals` 闸 / `lingui extract` **只看 JSX 子节点与 `t`/`msg` 宏**，对字面量完全隐形。所以 ADR-0048 之后"英文源 baseline 清零"是真清零，但清的是已入管线的部分——这批从没被算进去。`EnableTradingExplainer.tsx` 头部 `TODO(i18n)：文案暂硬编码中文，待 Lingui 切片统一处理` 与 `orderFeedbackMessage.ts` docstring「待 toast 面整体 i18n 时只需改本层」都是自认的欠债。

实测泄漏面（非注释/非测试/非 analytics 的用户可见字面量）：

- **`apps/web/src` 壳**：~124 处 / 36 文件。组件内可直接 `useLingui()` 的 `t`（仓内已有 20+ 处成熟先例）。
- **`contexts/*/application` React-free 层**（最高频、也是架构最硬）：`orderFeedbackMessage.messageFor`（所有交易成功 toast）、`orderRejectMessage.normalizeRejectMessage`、`resolveOutcomeOrderToast`。纯函数产文案，**不能用 React hook / Lingui React context**。

**i18n 真相约束（复核确认）**：源语言是**英文**——`<Trans>Limit</Trans>` 的 `msgid` 是英文，zh-CN `msgstr` 才是中文（`@lingui/core` 全局单例 `i18n`，`i18n.activate()`）。故每处修复 = **写英文源 + 回填 zh-CN/zh-TW `msgstr`**。回填是**强制**的：这些串原本只有中文，若只包英文源不回填，中文用户会从中文回归成英文。其余 7 locale 本就英文兜底，无回归。

## 决策

### 1. React-free application 层文案：描述符上推壳层（选项 A，非"就地 `i18n._`"）

`classify*`（如 `classifyOrderFeedback`）产**语义描述符**（`{ code, params }`），**删掉 application 里的文案落地函数**（`messageFor` 等），文案完全由**壳层**渲染：

- **web 壳**：描述符 `code` → `switch` + `t`/`<Trans>` 英文源。
- **mobile 壳**：本地 `switch` 出裸中文（mobile 按既定设计 non-Lingui，**不在本次 i18n 范围**）。

`normalizeRejectMessage` 与 `resolveOutcomeOrderToast`（原"分类+格式化"揭在一起）**一律拆彻底**：分类器留 application 返描述符（`{ kind: "minNotional", min } | { kind: "noImmediateMatch" } | { kind: "raw", text }` 等，HL 服务端英文原文走 `raw` kind 透传），文案上壳。

### 2. 抛错文案：英文化，不进 i18n

`throw new Error("交易签名者未就绪")` 这类是 guard/invariant 抛错（多半指向 bug 而非正常流），部分会经 `catch`→`err.message` 泄到 toast。策略：**把文本改成英文**（`throw new Error("Trading signer not ready")`），与英文源纪律一致，但**不**引入错误型体系 + 壳格式化的重基建。zh 用户这几个罕见 guard 看英文，可接受。

### 3. 回归护栏：CJK 字面量 lint 闸

`no-restricted-syntax` 拦 `Literal` / `TemplateElement` 里的 CJK，作用域 `apps/web` + `contexts/*` + `packages/*`，**排除 `apps/mobile`（裸中文设计）与 `*.test.*`**。~5 处合法中文字面量（语言自名、dev-throw 诊断、analytics label）用内联 `eslint-disable` + 理由放行。以后再写裸中文字面量 = lint error，根治同根 bug 复发。

### 4. 明确排除（不动 / lint 放行）

语言自名（`简体中文`/`日本語`/`繁體中文`——选择器永远用各自母语写）、dev-only 不变量 throw（`[locales] 无法从路径提取…`）、中文注释（仓规约）、测试描述、analytics 埋点 label。

### 5. 交付：单分支分阶段 commit

①application 描述符重构 + 壳 formatter（行为不变、仍中文，纯结构）→ ②web 字面量 wrapping 英文源 → ③mobile 本地 formatter → ④lint 闸 → ⑤zh-CN/zh-TW 回填 → ⑥本 ADR。

## Considered Options

- **A（选定）描述符上推壳层**：application 零 presentation copy，最纯 DDD。代价：web/mobile 两壳各自实现 12 分支文案拼接，**mobile 文案与 web 分叉**（见 Consequences）。
- **B 就地 `i18n._(msg\`…\`)`**：application 内 import `@lingui/core` 单例 + `msg` 宏就地本地化（`@lingui/core` 非 React，不破 React-free 铁律；共享 web 激活的 locale）。改动最小、天然两壳共享同一份文案，正是模块 docstring 原写的"只需改本层 messageFor"。**因追求 application 零 copy 的架构纯度未选**。

## Consequences

- **反转 ADR-0046 §4 的"文案"共享**：该 ADR 把下单反馈文案下沉 application 是为"杜绝两壳文案分叉"。本 ADR 把**文案**重新上推壳层 → 两壳文案可能漂移。**缓解**：共享契约收敛到**描述符 + 分类器**（`classify*` / `OrderFeedback {code, params}` 仍在 application、两壳共消费）——漂移只可能在末端"code→文案"的叶子映射，语义分类不分叉。
- **business context 首次接 i18n**：`contexts/*` 业务层此前零 Lingui（仅 `packages/*` UI 有 `<Trans>`）。本 ADR 后 web 壳承接 perps/outcome 描述符的英文文案；per-context `.po` 若需要由 lingui.ts glob 自动发现（ADR-0048），无接线。
- **lint 闸有假阳性成本**：合法中文字面量靠内联 disable 放行（规则的合法出口），非硬编码白名单文件。
