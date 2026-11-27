---
id: 0009
title: 未读用标题加粗，不用彩色圆点
group: 信息结构
date: 2026-11
---

# 0009 未读用标题加粗，不用彩色圆点

## 背景

Inbox 需要区分未读和已读，又不能与状态颜色混淆。

## 决定

未读用标题加粗表示，已读用次要色；不用彩色圆点表示未读。

## 理由

彩色圆点会与状态颜色语义冲突（见「Agent 状态颜色语义」）；原 README 未另写理由。

## 被替代的旧决定

无。

## 对应检查规则

oxlint 规则 `sigo/no-unread-dot`（SIGO-147），实现在 `tooling/design-decision-rules.mjs`，在 `.oxlintrc.json` 设为 `error`，随 `pnpm check` 的 lint 运行；坏输入与豁免的单测在 `tooling/tests/design-decision-rules.test.mjs`。检查「未读不用彩色圆点」：未读条件（`unread*`、`!x.read`）控制的彩色小圆点（`rounded-full` + 填充色 + ≤12px）或 `*Dot` / `*Badge` 件报错。范围是 web / mobile / desktop 渲染层源码（含组件库 `ui/`），除测试和生成产物。
