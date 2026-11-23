---
status: accepted
date: 2026-08-13
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0097：仓库自持本地化与质量状态契约

- 状态：Accepted
- 日期：2026-08-13
- 关联：ADR-0012、0020、0094、0095

## 背景

Sigla 登记 17 个 locale，但“可选择”长期被误当成“已翻译”。Web catalog 覆盖不完整，Mobile 大量可见文案尚未进入 Lingui；SEO、TradingView 与 Polymarket Gamma 又各有独立的 locale 链路。仅填现有 PO 会留下完整产品之外的英文孤岛。

当前不接入 TMS。翻译、术语、风格与审校状态全部在 Git 仓库内维护。

## 决策

1. `en-US` 是唯一源语言。先审定业务语义并冻结英文，再生成目标译文；源语义变化必须使旧译文重新进入审校。
2. Web 与 Mobile 各自拥有壳 catalog；SEO 使用 server-safe 的穷尽 locale registry。可见文案、无障碍文案与错误恢复文案不得绕过其 owner。
3. 源文本相同但语义或语法角色不同，必须使用 Lingui `context`；资金、权限、清算、订单结果和 placeholder 必须有 translator comment。
4. Locale 状态分为：
   - `selectable`：registry 已登记，可公开选择；
   - `release-ready`：覆盖、ICU、placeholder、术语与关键旅程检查全部通过；
   - `native-reviewed`：完成金融产品母语审校。
   三者不得互相冒充。
5. AI 可生成初稿，但不能授予 `native-reviewed`。审校结论以 PO diff 与仓库内 review manifest 留痕。
6. Polymarket Gamma 只在官方支持时按 locale 请求；`zh-TW`、`fil-PH` 不借用其它语言。缺翻译字段保留英文。locale 必须进入 BFF URL、边缘缓存键和客户端 query identity。
7. TradingView 使用官方 locale 值；`id-ID → id_ID`、`ms-MY → ms_MY`。`fil-PH` 因 vendor 不支持而明确回退英文。切换语言时重建 widget。
8. 质量闸分阶段启用：英文源冻结阶段检查 catalog 覆盖、提取漂移、源语言与可见裸字面量；目标 locale 只有在 ICU/placeholder、目标覆盖率、术语一致性、SEO 穷尽性及代表性 Web/Mobile 关键旅程全部通过后，才可在 `review-status.json` 标为 `release-ready`。

## 后果

- 17 个 locale 可以继续公开展示，但产品和发布说明必须准确标注质量状态。
- 翻译 PR 会比单纯 PO 填充更大，因为它同时修正未入 catalog 的文案与上游/vendor 链路；这是完成本地化的必要成本。
- 不接 TMS 不等于没有流程：`docs/localization/`、PO、质量脚本和 review manifest 共同构成仓库内工作流。
