---
id: 0028
title: 对话视图：外壳不变
group: 对话视图（2026-11-27 初稿）
date: 2026-11-27
---

# 0028 Chat view: shell unchanged

## Context

Board [MainChat](../MainChat.dc.html): the claude card switches to "Chat"; its content is the same conversation as the terminal view. The data source and boundaries are in [ADR-0012](../../adr/0012-chat-view-from-agent-transcripts.md). The `终端 | 对话` switch in the card header is also clickable in MainCards.

## Decision

**Shell unchanged**: switching only swaps the card body; the header, status, position and size do not change.

## Rationale

The original README did not list a rationale separately.

## Superseded decisions

None.

## Corresponding check rules

Pending checks: no automated check yet; relies on design review.
