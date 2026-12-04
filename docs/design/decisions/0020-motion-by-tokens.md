---
id: 0020
title: 画板不标注动效，按 token 落地
group: 视觉
date: 2026-11
---

# 0020 Mockups do not annotate motion; implement by tokens

## Context

Mockups are static, so motion has to come from another source.

## Decision

Mockups do not annotate motion. When implementing, land the durations, easing and spring levels from `@sigo/design-tokens`, with no visible overshoot, and follow the system "Reduce motion" setting (see [ADR-0010](../../adr/0010-motion-system.md)).

## Rationale

The original README did not list a rationale separately.

## Superseded decisions

None.

## Corresponding check rules

Pending checks: no automated check yet; relies on design review.
