import { stat } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { posix } from "node:path";

import { ENVIRONMENT_STREAM_PATH, type RepositoryProjection } from "@sigo/environment/contract";
import {
  isWriteOutcomeUnknown,
  type CoreMachineTarget,
  type CoreSession,
  type CoreSessions,
} from "@sigo/environment/server";
import {
  isUnsupportedIntent,
  layoutEditSchema,
  layoutStreamEventSchema,
  layoutTargetSchema,
  layoutWatchTargetSchema,
  spacePlace,
  spacePlaces,
  type LayoutDocument,
  type LayoutReleaseFailure,
  type LayoutSnapshot,
} from "@sigo/layout/contract";
import {
  closingTerminals,
  createTerminal,
  editLayout,
  HERDR_SPACE_LABEL,
  HERDR_TAB_LABEL,
  layoutShowsTerminal,
  readLayout,
  TERMINAL_NAME_LABEL,
  type TerminalLauncher,
  type WorktreeRejection,
} from "@sigo/layout/server";
import type { InboxSource } from "@sigo/notifications/server";
import {
  diffInbox,
  terminalReferenceSchema,
  type ControlHolder,
  type TerminalRerunReceipt,
} from "@sigo/terminals/contract";
import { listTerminals, type TerminalControl, TerminalUnavailable } from "@sigo/terminals/server";
import { z } from "zod";

import { handleEnvironmentStream } from "./environment-stream.ts";
import type { LayoutSubscription, LayoutWatchHub } from "./layout-watch.ts";
import type { TerminalReruns } from "./terminal-rerun.ts";

export { TerminalReruns } from "./terminal-rerun.ts";

// Workbench API (terminal directory, layout, new terminal, rerun, Inbox stream, and marks; terminal screen and input
// travel over the data channel per ADR-0028): input is a request with a parsed path, output is a Web `Response`
// with `ReadableStream` for streaming replies. Companion's HTTP server writes it back to Node responses, and the
// Desktop main process returns it directly inside the custom protocol handler without going through the local listener (ADR-0011).

export const MAX_WORKBENCH_BODY_BYTES = 4096;

/** Workbench request: method, path (path only, without query string), and lazily read JSON body. */
export interface WorkbenchRequest {
  method: string;
  path: string;
  /** JSON-parsed request body; undefined if content type is not `application/json`, size exceeds limit, or parsing fails. */
  json: () => Promise<unknown>;
  /** Caller disconnected (client closed connection); streams can stop before the first event. */
  signal?: AbortSignal;
}

/** Parse request body bytes per workbench rules: accepts `application/json` only, returns undefined on overflow or invalid JSON. */
export function parseWorkbenchJson(
  contentType: string | null | undefined,
  body: Uint8Array,
): unknown {
  if (contentType?.split(";")[0] !== "application/json") return undefined;
  if (body.byteLength > MAX_WORKBENCH_BODY_BYTES) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return undefined;
  }
}

function send(status: number, payload: object, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

function reject(status: number, error: string, headers?: Record<string, string>): Response {
  return send(status, { error }, headers);
}

const STREAM_HEADERS = {
  "Content-Type": "application/x-ndjson",
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no",
} as const;

const encoder = new TextEncoder();

function ndjson(event: object): Uint8Array {
  return encoder.encode(JSON.stringify(event) + "\n");
}

/** Snapshot event for the layout stream: includes layout, non-Git places, and home directory; repository projection refreshes on the next full read. */
function layoutEvent(
  snapshot: LayoutSnapshot,
  places: Record<string, string> | undefined,
  coreId?: string,
): Uint8Array {
  return ndjson(
    layoutStreamEventSchema.parse({
      kind: "snapshot",
      ...(coreId !== undefined && { coreId }),
      snapshot,
      ...(places && { places }),
      home: homedir(),
    }),
  );
}

/** Stream buffer high-water mark, matching Node writable streams: pauses above this until the consumer drains. */
const STREAM_HIGH_WATER_BYTES = 16 * 1024;

/** Queued bytes not yet read by the consumer. */
function backlog(sink: ReadableStreamDefaultController<Uint8Array>): number {
  return STREAM_HIGH_WATER_BYTES - (sink.desiredSize ?? 0);
}

/** Repository projection for a target: uses `RepositoryProjector` locally and remote execution for `hc machine` (SIGO-200). */
export interface RepositoryProjectionService {
  project(
    places: readonly string[],
    signal?: AbortSignal,
  ): Promise<RepositoryProjection | undefined>;
  addWorktree(
    base: string,
    request: { name: string; branch: string },
    signal?: AbortSignal,
  ): Promise<{ kind: "added"; path: string } | { kind: "rejected"; reason: WorktreeRejection }>;
}

/** Workbench target: local core or `hc machine` remote; repository projection chooses where to run based on this. */
export interface WorkbenchTarget {
  coreId: string;
  machine?: CoreMachineTarget | undefined;
}

/** Repository projection source: selects projector per target, plus foreground cwds of terminals on that core (`address -> cwd`). */
export interface WorkbenchRepositories {
  cwds: (coreId: string) => ReadonlyMap<string, string>;
  projectorFor: (target: WorkbenchTarget) => RepositoryProjectionService;
}

export interface WorkbenchOptions {
  coreSessions: CoreSessions;
  terminalControl: TerminalControl;
  environmentId: string;
  /** Reruns exited programs; shared across requests so concurrent requests for the same terminal coalesce. */
  reruns: TerminalReruns;
  /** When provided, attaches per-Space repository projections to layout read replies (ADR-0009); wired by both Desktop main process and Companion. */
  repositories?: WorkbenchRepositories;
  /** Shared hub pushing layout updates once per core; `/api/layout/watch` returns 501 when absent. */
  layoutWatches?: LayoutWatchHub;
  /** Reports success or failure of each terminal directory read (used by Companion connection logs), with live terminal count on success. */
  onDirectoryRead?: (result: { live: number } | { error: unknown }) => void;
}

/** Environment user's login shell and home directory: new terminals wrap `[shell, "-l", "-c", command]`, and repo-less Spaces open in home. */
function loginShell(): string {
  try {
    const { shell } = userInfo();
    if (shell) return shell;
  } catch {
    // Some system accounts have no passwd entry; fall back to environment variables.
  }
  return process.env.SHELL || "/bin/sh";
}

const coreCwd = z.string().min(1).max(4096).nullish();
const terminalCwdSchema = z.object({
  cwd: coreCwd,
  foreground: z.object({ cwd: coreCwd }).nullish(),
});

/**
 * Launch placement for new terminals on a core (ADR-0008): worktree identifiers normally come only from the
 * Space's repository projection; when opening a checkout that has no Space yet from the worktree entry point,
 * `space` is null and `worktree` is the target-machine checkout directory, which must be verified to exist as
 * a local directory and rejected instead of falling back to home if missing (SIGO-199 review K2).
 */
export function coreTerminalLauncher(
  core: Pick<CoreSession, "run" | "kill" | "terminal" | "machine">,
  repositories: WorkbenchRepositories | undefined,
  coreId: string,
  signal: AbortSignal,
  home: string = homedir(),
): TerminalLauncher {
  const machine = core.machine;
  /** Directory check on target machine: `stat` locally, or `test -d` over core for `hc machine`. */
  async function directory(path: string): Promise<boolean> {
    if (!machine) {
      try {
        return (await stat(path)).isDirectory();
      } catch {
        return false;
      }
    }
    try {
      const result = await machine.exec(
        { argv: ["test", "-d", path], timeoutSeconds: 5 },
        AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      );
      return result.code === 0;
    } catch {
      return false;
    }
  }
  const target = { coreId, ...(machine && { machine }) };
  const projector = repositories ? repositories.projectorFor(target) : undefined;
  /** Default placement when no directory is available: login user's home for local core, or delegated to remote core (which knows its own home). */
  const fallback = machine ? null : home;
  return {
    async cwd(space, worktree) {
      if (!space) {
        if (worktree === null) return fallback;
        return (await directory(worktree)) ? worktree : undefined;
      }
      const projection = projector
        ? (await projectSpaceRepositories(repositories!, target, { spaces: [space] }, signal))
            .repositories[space.id]
        : undefined;
      if (!projection) return worktree === null ? fallback : undefined;
      return projection.worktrees.find(({ path }) => path === worktree)?.path;
    },
    // "+" carries the focused terminal's actual cwd on the target machine: still verify it is a directory on that machine, falling back to home if unavailable.
    async folder(path) {
      return (await directory(path)) ? path : undefined;
    },
    async terminalCwd(address) {
      const facts = terminalCwdSchema.safeParse(
        await core.terminal(address, signal).catch(() => undefined),
      );
      const cwd = facts.data?.foreground?.cwd ?? facts.data?.cwd;
      return cwd && (await directory(cwd)) ? cwd : undefined;
    },
    async spaceCwd(space) {
      if (repositories) {
        const projected = await projectSpaceRepositories(
          repositories,
          target,
          { spaces: [space] },
          signal,
        );
        const checkout = projected.repositories[space.id]?.checkout.path;
        if (checkout && (await directory(checkout))) return checkout;
        const place = projected.places[space.id];
        if (place && (await directory(place))) return place;
      }
      const folder = typeof space.folder === "string" ? space.folder.trim() : "";
      return folder && (await directory(folder)) ? folder : undefined;
    },
    async homeDirectory() {
      if (!machine) return home;
      const result = await machine
        .exec(
          { argv: ["printenv", "HOME"], timeoutSeconds: 5 },
          AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        )
        .catch(() => undefined);
      const path = result?.stdout.toString("utf8").trimEnd();
      return result?.code === 0 && path && posix.isAbsolute(path) ? path : undefined;
    },
    async addWorktree(base, request) {
      if (!projector) return { rejected: "failed" };
      const added = await projector.addWorktree(base, request, signal);
      return added.kind === "added" ? { cwd: added.path } : { rejected: added.reason };
    },
    async run({ argv, cwd, fallbackCwd, targetLoginShell, labels }) {
      const address = await core.run(
        {
          // Empty argv asks the target core to choose its own login shell.
          argv: machine && targetLoginShell ? [] : argv,
          cwd,
          name: null,
          labels,
          keep: false,
          ...(fallbackCwd !== undefined && { fallbackCwd }),
        },
        signal,
      );
      // Record the actual launch directory (`terminal.get`'s `cwd`) in the Space's `folder`; fall back to the requested directory if facts cannot be read.
      const facts = await core.terminal(address, signal).catch(() => undefined);
      const actual =
        typeof facts === "object" &&
        facts !== null &&
        "cwd" in facts &&
        typeof facts.cwd === "string"
          ? facts.cwd
          : cwd;
      return { address, cwd: actual };
    },
    // Reclaim must finish even after the caller request aborts (device disconnect, session expiry); do not reuse the request signal.
    kill: (address) => core.kill(address, AbortSignal.timeout(RECLAIM_TIMEOUT_MS)),
  };
}

/** Timeout waiting on core when reclaiming a terminal that failed to enter the layout; independent of request lifetime. */
const RECLAIM_TIMEOUT_MS = 10_000;

/** Timeout for post-close terminal cleanup: ending or clearing labels must not stall the layout receipt. */
const CLOSE_TIMEOUT_MS = 10_000;

/**
 * Per-Space repository projections and primary terminal places, indexed by Space ID; repo-less Spaces appear
 * only in `places`. Each Space picks the first terminal with a cwd as its place, or falls back to the Space's
 * `folder` (SIGO-198, matching Herdr App's `place`); Panes no longer vote, so linked-worktree Spaces group
 * separately from the main checkout. Display names use the same `places` (SIGO-195).
 * Spaces with no available place go into `pending`: the terminal may have exited or the directory may be
 * temporarily unreadable rather than outside Git, so the client avoids persisting this round's grouping to
 * shared order (SIGO-198 review J4).
 */
export async function projectSpaceRepositories(
  source: WorkbenchRepositories,
  target: WorkbenchTarget,
  document: LayoutDocument | null,
  signal?: AbortSignal,
): Promise<{
  repositories: Record<string, RepositoryProjection>;
  places: Record<string, string>;
  pending: string[];
}> {
  const terminals = source.cwds(target.coreId);
  const projector = source.projectorFor(target);
  // Compute each unique place once per round: remote targets go over SSH per place, so duplicate requests are wasteful (SIGO-195 review C7).
  const byPlace = new Map<string, ReturnType<typeof projector.project>>();
  const project = (place: string) => {
    let projection = byPlace.get(place);
    if (!projection) {
      projection = projector.project([place], signal);
      byPlace.set(place, projection);
    }
    return projection;
  };
  const entries = await Promise.all(
    (document?.spaces ?? []).map(async (space) => {
      const place = spacePlace(space, terminals);
      return [space.id, place, place ? await project(place) : undefined] as const;
    }),
  );
  const bySpace: Record<string, RepositoryProjection> = {};
  const places: Record<string, string> = {};
  const pending: string[] = [];
  for (const [spaceId, place, projection] of entries) {
    if (place) places[spaceId] = place;
    if (projection) bySpace[spaceId] = projection;
    else if (place === undefined) pending.push(spaceId);
  }
  return { repositories: bySpace, places, pending };
}

/** Stable error codes for worktree rejections on terminal creation; 409 is reserved for layout version conflicts (clients reload snapshot and retry on 409). */
const WORKTREE_REJECTIONS = {
  worktree: [400, "invalid_worktree"],
  "worktree-name": [400, "invalid_worktree_name"],
  "worktree-branch": [400, "invalid_branch"],
  "worktree-exists": [422, "worktree_exists"],
  "worktree-failed": [503, "worktree_failed"],
} as const satisfies Record<string, readonly [number, string]>;

export interface WorkbenchAccess {
  controlScopeId: string;
  relay?: boolean;
  /**
   * Whether terminals in this Environment may be controlled. Terminal creation and takeover share this check (ADR-0008: permission equals takeover).
   */
  mayControl: () => boolean;
  /** Holder displayed to other observers when this caller takes control. */
  holder: () => ControlHolder;
  active: () => boolean;
  authorize: (
    purpose: "directory" | "layout-edit" | "layout-read" | "observe",
    body: unknown,
  ) => "invalid_request" | "invalid_proof" | undefined;
  /** Watch this caller's lifecycle (session expiry, core switch, desktop window close): aborts `controller` on end; returns unsubscribe. */
  watch: (controller: AbortController) => () => void;
}

export async function handleWorkbenchApi(
  request: WorkbenchRequest,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (request.method !== "POST") return reject(405, "method_not_allowed", { Allow: "POST" });

  switch (request.path) {
    case "/api/terminals":
      return listDirectory(request, options, access);
    case ENVIRONMENT_STREAM_PATH:
      return handleEnvironmentStream(request, options.coreSessions.projection, access);
    case "/api/layout":
    case "/api/layout/edit":
      return layout(request, options, access);
    case "/api/layout/watch":
      return watchLayoutStream(request, options, access);
    case "/api/terminal/rerun":
      return rerun(request, options, access);
    default:
      return reject(404, "not_found");
  }
}

async function listDirectory(
  request: WorkbenchRequest,
  { coreSessions, environmentId, onDirectoryRead }: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  if (access.authorize("directory", body)) return reject(403, "invalid_proof");
  const refresh =
    typeof body === "object" && body !== null && "refresh" in body && body.refresh === true;
  let directory: Awaited<ReturnType<typeof listTerminals>>;
  try {
    directory = await listTerminals(coreSessions, environmentId, request.signal, {
      ...(refresh && { refresh: true }),
    });
  } catch (error: unknown) {
    onDirectoryRead?.({ error });
    return reject(503, "core_unavailable");
  }
  // Directory includes exited terminals (Panes display exit codes); connection logs count live ones only.
  onDirectoryRead?.({
    live: directory.cores.reduce(
      (sum, core) => sum + core.terminals.filter(({ state }) => state === "live").length,
      0,
    ),
  });
  if (!access.active()) return reject(401, "session_required");
  return send(200, directory);
}

async function layout(
  request: WorkbenchRequest,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  const editing = request.path === "/api/layout/edit";
  const purpose = editing ? "layout-edit" : "layout-read";
  if (access.authorize(purpose, body)) return reject(403, "invalid_proof");
  const edit = editing ? layoutEditSchema.safeParse(body) : undefined;
  const target = edit ?? layoutTargetSchema.safeParse(body);
  if (edit && !edit.success && isUnsupportedIntent(body)) return reject(400, "unsupported_intent");
  if (!target.success) return reject(400, "invalid_request");

  const controller = new AbortController();
  const unwatch = access.watch(controller);
  try {
    const core = await options.coreSessions.find(target.data.coreId, controller.signal);
    if (!core) return reject(404, "core_unavailable");
    const documents = core.documents(controller.signal);
    if (!edit?.success) {
      const snapshot = await readLayout(documents);
      const projected =
        options.repositories &&
        (await projectSpaceRepositories(
          options.repositories,
          core,
          snapshot.value,
          controller.signal,
        ));
      if (!access.active()) return reject(401, "session_required");
      return send(
        200,
        projected
          ? {
              ...snapshot,
              repositories: projected.repositories,
              places: projected.places,
              // Display names render home directory as `~`, matching Herdr App's `folder_name`.
              home: homedir(),
              // Always include (even when empty) so the client clears pending places left from the prior read.
              pendingRepositories: projected.pending,
            }
          : snapshot,
      );
    }
    const { intent } = edit.data;
    // Closing a Pane or Tab: `end` terminates the terminals inside, while `keep` (default) leaves them running and clears shared labels so other clients do not re-attach them via stale labels.
    const closing =
      intent.kind === "close-pane" || intent.kind === "close-tab"
        ? (intent.disposition ?? "keep")
        : undefined;
    // Intents that terminate processes require control permission, same as creating a terminal (ADR-0008: permission equals takeover).
    if ((intent.kind === "create-terminal" || closing === "end") && !access.mayControl())
      return reject(403, "control_denied");
    let closedTerminals: string[] = [];
    if (closing) {
      const before = await readLayout(documents);
      if (before.version !== edit.data.version) return send(409, before);
      closedTerminals = closingTerminals(before.value, intent);
    }
    const result =
      intent.kind === "create-terminal"
        ? await createTerminal(
            documents,
            coreTerminalLauncher(core, options.repositories, core.coreId, controller.signal),
            loginShell(),
            { ...edit.data, intent },
          )
        : await editLayout(documents, edit.data);
    if (result.kind === "rejected") {
      if (!access.active()) return reject(401, "session_required");
      const [status, code] = WORKTREE_REJECTIONS[result.reason];
      return reject(status, code);
    }
    if (result.kind === "conflict") {
      if (!access.active()) return reject(401, "session_required");
      return send(409, result.snapshot);
    }
    // Run cleanup even if the caller disconnected, but only when the write actually advanced the document version.
    const releaseFailures =
      closing &&
      closedTerminals.length &&
      !result.obsolete &&
      result.snapshot.version > edit.data.version
        ? await releaseClosedTerminals(
            core,
            closedTerminals,
            closing,
            () => readLayout(documents),
            result.snapshot,
          )
        : [];
    if (!access.active()) return reject(401, "session_required");
    if (!result.obsolete) options.layoutWatches?.notify(core.coreId, result.snapshot);
    return send(200, {
      snapshot: result.snapshot,
      obsolete: result.obsolete,
      ...(result.createdTabId && { createdTabId: result.createdTabId }),
      ...(result.createdPaneId && { createdPaneId: result.createdPaneId }),
      ...(releaseFailures.length && { releaseFailures }),
    });
  } catch (error) {
    // Write was sent but receipt was lost: prefer reporting `outcome_unknown` explicitly over 401/503 so callers do not mistakenly replay.
    if (isWriteOutcomeUnknown(error)) {
      return send(504, { error: "outcome_unknown", outcomeUnknown: true });
    }
    if (!access.active()) return reject(401, "session_required");
    return reject(503, "layout_unavailable");
  } finally {
    unwatch();
  }
}

/**
 * Terminals from a closed Pane or Tab: `keep` clears shared labels (terminals keep running without re-attaching
 * via `herdr.*`), while `end` terminates the processes. The layout write has already succeeded; report cleanup
 * failures per terminal rather than misreporting a layout rollback.
 */
async function releaseClosedTerminals(
  core: Pick<CoreSession, "kill" | "label">,
  terminals: readonly string[],
  disposition: "keep" | "end",
  readLatest: () => Promise<LayoutSnapshot>,
  committed: LayoutSnapshot,
): Promise<LayoutReleaseFailure[]> {
  // Re-read the shared document before cleanup to protect terminals just restored by another client. `end` may only be sent if the re-read succeeds.
  const latest = await readLatest().catch(() => undefined);
  const operation = disposition === "end" ? "end" : "label";
  const results = await Promise.all(
    terminals.map(async (address): Promise<LayoutReleaseFailure | undefined> => {
      if (!latest && operation === "end") return { address, operation, reason: "unconfirmed" };
      if (layoutShowsTerminal((latest ?? committed).value, address))
        return operation === "end" ? { address, operation, reason: "still_in_layout" } : undefined;

      try {
        const signal = AbortSignal.timeout(CLOSE_TIMEOUT_MS);
        if (operation === "end") await core.kill(address, signal);
        else
          await core.label(
            address,
            { [HERDR_SPACE_LABEL]: "", [HERDR_TAB_LABEL]: "", [TERMINAL_NAME_LABEL]: "" },
            signal,
          );
        return undefined;
      } catch {
        return { address, operation, reason: "unconfirmed" };
      }
    }),
  );
  return results.filter((failure) => failure !== undefined);
}

/**
 * Layout stream (NDJSON, SIGO-196): emits the current snapshot first, then re-reads and emits another whenever
 * core notifies of a document change. Writes from external clients (Herdr App, rodeo), this Environment, and
 * concurrent clients all converge on the same document version; ends on session expiry, window close, or caller
 * disconnect, and clients recover from a fresh snapshot on resubscribe. Slow consumers are throttled by stream
 * backpressure, and the hub retains only the latest snapshot without queuing history per client.
 */
async function watchLayoutStream(
  request: WorkbenchRequest,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  if (access.authorize("layout-read", body)) return reject(403, "invalid_proof");
  const target = layoutWatchTargetSchema.safeParse(body);
  if (!target.success) return reject(400, "invalid_request");

  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  if (request.signal?.aborted) abort();
  else request.signal?.addEventListener("abort", abort, { once: true });
  const unwatch = access.watch(controller);
  let released = false;
  function release() {
    if (released) return;
    released = true;
    controller.abort();
    unwatch();
    request.signal?.removeEventListener("abort", abort);
  }

  if ("coreIds" in target.data) {
    return watchMultiCoreLayoutStream(
      Array.from(new Set(target.data.coreIds)),
      options,
      access,
      signal,
      release,
    );
  }

  const coreId = target.data.coreId;
  let subscription: LayoutSubscription | undefined;
  let first: LayoutSnapshot | undefined;
  try {
    const core = await options.coreSessions.find(coreId, signal);
    if (!core) {
      release();
      return reject(404, "core_unavailable");
    }
    if (!options.layoutWatches || !options.layoutWatches.canWatch(core, signal)) {
      release();
      return reject(501, "watch_unavailable");
    }
    subscription = await options.layoutWatches.subscribe(core, signal);
    first = (await subscription.snapshots.next()).value;
  } catch {
    subscription?.close();
    release();
    if (!access.active()) return reject(401, "session_required");
    return reject(503, "layout_unavailable");
  }
  if (!first || signal.aborted || !access.active()) {
    subscription.close();
    release();
    return reject(503, "layout_unavailable");
  }

  let open = true;
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  function finish(failure?: Error) {
    if (!open) return;
    open = false;
    subscription?.close();
    release();
    if (failure) sink.error(failure);
    else sink.close();
  }
  /** Look up places from the terminal cwd table only without running Git; repository projections still refresh on full reads. */
  const event = (snapshot: LayoutSnapshot) =>
    layoutEvent(
      snapshot,
      options.repositories
        ? spacePlaces(snapshot.value, options.repositories.cwds(coreId))
        : undefined,
    );
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller: ReadableStreamDefaultController<Uint8Array>) {
        sink = controller;
        controller.enqueue(event(first));
        signal.addEventListener("abort", () => finish(), { once: true });
      },
      async pull(controller) {
        try {
          // Each consumer reads only the latest snapshot; slow consumers are throttled by stream backpressure without queuing history in the hub.
          const next = await subscription.snapshots.next();
          if (!open) return;
          if (next.done || signal.aborted || !access.active()) return finish();
          controller.enqueue(event(next.value));
        } catch {
          finish();
        }
      },
      cancel() {
        if (!open) return;
        open = false;
        subscription?.close();
        release();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: STREAM_HIGH_WATER_BYTES }),
  );
  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}

/**
 * Multiplex multiple cores onto a single `/api/layout/watch` connection (protects the browser's 6-connection
 * HTTP/1.1 pool per origin): filters to currently available cores that support push, merges them into one
 * NDJSON stream, and tags each frame with `coreId`.
 */
async function watchMultiCoreLayoutStream(
  coreIds: readonly string[],
  options: WorkbenchOptions,
  access: WorkbenchAccess,
  signal: AbortSignal,
  release: () => void,
): Promise<Response> {
  const found: CoreSession[] = [];
  for (const coreId of coreIds) {
    try {
      const core = await options.coreSessions.find(coreId, signal);
      if (core) found.push(core);
    } catch {
      // Continue trying remaining cores if looking up one core fails.
    }
  }
  if (found.length === 0) {
    release();
    return reject(404, "core_unavailable");
  }
  const watchable = options.layoutWatches
    ? found.filter((core) => options.layoutWatches!.canWatch(core, signal))
    : [];
  if (watchable.length === 0) {
    release();
    return reject(501, "watch_unavailable");
  }

  const entries: { coreId: string; subscription: LayoutSubscription; first: LayoutSnapshot }[] = [];
  const closeAll = () => {
    for (const entry of entries) entry.subscription.close();
  };
  try {
    for (const core of watchable) {
      let subscription: LayoutSubscription | undefined;
      try {
        subscription = await options.layoutWatches!.subscribe(core, signal);
        const first = (await subscription.snapshots.next()).value;
        if (first) {
          entries.push({ coreId: core.coreId, subscription, first });
        } else {
          subscription.close();
        }
      } catch {
        subscription?.close();
      }
    }
  } catch {
    closeAll();
    release();
    if (!access.active()) return reject(401, "session_required");
    return reject(503, "layout_unavailable");
  }
  if (entries.length === 0 || signal.aborted || !access.active()) {
    closeAll();
    release();
    if (!access.active()) return reject(401, "session_required");
    return reject(503, "layout_unavailable");
  }

  const eventFor = (coreId: string, snapshot: LayoutSnapshot) =>
    layoutEvent(
      snapshot,
      options.repositories
        ? spacePlaces(snapshot.value, options.repositories.cwds(coreId))
        : undefined,
      coreId,
    );

  let open = true;
  let remaining = entries.length;
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  function finish(failure?: Error) {
    if (!open) return;
    open = false;
    closeAll();
    release();
    if (failure) sink.error(failure);
    else sink.close();
  }

  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller: ReadableStreamDefaultController<Uint8Array>) {
        sink = controller;
        for (const entry of entries) {
          controller.enqueue(eventFor(entry.coreId, entry.first));
        }
        signal.addEventListener("abort", () => finish(), { once: true });
        for (const entry of entries) {
          void (async () => {
            try {
              while (!signal.aborted) {
                const next = await entry.subscription.snapshots.next();
                if (!open || signal.aborted) return;
                if (next.done || !access.active()) return;
                controller.enqueue(eventFor(entry.coreId, next.value));
              }
            } catch {
              // Exit this pump when a single core subscription ends; close the whole stream once all end so clients reconnect.
            } finally {
              entry.subscription.close();
              remaining -= 1;
              if (remaining <= 0) finish();
            }
          })();
        }
      },
      cancel() {
        if (!open) return;
        open = false;
        closeAll();
        release();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: STREAM_HIGH_WATER_BYTES }),
  );
  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}

/** Rerun an exited program: spawns a new terminal and updates layout Panes showing the old one; counts as a layout edit and requires `layout-edit` proof. */
async function rerun(
  request: WorkbenchRequest,
  options: WorkbenchOptions,
  access: WorkbenchAccess,
): Promise<Response> {
  if (!access.active()) return reject(401, "session_required");
  const body = await request.json();
  if (access.authorize("layout-edit", body)) return reject(403, "invalid_proof");
  const reference = terminalReferenceSchema.safeParse(
    typeof body === "object" && body && "reference" in body ? body.reference : undefined,
  );
  if (!reference.success) return reject(400, "invalid_request");
  // Rerunning starts a new process and requires control permission, same as creating a terminal (ADR-0008: permission equals takeover).
  if (!access.mayControl()) return reject(403, "control_denied");
  try {
    const address = await options.reruns.rerun(reference.data);
    if (!access.active()) return reject(401, "session_required");
    return send(200, { address } satisfies TerminalRerunReceipt);
  } catch (error) {
    if (isWriteOutcomeUnknown(error)) {
      return send(504, { error: "outcome_unknown", outcomeUnknown: true });
    }
    if (!access.active()) return reject(401, "session_required");
    if (error instanceof TerminalUnavailable) return reject(404, "terminal_unavailable");
    return reject(503, "core_unavailable");
  }
}

/** Close an Inbox stream if its backlog exceeds this byte limit; clients restart from a fresh snapshot on reconnect. */
const MAX_INBOX_BACKLOG_BYTES = 1024 * 1024;

/**
 * Inbox stream (NDJSON): emits the current snapshot first, then deltas as the projection changes. Ends when
 * all cores disconnect, core changes, session expires, window closes, or consumer backlogs; clients recover
 * from a fresh snapshot on resubscribe. Reused by the Desktop Local workbench when connecting directly to local core.
 */
export function streamInbox(
  agents: {
    current(): Pick<NonNullable<ReturnType<InboxSource["current"]>>, "inbox"> | undefined;
    subscribe: InboxSource["subscribe"];
  },
  access: Pick<WorkbenchAccess, "active" | "watch">,
  closed?: AbortSignal,
): Response {
  const first = agents.current();
  if (!first) return reject(503, "core_unavailable");
  const controller = new AbortController();
  const { signal } = controller;
  let open = true;
  let release: (() => void) | undefined;
  // Caller aborted the read (renderer abandoned fetch or client disconnected): end the stream and release subscriptions even if `cancel` never fired.
  const abort = () => controller.abort();
  const stream = new ReadableStream<Uint8Array>(
    {
      start(sink) {
        let previous = first.inbox;
        // On backlog overflow, `abort` synchronously closes the stream; drop subsequent writes instead of enqueueing into a closed stream.
        function write(event: object) {
          if (signal.aborted) return;
          sink.enqueue(ndjson(event));
          if (backlog(sink) > MAX_INBOX_BACKLOG_BYTES) controller.abort();
        }
        write({ kind: "snapshot", inbox: previous });
        const unsubscribe = agents.subscribe(() => {
          if (signal.aborted) return;
          if (!access.active()) return controller.abort();
          const projected = agents.current();
          if (!projected) return controller.abort();
          for (const event of diffInbox(previous, projected.inbox)) {
            write(event);
            if (signal.aborted) return;
          }
          previous = projected.inbox;
        });
        const unwatch = access.watch(controller);
        closed?.addEventListener("abort", abort, { once: true });
        if (closed?.aborted) abort();
        release = () => {
          unsubscribe();
          unwatch();
          closed?.removeEventListener("abort", abort);
        };
        function finish() {
          if (!open) return;
          open = false;
          release?.();
          // Disconnect with an error if backlog remains above the high-water mark (equivalent to Node response needing drain); otherwise close normally.
          if (backlog(sink) >= STREAM_HIGH_WATER_BYTES)
            sink.error(new Error("inbox stream backlog"));
          else sink.close();
        }
        if (signal.aborted) finish();
        else signal.addEventListener("abort", finish, { once: true });
      },
      cancel() {
        if (!open) return;
        open = false;
        release?.();
        controller.abort();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: STREAM_HIGH_WATER_BYTES }),
  );
  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}
