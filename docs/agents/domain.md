# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

This repo is **multi-context** (a TurboRepo + pnpm monorepo): one bounded context per package under `contexts/<ctx>/`, plus the technical core `packages/shared-kernel`.

## Before exploring, read these

- **`ARCHITECTURE.md`** at the repo root — architecture reference: where code goes, the three ironclad rules, dependency direction, and designs that are ruled out.
- **`CONTEXT-MAP.md`** at the repo root — the context index; it points at one `CONTEXT.md` per context. Read each one relevant to the topic.
- **`CONTEXT.md`** at the repo root — system-wide glossary / overview.
- **`contexts/<ctx>/CONTEXT.md`** — the glossary for that bounded context (read the one(s) you're touching, e.g. `contexts/perps/CONTEXT.md`).
- **`docs/adr/`** — read ADRs that touch the area you're about to work in. ADR-0007 ~ 0010 are the architectural core.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The producer skill (`/grill-with-docs`) creates them lazily when terms or decisions actually get resolved.

## File structure

This repo (multi-context, presence of `CONTEXT-MAP.md` at the root):

```
sigla/
├── ARCHITECTURE.md                    ← architecture reference: placement, rules, non-goals
├── CONTEXT-MAP.md                     ← context index, points at each CONTEXT.md
├── CONTEXT.md                         ← system-wide overview / glossary
├── docs/adr/                          ← architectural decisions (numbered, 0001 onwards)
├── contexts/                          ← business bounded contexts (@sigla/* packages)
│   ├── perps/
│   │   └── CONTEXT.md
│   ├── account/
│   │   └── CONTEXT.md
│   └── …  (spot / vaults / staking / funds / portfolio / outcome)
└── packages/
    └── shared-kernel/                 ← technical core (HL ACL / transport / Money)
```

ADRs are centralized under the root `docs/adr/`; there are no per-context `docs/adr/` directories at present. If one appears (`contexts/<ctx>/docs/adr/`), read it for context-scoped decisions too.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in the relevant `CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal — either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/grill-with-docs`).

交易表单写入只能走 order-ticket intent；`pnpm arch:order-ticket` 阻止壳重新引用旧 draft store，并棘轮收窄 perps/spot/outcome 公开门的 ticket / draft 面（ADR-0107 Addendum A1）。

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0009 (downstream-client tactical DDD) — but worth reopening because…_
