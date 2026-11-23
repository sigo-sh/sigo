---
status: accepted
date: 2026-11-06
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree
  - 0332-i18n-single-source-catalog-generated-per-shell
codified_in: []
---

# 0243. Bot key 失效文案两壳共用，写在 context 里

Date: 2026-11-06

## Status

Accepted（2026-11-06，SIGLA-1994，编排者按「两壳文案、判定共用内核」代大佬裁决）。只对 bot context 的 key 失效文案取代 [ADR-0059](./0059-i18n-string-literal-leak-descriptor-up-copy-and-cjk-lint-guard.md) 决策 1；ADR-0059 其余决策与其它 context 不变。

## Context

ADR-0059 决策 1 让 React-free 的 application 层只产描述符、文案上推到壳，否决了「就地 `i18n._(msg…)`」（选项 B）。当时 mobile 不走 Lingui，两壳本来就各写各的；代价写在它的 Consequences 里：两壳文案会漂移。

现在两壳都用 Lingui，而 key 失效（ADR-0241 §2）的文案要求两壳逐字相同：设置页失效卡要按「哪个槽、几个 Routine 暂停、另一个槽是否照常」拼句，线程失效卡和 bot 行的暂停原因都要点名服务商（稿 `web-bot-models` / `mobile-bot-models` / `*-bot-chat` / `mobile-bot`）。如果按描述符上推，两壳各写一份同样的拼句规则，正好是 ADR-0059 预见的漂移点。

## Decision

1. 判定和文案都在内核。`domain/calculators/allowance/keyFailures` 算范围，`application/client/keyFailureCopy` 用 `@lingui/core/macro` 的 `msg` / `plural` 产成句的字符串。壳传自己的 `i18n` 进来，只负责 JSX 和按钮。
2. Catalog 仍归壳（ADR-0095）。web 靠 `discoverMacroPackageSources` 自动收进 `contexts/bot/src`；mobile 在 `lingui.config.ts` 的 `include` 里显式加 `contexts/bot/src`，漏了正式包会显示裸 hash id。
3. 推送文案不在此列：锁屏文案由 `apps/server` 按设备 locale 渲染，措辞面向通知，单独维护。
4. 范围只限两壳逐字相同、且要按领域状态拼句的文案。其余 bot 文案照旧留在壳内的 `*Copy`。

## Consequences

- 改失效文案只改一处，两壳不会漂移；文案测试和判定测试在同一个包里跑（`keyFailureCopy.test.ts`）。
- `contexts/bot` 多了 `@lingui/core` 依赖。它只在编译期展开 macro，不引入 React。
- mobile 的 `include` 是手工接线，没有 ADR-0048 那样的覆盖探针兜底。以后 mobile 渲染别的 context 文案时，要么照这里显式加，要么先给 mobile 补探针。
