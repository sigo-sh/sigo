---
id: 0024
title: Amber outline on cards in Needs you state
group: Pane card (decided 2026-11-27)
date: 2026-11
---

# 0024 Amber outline on cards waiting for you

## Context

Sigo positions itself as an ADE, where each pane is an agent session object (decided 2026-11-27). So Desktop / Web panes changed from a 1px hairline grid to cards. The boards are [MainCards](../MainCards.dc.html) (dark, focus on the card waiting for you) and [MainCardsLight](../MainCardsLight.dc.html) (light, focus on the zsh card). The original hairline-grid board Main has been deleted.

## Decision

**Waiting for you**: a card waiting for you gets an amber outline ring (`needs-ring`), and the focused card also gets one. Focus no longer occupies the outline, so the two do not conflict. The amber outline stays low-saturation; the primary signal is still the status icon and the "Waiting for your reply" bar at the bottom.

## Rationale

Focus no longer occupies the outline, so the amber outline can be reserved exclusively for "waiting for you", and focused cards can have one too.

## Superseded decisions

None.

## Corresponding check rules

Pending check: amber only means waiting for you (same kind of rule as "Agent status color semantics").
