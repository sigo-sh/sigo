---
id: 0008
title: Agent status color semantics
group: Information structure
date: 2026-11
---

# 0008 Agent status color semantics

## Context

Agent status is the most important information in the interface.

## Decision

Agent status is first-class: waiting for you = amber, in progress = blue, completed = green, idle = gray. Blue means only "in progress".

## Rationale

The original README did not list a rationale separately.

## Superseded decisions

None.

## Corresponding check rules

oxlint rule `sigo/blue-in-progress-only` (SIGO-147), implemented in `tooling/design-decision-rules.mjs`, set to `error` in `.oxlintrc.json`, and run with the lint step of `pnpm check`; unit tests for bad inputs and exemptions are in `tooling/tests/design-decision-rules.test.mjs`. Checks "blue means only in progress": `status-active*` may be referenced only in the status mapping tables (`apps/web/src/ui/status-badge.tsx`, `apps/mobile/src/ui/primitives/status-badge/StatusBadge.tsx`), and the render layer must not use Tailwind blue palette classes (`blue-*`, `sky-*`, `cyan-*`). The indigo brand color is not covered. Scope is the web / mobile / desktop render-layer source (including the component library `ui/`), excluding tests and generated artifacts.
