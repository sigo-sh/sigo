---
id: 0026
title: 卡片主体内边距
group: 窗格卡片（2026-11-27 定）
date: 2026-11
---

# 0026 Card body padding

## Context

Sigo positions itself as an ADE, where each pane is an agent session object (decided 2026-11-27). So Desktop / Web panes changed from a 1px hairline grid to cards. The boards are [MainCards](../MainCards.dc.html) (dark, focus on the card waiting for you) and [MainCardsLight](../MainCardsLight.dc.html) (light, focus on the zsh card). The original hairline-grid board Main has been deleted.

## Decision

**Card body**: padding is an integer multiple of the character cell width and height, leaving room for borders drawn by the TUI itself, so they do not crowd the card's corner radius and outline.

## Rationale

The original README did not list a rationale separately.

## Superseded decisions

None.

## Corresponding check rules

Pending checks: no automated check yet; relies on design review.
