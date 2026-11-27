---
id: 0025
title: 卡片头部
group: 窗格卡片（2026-11-27 定）
date: 2026-11
---

# 0025 卡片头部

## 背景

Sigo 定位为 ADE，每个窗格是一个 agent 会话对象（2026-11-27 定）。所以 Desktop / Web 的窗格从 1px 细线网格改成卡片。画板是 [MainCards](../MainCards.dc.html)（深色，焦点在等你处理的卡片上）和 [MainCardsLight](../MainCardsLight.dc.html)（浅色，焦点在 zsh 卡片上）。原来的细线网格画板 Main 已删除。

## 决定

**卡片头部**：高 34px，从左到右是状态图标、标题（优先 `status.title`）、`agent · worktree · 分支`、`终端 | 对话` 分段切换。没有对话记录的终端，「对话」置灰，悬停写原因（[ADR-0012](../../adr/0012-chat-view-from-agent-transcripts.md)）。分栏、放大、关闭只在悬停或焦点时出现。点卡片头部就把焦点移到这张卡片。

## 理由

原 README 未单列理由。

## 被替代的旧决定

无。

## 对应检查规则

待接检查：暂无自动检查，靠设计评审。
