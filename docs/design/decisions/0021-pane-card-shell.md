---
id: 0021
title: 窗格卡片：外壳放在 ground 上，窗口不透明
group: 窗格卡片（2026-11-27 定）
date: 2026-11-27
---

# 0021 窗格卡片：外壳放在 ground 上，窗口不透明

## 背景

Sigo 定位为 ADE，每个窗格是一个 agent 会话对象（2026-11-27 定）。所以 Desktop / Web 的窗格从 1px 细线网格改成卡片。画板是 [MainCards](../MainCards.dc.html)（深色，焦点在等你处理的卡片上）和 [MainCardsLight](../MainCardsLight.dc.html)（浅色，焦点在 zsh 卡片上）。原来的细线网格画板 Main 已删除。

## 决定

**外壳**：侧栏、标签栏、底栏直接放在 `ground` 底色上，侧栏右边和顶栏下方不画分隔线。窗口不透明，不用壁纸或半透明材质。

## 理由

Web 做不到桌面那样的窗口透视，半透明还会让终端文字的对比度随背景变化。

## 被替代的旧决定

被替代：照搬 Rex 的 vibrancy 半透明；外壳分隔线。

## 对应检查规则

`tokens:check` 的「废弃引用」检查（SIGO-157），实现在 `packages/design-tokens/src/checks.ts` 的 `checkDeprecatedReferences`，单测在同目录 `checks.test.ts`，随 `pnpm check` 运行。检查「外壳不再用单独的底色」：Web 已废弃的 `surface-canvas`、`surface-sidebar`（`catalog.ts` 的 `DEPRECATED_WEB_TOKENS`）在 web / desktop 壳（ts、tsx、css、index.html）里的引用处数不超过 `docs/design/deprecated-token-references.baseline.json`，存量只许变少。外壳不画分隔线还没有自动检查，靠设计评审。
