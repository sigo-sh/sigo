---
status: accepted
date: 2026-08-31
supersedes: []
amends:
  - 0014-horizontal-product-widgets-package
superseded_by: []
amended_by: []
codified_in: []
---

# TradingView Candle Datafeed 归跨平台 vendor adapter

## Status

accepted（2026-08-31）；部分 supersede [ADR-0014](./0014-horizontal-product-widgets-package.md) 关于 datafeed 必须归 `@sigla/widgets` 的落点，并兑现 [ADR-0085](./0085-tradingview-widget-resident-instance-in-place-inputs.md) 记录的 Mobile 深 import 债。

## Decision

TradingView 的 React-free candle datafeed 统一由 `@sigla/charting-library/datafeed` 发布：它拥有 `CandleFeed → IBasicDataFeed` 适配、TV/HL resolution 映射、5000 bars 分块、symbol metadata、时区与订阅生命周期。Web widgets 只保留 React widget、产品样式、marks 映射与 i18n；Mobile 只保留 RN bridge adapter，并通过正式 workspace dependency 消费 datafeed 子门。

选择既有 `@sigla/charting-library`，因为 datafeed 与 vendor typings/callback 契约共同变化，且已有 Web runtime 与 Mobile bridge 两个真实 adapter。仅开 `@sigla/widgets` 子门会继续把跨平台代码绑在 Web 产品包；新建第八个横向 package 则没有独立变化理由。删除该 module 会迫使两壳复制 resolution、历史分块、callback/error 与 unsubscribe 规则，因此它是有真实深度的 interface。

## Consequences

- `@sigla/charting-library` 不再只是 vendor artifact 容器；其 `.` 门仍发布 SDK/runtime，`/datafeed` 门发布纯浏览器 adapter。
- `@sigla/widgets` 不再发布 datafeed factory、resolution mapper 或 candle symbol 类型。
- 产品 marks 的颜色/标签不进入 vendor adapter；datafeed 只接收壳已映射好的 `Mark[]` provider。
- 不改变 Web 的常驻 widget 生命周期，也不把 Mobile WebView 改成多符号宿主。
