---
status: accepted
date: 2026-08-12
supersedes: []
amends:
  - 0012-i18n-lingui-and-per-context-catalog-ownership
  - 0048-i18n-convention-based-catalog-autodiscovery-and-lazy-load
superseded_by: []
amended_by:
  - 0332-i18n-single-source-catalog-generated-per-shell
codified_in: []
---

# ADR-0095: web 文案 catalog 收敛进壳 —— `packages/*` 不再自持 `.po`

- 状态：Accepted
- 日期：2026-08-12
- 决策者：founder / web shell
- 关联 grill：本次 grill-with-docs 会话（"为什么 packages/trade-settings 和 packages/widgets 里还有多语言文件"）
- 关联：**部分 supersede** [ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md) 决策 2（per-context 自持 catalog——对 **web UI 文案**这一半失效，领域术语部分仍成立）、**部分 supersede** [ADR-0048](./0048-i18n-convention-based-catalog-autodiscovery-and-lazy-load.md)（自动发现与 lazy-load **机制全部保留**，仅发现产物从「每个包一条 catalog」变成「一条 catalog 的多个 include」）、[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)（JSX 回壳，本 ADR 是它在文案面的收尾）、[ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md)（mobile 自建 UI 原语——本决策成立的前提）、[ADR-0094](./0094-locale-single-declarative-registry.md)（locale registry，正交：那是「支持哪些语言」，这是「文案文件放哪」）

## 背景

ADR-0012 决策 2 立「per-context 自持 catalog」时，前提是**每个 context / 包自己渲染 UI**，文案跟着渲染者走，两个壳都能加载同一份包 catalog。这个前提此后被逐条抽掉：

- **ADR-0049 把 JSX 全搬回壳** → `contexts/*` 今天**零个 lingui macro、零个 catalog**（实测）。per-context 自持对 context 已完全不存在。
- **只剩 `packages/` 里两个包还有 `<Trans>`**：`widgets`（16 条，order-book / number-field）与 `trade-settings`（25 条，全在 `ui/`）。
- **两壳共用这份 catalog 的收益是零，且是结构性的零**：mobile 按 [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) 走自建 `src/ui` 原语、不引组件 kit；实测 mobile 只从 `@sigla/trade-settings` 进口 headless store（`useSkipReverseConfirm`），从不渲染它的 UI；mobile 运行时也一个包 catalog 都不加载。**不是「暂未实现」，是设计上不会实现。**

代价是这两个包各背 17 个 locale 目录（合 34 个 `.po`）装 41 条串，而实际消费方只有 `apps/web` 一个。

**运行时早已只有一份在生效。** `lingui.ts` 的加载顺序是「包先 load、app 壳最后 load」，Lingui 的 `i18n.load` 后写覆盖先写 ⇒ msgid 撞车时**app 侧一直在赢**。实测 10 条撞车里 2 条译文不同（`Order Book` 包=订单簿/app=盘口，`Reverse position` 包=反手/app=反手持仓），浏览器 `zh-CN` 交易页渲染的是「盘口」——包里那份从没露过面。所以「包自持 catalog」在撞车部分已经是纯粹的死数据。

## 决策

**web 渲染的全部文案统一落 `apps/web/src/locales/lingui` 单 catalog；`packages/*` 不再自持 `.po`。判据 = 「谁渲染这段文案，文案就归谁的壳」。**

1. **单 catalog + include 自动发现。** `apps/web/lingui.config.ts` 只剩一条 catalog，其 `include` = 壳 `src` + `discoverMacroPackageSources()` 扫出的所有用 macro 的包 `src`。ADR-0048 的自动发现**必须保留**：它是被「手工三处接线漏一处 → 生产整片裸 hash id」逼出来的，那个教训跟 catalog 放哪无关、只跟有没有人工步骤有关。退回手列 include = 把 0048 白挨的那一刀再挨一次。

2. **删两个包的 `src/locales/`**，译文用既有的 `apps/web/scripts/i18n-carryover-po.mjs`（ADR-0049 为同类迁移写的）搬进 app catalog。该脚本「只填 dst 空 msgstr、绝不覆盖 app 已有译文」的策略**正好等于现状运行时语义**，故合并是行为保真的。核对结果：包内 105 条非空译文，app 侧 105 条全部有对应非空译文，**丢失 0**；2 条差异即上文那两条早已被覆盖的死译文。

3. **`lingui.ts` 的多 catalog 合并逻辑一并删除**：`contextLoaders` glob、`translatedMessages()`（「包侧空 msgstr 不覆盖壳侧译文」）、按 locale 聚合成数组的 `loadersByLocale`——这些全是「一个 locale 多份 catalog」的产物。现在一个 locale 一个文件，加载即生效。

4. **`i18n-catalog-coverage` 探针判据变形，不是变弱。** 「包有没有自己的 catalog」不再是判据（它现在必须没有），改成两条：
   - **覆盖**：用了 macro 的包，app 源 catalog 里必须有指回它的 `#:` 引用行；
   - **孤儿**：`contexts/*` / `packages/*` 下不许再出现 `locales/` 目录（残留 catalog 不再被 extract 维护，会腐烂成没人更新的假译文）。

   **刻意断产物而非接线**——不 import `lingui.config.ts`、不解析它的 `include`，只看 extract 真写出来的引用行。这样「自动发现自身失效」「include 写了但 extract 没跑」这类二阶失效一起抓住。两条断言均已用「先造违规再看是否报红」验过。

5. **探针原第二段断言（`lingui.config` 的 `locales` == 实有 app catalog）删除**：ADR-0094 之后 config 的 locales 就是 registry 铺开的，该断言已被 `packages/i18n-locales/src/catalogs.test.ts` 的 registry ↔ catalog 双向断言完全覆盖。它靠正则从源码里抠字符串字面量，ADR-0094 把那行改成 `[...SUPPORTED_LOCALES]` 后当场恒红——这本身就是「探针不该靠正则读源码」的证据。

6. **规则写死**：`packages/*` 的 web UI 包不自持 catalog。将来若 mobile 真要渲染某包的 UI 文案，走**它自己的壳 catalog**（mobile 的 `include` 加上该包 src），**不复活包内 catalog**——两个壳各自 extract 自己渲染到的串，仍然只有「渲染者的壳持文案」这一条判据。

## 后果

- **正向**：34 个 `.po` 降到 0，加一句串只有一处可能落点；`lingui.ts` 从「多 catalog 按序 merge + 空值过滤」降为「一个 locale 一个文件」；`packages/trade-settings/src/lingui-po.d.ts`（声明 `*.po` 却无人 import 的死垫片）随之删除；顺带关掉 [#53](https://github.com/berthlab/berth/issues/53) 记录的「探针扫 `features/` 死桶 ⇒ `contexts/` 从没被扫过」——本轮把探针与 config 的桶名都改成了 `contexts`。
- **代价**：`packages/widgets` / `packages/trade-settings` 不再是「自带文案的可独立消费包」。它们是 `private: true` 的仓内包、且按 ADR-0035 只被 web 渲染，故这个代价当前为零；但若哪天要把 widgets 发布出去给第三方用，得先把文案还给它。**这条是本决策唯一的可逆性成本，写在这里以免将来当成 bug 处理。**
- **不变**：`apps/mobile` 自持 catalog 的格局不动（它渲染自己的 UI，符合同一判据）；`packages/vitest-config/lingui.config.ts` 的 `locales: ["en-US"]` 是测试期 macro 展开的 noop 配置，不是 locale 声明，不在本决策射程内。
