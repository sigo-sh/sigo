---
status: accepted
date: 2026-08-23
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0105：Landing-ready Locale 发布契约

- 状态：Accepted
- 日期：2026-08-23
- 关联：SIGLA-354、ADR-0094、ADR-0097、ADR-0098
- 部分 supersede：ADR-0098 D8 的「V1 纯英文、不进 Lingui catalog」范围限制

## 背景

ADR-0098 把 `/` 建成构建期 prerender 的英文 marketing landing，同时把 locale 化明确留到 V1
之后。产品已有 17 个 Supported Locale，但多数 catalog 仍回退英文；直接按 catalog 是否存在或非空
发布 locale landing，会生成可索引的英文副本，也会把“产品支持此 locale”误当成“landing 已可发布”。

ADR-0097 的产品级 `release-ready` 更严格：它要求 Web/Mobile 全产品的覆盖、ICU、placeholder、术语、
SEO 与关键旅程检查通过。landing 的发布节奏与范围更小，不能借用或改写该状态。

## 决策

1. **Landing-ready Locale** 指某 locale 已具备独立 landing 静态产物、审定文案与 SEO 发布资格。
   它只描述 landing，不代表产品级 `release-ready`，也不由后者自动授予。
2. `@sigla/i18n-locales` 的 `LANDING_READY_LOCALES` 是唯一显式资格来源；它以 `Locale` 字面量联合
   约束为 Supported Locale 子集。清单不得从 catalog 存在、非空、翻译覆盖率或 review status 推断。
   首期仅含 `en-US`（现值见下方「清单变更记录」）。Worker 通过该零依赖包的 React-free `/server`
   门消费同一清单，不复制资格。
3. `/` 继续内部 rewrite 到 `/landing/` 并返回 200，作为英文 canonical 与 `x-default`；`/en-US`
   以 308 永久归一到 `/`。不增加浏览器语言检测或自动跳转。
4. Supported 但未 Landing-ready 的 locale root，以及不支持的无扩展名单段 root，均以 302 临时
   回退 `/`。因此它们不发布可索引的英文 landing 副本。根静态文件与所有多段 app 路由原样交给
   ASSETS binding。
5. Worker 仍只有静态 landing 路由职责：除 ASSETS 外零 binding、零 secret、零状态、零 API，且不
   承担任何订单、资产、仓位、成交或金融职责。

## 实现约束与后果

- Cloudflare `assets.run_worker_first` 只支持 glob，不能表达“未知且恰好一个 segment”。配置因此让
  Worker 观察 `/*`，并用负 pattern 保持 `/assets/*`、`/landing/*` asset-first；Worker 对深层路径与
  根静态文件逐字转交 ASSETS。代价是未被负 pattern 排除的 app navigation 多一次极薄 Worker 调用。
- fake ASSETS binding 的 Worker 契约测试必须钉住公共 status、`Location`、内部 asset target、根静态
  文件和深层 app 路径，防止 locale 发布规则侵入 SPA shell。
- 本决策只取代 ADR-0098 的 V1 纯英文范围限制；SSG/prerender、`/landing/` 内部产物和独立 SPA
  shell 均不变。

## 清单变更记录

本决策**不**枚举 locale——`LANDING_READY_LOCALES` 的当前值以 `packages/i18n-locales/src/index.ts` 为准。
这里只记录每次晋升所依据的内容门证据，便于回溯「谁签的字」：

| 日期 | 加入 | 依据 |
|---|---|---|
| 2026-08-23 | `en-US` | 本 ADR 立项时的默认 / 源 locale。 |
| 2026-09-07 | `zh-CN` | SIGLA-356 的 zh-CN landing publication pack 经流利中文审核者实名签字（审核者 @forsigner，2026-09-06，签字对象 commit `d6b3c7637` 的 `zh-CN/messages.po` + `og-image-zh-CN.png`）；发布由 SIGLA-357 执行。 |
