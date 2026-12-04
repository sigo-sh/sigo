# Model Selection & Escalation

> **Maintainer-only**: Model routing reference for `ticket-pipeline`.

Use the single source of truth in [docs/agents/model-routing.md](../../../../docs/agents/model-routing.md) ("Implementer Selection Criteria"). The confirmation table in Step 2 mirrors that routing table: one row per ticket with a rationale pointing to a criterion; choose `opus` whenever unsure. Do not auto-dispatch tickets that modify design boards—pause for the maintainer.

Pass the `sonnet` model ID for `sonnet` tickets; omit `model` for `opus` tickets to inherit the orchestrator's model. For explicitly requested non-Claude models, set `model=opencode:<provider>/<model>` per [hc.md](hc.md) using the same escalation signals as `sonnet`.

## Escalation

Escalate from `sonnet` to `opus` when any signal from `model-routing.md` triggers (same test failing twice in a row; newly discovered need for new states, tokens, cross-package edits, or board deviations), or when a session stalls/stops early twice after follow-up instructions.

Procedure: run `$T pipeline set <PARENT> <ID> status=pending model=opus note="sonnet stalled on <issue>"`, note `SIGO-<n>: sonnet → opus, signal: ...` in the routing table, and launch a fresh `opus` session on the same `cwd` with the ticket ID, prior commits, previous report, and an instruction to inspect `git status` and `git diff` first. Retire the old session.
