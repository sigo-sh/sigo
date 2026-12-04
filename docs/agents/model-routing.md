# Multi-Ticket Model Routing & Orchestration

> **Maintainer-only**: This document governs multi-ticket orchestration against Sigo's internal Multica tracker. External open-source contributors use **GitHub Issues and Pull Requests** (see [CONTRIBUTING.md](../../CONTRIBUTING.md)) and do not need this workflow.

When orchestrating SIGO child tickets via `/implement-spec` or `ticket-pipeline`, use these criteria to pick models, manage worktrees, coordinate shared fixtures, and close tickets.

## Pre-Dispatch Routing Table

After reading the parent ticket and all child tickets—and before dispatching the first implementer—output a routing table and begin execution:

| Ticket   | Title | Model  | Reason (one line) |
| -------- | ----- | ------ | ----------------- |
| SIGO-<n> | ...   | sonnet | ...               |

List every child ticket with a reason referencing the criteria below. On mid-flight escalation, append `SIGO-<n>: sonnet → opus, signal: ...`.

- **Shared scaffolds**: If parallel tickets create or touch a shared file (package `vitest.config.ts`, root `projects` entry, `CompanionHost`, shared test fixture), declare `Shared scaffold: <file> created by SIGO-<n>` below the routing table and instruct sibling implementers to either wait for it or append cleanly without recreating it.
- **Fixture-affecting changes**: If a ticket introduces global behavior affecting shared fixtures (onboarding, rate limits, default flags), the implementer notes `Affects fixture: <file>` at the top of its notes; the orchestrator runs affected specs on the integration branch immediately after merging that ticket.
- **Shared fixes**: Before fixing an out-of-scope intermittent failure or fixture bug, the implementer registers `<issue> → fixed by SIGO-<n>` in the shared notes `shared-fixes.md` so parallel tickets do not duplicate fixes.

## Implementer Selection Criteria

Pass the chosen model explicitly to the subagent runner (`general-purpose` subagent type; forked contexts inherit their parent model).

Choose **`opus`** when any of the following applies:

- Crosses bounded contexts or modifies `/contract` wire schemas
- Touches terminal protocol, PTY sizing, takeover, or CJK/IME input
- Changes state ownership, concurrency, or reconnection semantics
- Touches accounts, relay, or end-to-end encryption
- Builds new UI (new states, interactions, components, tokens, or board-deviation judgments)
- Touches multiple clients (`web`, `desktop`, `mobile`) in one ticket
- Requires design judgment to satisfy acceptance criteria

Choose **`sonnet`** when **all** of the following hold:

- Scoped to a single package with established patterns to follow
- Acceptance criteria are directly verifiable
- Typical examples: matching an existing design board with existing components/tokens, adding unit tests, copy updates, configuration, or mechanical refactors

When in doubt or when criteria conflict, choose **`opus`**—rework loops from an under-powered model cost more than using `opus` up front.

## Escalation

A `sonnet` implementer stops and reports back for escalation to `opus` if either occurs:

- The same test fails twice in a row despite fix attempts
- Implementation reveals a need for new states, new tokens, cross-package edits, or board-deviation decisions

`opus` resumes on the same worktree and branch using the ticket ID, existing commits, and the `sonnet` report—never restarting from scratch.

## Other Roles

| Role                     | Selection             |
| ------------------------ | --------------------- |
| Exploration              | `Explore` / read-only |
| Merger (fast-forward)    | `sonnet`              |
| Merger (conflicts)       | `opus`                |
| Post-`code-review` fixes | `opus`                |
| `code-review` itself     | Default skill model   |

## Worktrees

Create the integration branch checkout and every implementer worktree with the `worktree` skill so gitignored `.env*` / `.dev.vars` files are copied into place:

```sh
bash .agents/skills/worktree/worktree-manager.sh create <ticket-branch> <integration-branch>
```

Keep a dedicated checkout for the integration branch so closing commands run there cleanly.

## Frontier & Status Updates

Keep the Multica board synchronized with actual progress. Update the parent ticket via `multica issue status <ID> <status> --no-start`; update child tickets via `tooling/ticket/cli.mjs`:

| Milestone                                         | Parent        | Child                                           |
| ------------------------------------------------- | ------------- | ----------------------------------------------- |
| Routing table published, before first implementer | `in_progress` | —                                               |
| Implementer dispatched                            | —             | `in_progress` (implementer runs `start --here`) |
| Merged into integration branch                    | —             | `in_review` (`close --in-review`)               |
| Final integration verification complete           | See Closing   | See Closing                                     |

Always run `close <prereq> --in-review` before dispatching a dependent ticket: `start --here` enforces stage barriers and rejects prerequisites still in `in_progress`.

## Quality-Gate Coordination

`pnpm check` and `pnpm check:full` share `<git common dir>/sigo-check/run.lock` across all worktrees so only one check runs at a time (and `pnpm check:full` passes `SIGO_CHECK_LOCK_HELD=1` to its inner `pnpm check`). Native mobile builds and benchmarks are still serialized by the orchestrator. Final sign-off comes from `pnpm check:full` on the integration branch.

Run `close` in the foreground on the integration checkout; background shells whose `cwd` sits inside that checkout will be flagged by `close` as leftover processes.

## Closing

Always write evidence and statuses via `tooling/ticket/cli.mjs`, never via manual `multica` write commands:

1. Instruct each implementer to run `node tooling/ticket/cli.mjs start <ID> --here` in its worktree and fill `.scratch/ticket/<ID>/evidence.md` before reporting back.
2. After merging a child branch into the integration branch, copy `<implementer-worktree>/.scratch/ticket/<ID>/` into the integration checkout at the same relative path (`.scratch/` is gitignored), then run `node tooling/ticket/cli.mjs close <ID> --in-review` from the integration checkout.
3. After `code-review` fixes merge, run verification on the integration branch per [acceptance.md](./acceptance.md), update each ticket's evidence, run `pnpm check:full`, and run `node tooling/ticket/cli.mjs close <ID>` to transition fully verified tickets to `done` (leaving manual-only tickets in `--in-review`).
4. Before deleting an implementer worktree, move any extra artifacts (screenshots, logs) under its `.scratch/` to the primary checkout's `.scratch/<task>/`.
