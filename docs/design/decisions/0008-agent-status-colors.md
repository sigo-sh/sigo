---
id: 0008
title: Agent 状态颜色语义
group: 信息结构
date: 2026-11
---

# 0008 Agent 状态颜色语义

## 背景

Agent 状态是界面里最重要的信息。

## 决定

Agent 状态是一等公民：等你处理 = 琥珀，进行中 = 蓝，已完成 = 绿，空闲 = 灰。蓝色只表示「进行中」。

## 理由

原 README 未单列理由。

## 被替代的旧决定

无。

## 对应检查规则

oxlint 规则 `sigo/blue-in-progress-only`（SIGO-147），实现在 `tooling/design-decision-rules.mjs`，在 `.oxlintrc.json` 设为 `error`，随 `pnpm check` 的 lint 运行；坏输入与豁免的单测在 `tooling/tests/design-decision-rules.test.mjs`。检查「蓝色只表示进行中」：`status-active*` 只能在状态映射表（`apps/web/src/ui/status-badge.tsx`、`apps/mobile/src/ui/primitives/status-badge/StatusBadge.tsx`）里引用，渲染层不写 Tailwind 蓝系调色板类（`blue-*`、`sky-*`、`cyan-*`）。靛蓝品牌色不在此列。范围是 web / mobile / desktop 渲染层源码（含组件库 `ui/`），除测试和生成产物。
