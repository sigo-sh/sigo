---
status: accepted
---

# Worktree Entrance: List Real Checkouts, Enter Existing Spaces, or Create New Ones on Demand

SIGO-195 restricted the Spaces sidebar to real, openable Spaces and moved "open existing worktree" and "create new worktree" into a dedicated control. After SIGO-198 grouped Spaces by checkout and removed bare on-disk worktrees from the sidebar, users needed a direct way to jump to or create Spaces for worktrees of the current Space's repository.

## Decision

- **Located in each computer group header**: each computer header in the Spaces section adds a worktree button next to `+` (branch icon, accessible name "Open or create worktree"), sharing one picker dialog across Web and Electron. Enabled whenever the group has at least one Space; if the current Space is not in a Git repository, the dialog explains why without browsing arbitrary directories.
- **Lists only checkouts of the current Space's repository**: reads `repositories[space].worktrees` (from `git worktree list`), showing the main checkout first followed by linked worktrees with directory name, branch/short SHA, and absolute path. Checkouts that already have a Space show an "Open · <Space name>" indicator; other repositories and arbitrary directories are never listed.
- **Selecting a checkout with an existing Space navigates directly without starting a new shell**: matches by `(target core, checkout path)` in the repository projection, switches to that Space, and focuses its first tab's first pane without restarting or spawning terminals.
- **Selecting a checkout without a Space creates one there**: sends a single `create-terminal` intent (`space` placement, `worktree` set to that checkout path, no `folder`). The environment `stat`-verifies that the directory still exists—rejecting deleted directories with a clear error instead of falling back to the home directory or creating a bogus Space—writes the actual `cwd` to `Space.folder`, and focuses the new Space's first terminal.
- **Creating a new worktree starts from the current Space's checkout**: reuses the worktree form from New Terminal (name required; branch defaults to name), setting both `folder` and `worktree` to the current Space's checkout plus `newWorktree`. The environment creates `<repo-name>.worktrees/<name>` next to the repo and launches the first shell inside it.
- **Retry-safe with worktree reuse**: invalid names/branches are caught client-side; name/branch collisions, git errors, and shell launch errors display in a dialog Alert. Retrying the same gesture reuses the same creation ID and reuses an already-created matching worktree so a successful retry leaves exactly one Space and one shell.
- **Grouping and order follow SIGO-198**: because the new Space's first terminal starts in the new worktree, the sidebar automatically nests it under the repository's first main-checkout Space and writes the converged order back to the shared layout.

## Considered options

- **Keep bare on-disk worktree sub-rows in the sidebar**: violates "sidebar lists only real Spaces." Rejected.
- **Put the entrance in a global menu scanning the home directory**: ambiguous across multiple computers/cores and bypasses the current Space's checkout. Rejected.
- **Create the worktree directory first and make the user create a Space separately**: extra friction compared to Herdr App. Rejected.
- **Open a second shell on a checkout that already has a Space**: leaves duplicate shells for one checkout. Rejected.

## Consequences

- Depends on `commonDir`, `checkout.path`, and `worktrees` from repository projection; older environments without those fields report "Not in a Git repository" rather than falling back to directory browsing.
- `create-terminal`'s `space` placement can combine `folder`, `worktree`, and `newWorktree` (all optional on the wire, preserving compatibility).
- `prunable` entries in `git worktree list` (deleted directories) are dropped during projection so deleted checkouts do not reappear.
- Retries never delete a created worktree (worktree deletion remains out of scope); reopening the picker shows it as an available checkout to create a Space in one click.
- Because the worktree picker dialog has no dedicated design board yet, it uses standard Button, Dialog, Badge, and Alert primitives and is recorded as a deviation in `docs/design/manifest.json` (SIGO-199).
