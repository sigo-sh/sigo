---
id: 0027
title: 窗格卡片新 token
group: 窗格卡片（2026-11-27 定）
date: 2026-11
---

# 0027 窗格卡片新 token

## 背景

Sigo 定位为 ADE，每个窗格是一个 agent 会话对象（2026-11-27 定）。所以 Desktop / Web 的窗格从 1px 细线网格改成卡片。画板是 [MainCards](../MainCards.dc.html)（深色，焦点在等你处理的卡片上）和 [MainCardsLight](../MainCardsLight.dc.html)（浅色，焦点在 zsh 卡片上）。原来的细线网格画板 Main 已删除。

## 决定

**新 token**：`ground`、`card`、`card-dim`、`lift`、`rest`、`seg-bg`、`seg-on`、`needs-ring`，深浅两套值见 MainCards 画板的 `renderVals()`，实现时经 `packages/design-tokens` 落地。浅色 `fg3` 在 `ground` 上改为 `#5F5F69`，保证 4.5:1 对比度。

## 理由

浅色 `fg3` 调整是为了在 `ground` 上保证 4.5:1 对比度。

## 被替代的旧决定

无。

## 对应检查规则

已按 SIGO-130 落地 `packages/design-tokens`：颜色 `ground`、`card`、`card-dim`、`seg-bg`、`seg-on`、`needs-ring`、`text-3`，阴影 `lift`、`rest`（CSS 变量 `--elevation-lift`、`--elevation-rest`）。`pnpm tokens:check` 比对生成物（含画板样式表），`tokens.test.ts` 断言这些值和 web 三级文字在 `ground`、`card-dim`、`card` 上的 4.5:1。

> SIGO-132 按用途统一语义名后，本文的 token 在代码与画板里改名为：`ground` → `surface-ground`，`card` → `surface-card`，`card-dim` → `surface-card-dim`，`seg-bg` → `fill-segment`，`seg-on` → `fill-segment-on`，`needs-ring` → `status-attention-ring`，`text-3` → `fg-subtle`。决定本身不变。
