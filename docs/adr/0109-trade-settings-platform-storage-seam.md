---
status: accepted
date: 2026-08-30
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Trade settings owns preference rules; shells inject platform storage

`@sigla/trade-settings` remains the cross-shell owner of trade preference defaults, invariants, validation, reset and recovery, while `apps/web` injects `localStorage`, `apps/mobile` injects `AsyncStorage`, and tests inject memory storage through one `TradeSettingsStorage` seam. The package no longer probes `globalThis.localStorage`, silently falls back on Mobile, or carries one-off legacy migration flags; semantic hooks and commands remain its Published Language because replacing them with generic raw-key access would shrink the TypeScript export count while leaking the persisted schema to every caller.

## Consequences

- Mobile trade preferences persist across launches and gate the interactive tree until asynchronous hydration settles, preventing late recovery from overwriting a new user action.
- Every recovered field is validated and the normalized snapshot is written back through the same adapter; adapter failures preserve the in-memory session state.
- The obsolete `sigla-order-book-size-unit-v1` migration is removed rather than retained as permanent compatibility machinery.
