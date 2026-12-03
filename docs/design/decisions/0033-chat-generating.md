---
id: 0033
title: 对话视图：生成中不做逐字打字
group: 对话视图（2026-11-27 初稿）
date: 2026-11-27
---

# 0033 Chat view: no character-by-character typing while generating

## Background

Board [MainChat](../MainChat.dc.html): when the claude card switches to chat, it shows the same conversation as the terminal view. The data source and boundaries are in [ADR-0012](../../adr/0012-chat-view-from-agent-transcripts.md). The `终端 | 对话` switch in the card header is also clickable in MainCards.

## Decision

**While generating**: no character-by-character typing effect. The status icon shows in progress, and the last assistant message is appended in blocks.

## Rationale

The original README did not list a rationale separately.

## Superseded old decisions

None.

## Corresponding check rules

Pending check: no automated check yet; relies on design review.
