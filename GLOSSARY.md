# Sigo

Users run terminals in their own environments and continue that work across desktop, web, and mobile devices.

## Language

### Environments & access

**Environment**:
A computer or server that runs terminals and owns its own trust boundary. An environment links to one account, but only the environment decides which devices to trust and when to revoke them ([ADR-0029](./docs/adr/0029-english-only-product-and-terminology.md)).
_Avoid_: Machine (in architecture/API), Host (when referring to the Sigo trust domain)

**Computer**:
The user-facing name for an environment in the UI (`My computers`, `This computer`, `Add computer`, `Computer offline`). Use `Environment` in architecture, API, and cloud concepts, and `Computer` in user-facing screens ([ADR-0029](./docs/adr/0029-english-only-product-and-terminology.md)).
_Avoid_: Machine (as the primary user-facing name for a host computer)

**Cloud environment**:
A 24/7 isolated environment hosted by Sigo for a user. In both the domain model and UI it behaves like any other environment, with automatic sleep/wake and metered cloud runtime.
_Avoid_: Cloud VM, cloud sandbox, cloud bot

**Account**:
A user's identity on a Sigo service. Devices signed into the same account can discover its linked environments, but account sign-in alone never grants direct access to an environment.

**Service**:
The backend providing accounts and relay transport—either the official Sigo service or a self-hosted instance. Every account and environment belongs to exactly one service.

**Relay**:
The transport that forwards end-to-end encrypted traffic between devices and environments without seeing terminal contents.

**Trusted device**:
A phone, computer, or browser that an environment has explicitly trusted to observe and take control of terminals. Revoking a device immediately terminates all of its active access on that environment.

**Machine target**:
Another core linked from the local core via `hc machine`, shown as a target under the host computer in layouts and terminal catalogs. It inherits the host environment's device authorization rather than approving Sigo devices separately or appearing in the account's computer list ([ADR-0024](./docs/adr/0024-machine-target-inherits-host-authorization.md)). User-facing UI refers to it as **Remote machine** to avoid colliding with `Computer` ([ADR-0029](./docs/adr/0029-english-only-product-and-terminology.md)).
_Avoid_: Remote computer, second environment, sub-core, bare "Machine"

**Local workbench**:
A workbench opened directly against the local environment on the same computer—either the desktop window or the loopback page in a local browser. It works without an account or relay for local terminals, and can also open other computers after signing in.
_Avoid_: Local web, Companion page, localhost page

**Local owner**:
The identity of a local workbench user on the host environment, proven by local access to the computer itself rather than by a trusted-device record. The local owner holds full authority over the environment (including device management and new-device approval), and appears to other clients as `This computer` (or `Another pane` within the same desktop host).
_Avoid_: Local device, admin, owner device

**New-device approval**:
An optional environment setting. When off, a new device signed into the same account is trusted immediately and existing devices receive a "new device connected" notice; when on, the new device must match a verification code and be approved by an existing trusted device or the local owner.

**Verification code**:
A short code shown simultaneously on a pending new device and on the approving side so both sides can verify they are connecting the same environment and device.
_Avoid_: Verify code, OTP, pairing code

**Device code**:
The short login code displayed by `sigo login` on a headless server to link that environment to an account. Distinct from a `Verification code`.

**Add-device code**:
A one-time QR code displayed locally on an environment that lets a scanning device complete account sign-in and device trust in one step without a separate verification code. User-facing UI entries use the label **Add phone**.

### Workspace & terminals

**Terminal**:
An interactive program session owned and kept alive by core. Closing a pane showing a terminal does not stop it; it can be reopened from any trusted device.

**Space**:
A shared workspace unit on a single core containing tabs. A space records its initial directory and auto-names itself from its first terminal's current Git checkout or directory unless given an explicit name; clearing an explicit name restores auto-naming. Sidebar spaces are grouped by computer (regardless of how many cores run on that computer), with linked-worktree spaces nested under their repository's primary checkout space when present.

**Tab**:
A set of panes split into rows or columns inside a space. Explicitly named tabs show that name; unnamed tabs (or tabs named after a bare program) follow their primary pane—the first pane running an agent, or else the first pane—showing its live agent title when informative, otherwise its program name or `Terminal`.

**Pane**:
A layout slot displaying content. Multiple panes may display the same terminal.

**Close / End**:
Two distinct actions in a pane menu. **Close** (`Close pane (keep running)` / `Close tab (keep running)`) removes the terminal from the layout while core keeps running the program, and supports single-window undo for the most recent close. **End** (`End terminal`) removes it from the layout and asks core to terminate the program.

**Workbench scene**:
The target identifier, pane layout, rendered content, and focus displayed together in a workbench window—either a tab or a standalone terminal view.

**Space repository**:
The Git repository containing a space's first terminal with a readable working directory (falling back to the space's initial folder), identified by target core and Git common directory. A space is not permanently bound to a repository; its repository follows the terminal's working directory.

**Worktree**:
A checked-out working directory of a Git repository on its own branch. The repository's own checkout is the main checkout (`Main checkout`); additional checkouts are linked worktrees.

**Worktree entrance**:
The computer-header control that opens the worktree picker for the current space's repository. Selecting a checkout opens its existing space or creates a new space there, and users can create and open a new worktree directly; non-repository directories are omitted ([ADR-0023](./docs/adr/0023-worktree-entrance.md)).

**Observe**:
Reading a terminal's output without taking input ownership or resizing the running program's PTY. UI labels use `Observing` / `Observe`.
_Avoid_: Read-only, read-only mode

**Take control**:
The implicit transfer of input ownership so input goes from this device and the program resizes to its viewport. Triggered by typing, pasting, sending a reply, or giving attention to a visible pane (focusing a window, foregrounding a page, opening a terminal, or switching to its tab). Scrolling, hovering, resizing a pane, background connections, uncommitted IME composition, and mouse events while not holding control do not take control; another device taking control is shown as `<Device> just typed` and is never stolen back automatically ([ADR-0016](./docs/adr/0016-size-follows-attention.md)).

**Redraw**:
Triggering a full-screen repaint of the terminal program (`Redraw terminal`) when the current device holds control, fixing display corruption without clearing history or reconnecting. Unavailable while only observing.

### Inbox & attention

**Agent state**:
The work status explicitly reported by an agent running inside a terminal: **`Needs you`**, **`In progress`**, **`Done`**, **`Idle`**, and **`Error`**. Sigo only relays what the program reports and never infers agent state from screen text; terminals that never report a status are ordinary terminals.
_Avoid_: Waiting for you, Waiting on you, Working, Completed (as canonical agent state labels)

**Inbox**:
The cross-computer list of agents grouped in priority order: `Needs you` (including `Error`), `Done`, `In progress`, and `Idle`. Agents with panes appear as top-level rows with sub-agents nested beneath their parent; ordinary terminals live in `Spaces`.
_Avoid_: Pending items (as the name of the Inbox view or notification channel)

**Done**:
An agent that finished its current turn and has not yet been viewed by the user. Viewing that turn on any client moves the agent to `Idle`.
_Avoid_: Completed

**Request**:
A point where an agent pauses and waits for human input—such as a permission prompt, a question, or a sign-in. Request cards use the sub-label `Waiting for reply`.

**Stale request**:
A request that has already been answered, superseded by a newer request in the same terminal, or ended with its terminal, and therefore can no longer be answered from a notification or quick reply.
_Avoid_: Expired request, stale alert, stale issue

**Quick reply**:
Inspecting the last few lines of a terminal and sending a key or reply to its active request without opening the full terminal view. It verifies the request is still active before sending and implicitly takes control on send.

**Inbox mark**:
Per-environment user triage state shared across trusted devices: read, snoozed (`Remind in 1 hour`), muted, and pinned. Marking as unread reverses read so a recently viewed agent returns to `Done`.

**Pin**:
Keeping an actively tracked agent fixed in the pinned section at the top of `Inbox` while preserving its live agent state and removing it from the lower state group. Independent of mute and snooze, cleared when the terminal ends, and owned by Sigo rather than core.

**Interrupted**:
A terminal that stopped because its computer restarted or its host process was lost rather than exiting normally or being ended. An interrupted agent can be resumed in its original directory and pane slot.

**Handoff**:
Surfacing the terminal the user was just viewing on their computer at the top of mobile `Inbox` (`Just left <Computer>` / `Pick up <Title>`) so they can continue with one tap.
_Avoid_: Continue watching

### Bots

**Bot**:
A persistent digital teammate with a name, avatar, role (`SOUL.md`), and memory (`MEMORY.md`), bound to one environment (local or cloud), communicating through a single bot conversation to accept work, delegate runs, report progress, and ask for decisions ([Design Decision 0049](./docs/design/decisions/0049-bot-model.md)).
_Avoid_: Local bot, cloud bot (as distinct bot types), robot

**Bot task**:
A unit of work accepted by a bot, carrying an ID (e.g., `#41`), source, acceptance criteria, and status (`Planned`, `In progress`, `Waiting`, `Needs you`, `Done`, `Failed`, `Canceled`). A task enters `Inbox` as a single row; its underlying runs do not appear as separate rows.
_Avoid_: Ticket, item, issue (when referring to a bot task)

**Run**:
An individual agent session executing work for a bot task—a terminal and its agent inside a worktree, with lifecycle owned by core. A task may have multiple runs. **`Run` is an internal code and documentation term and must not appear in user-facing UI** (for example, use `Approve` rather than `Approve run`).
_Avoid_: Worker, execution record

**Proof**:
The verification package produced by a run—summary, acceptance criteria check, test/CI results, QA screenshots or recordings, live preview, and read-only diff—presented on a delivery card. User-facing UI labels this **`Delivery evidence`**.
_Avoid_: Deliverables (in UI)

**Guardrail**:
A rule that forces a bot to pause for explicit human approval before high-risk actions such as merging to the main branch, production writes, sign-ins/2FA, or timeouts. Guardrail approvals can never be answered by delegation.

**Delegated answer**:
An answer a bot provides on the user's behalf when a run blocks on a question within the user's authorized autonomy level. Every delegated answer is logged and correctable; anything outside authorization escalates to `Needs you`.
_Avoid_: Proxy answer
