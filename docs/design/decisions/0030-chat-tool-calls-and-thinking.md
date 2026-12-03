---
id: 0030
title: 对话视图：工具调用和思考折叠成一行
group: 对话视图（2026-11-27 初稿）
date: 2026-11-27
---

# 0030 Chat view: tool calls and thinking collapse to one line

## Background

Board [MainChat](../MainChat.dc.html): when the claude card switches to chat, it shows the same conversation as the terminal view. The data source and boundaries are in [ADR-0012](../../adr/0012-chat-view-from-agent-transcripts.md). The `终端 | 对话` switch in the card header is also clickable in MainCards.

## Decision

**Tool calls and thinking**: collapse to one line, 28px high. From left to right: expand arrow, type icon, command or path (monospace), a one-sentence result summary, and a status dot at the end. Thinking only reads "Thinking · N s" and is collapsed by default.

## Rationale

The original README did not list a rationale separately.

## Superseded old decisions

None.

## Corresponding check rules

Pending check: no automated check yet; relies on design review.
