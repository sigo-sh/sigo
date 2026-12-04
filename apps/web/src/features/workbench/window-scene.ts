import type { TerminalReference } from "@sigo/terminals/contract";
import { createContext, use } from "react";

import { terminalLink } from "../terminals/terminal-links.ts";
import { afterPaint } from "./after-paint.ts";
import { spaceLink, workbenchLink } from "./workbench-links.ts";
import { WorkbenchSelection, type PresentResult } from "./workbench-selection.ts";

export interface WindowWorkspaceTarget {
  kind: "workspace";
  environmentId: string;
  coreId: string;
  spaceId: string;
  tabId?: string;
  paneId?: string;
}
/** Workbench with no Spaces yet: hand off without mounting panes, committing only the URL and empty state. */
export interface WindowEmptyTarget {
  kind: "empty";
  environmentId: string;
  coreId: string;
}

export type WindowSceneTarget =
  | WindowWorkspaceTarget
  | WindowEmptyTarget
  | { kind: "terminal"; reference: TerminalReference };

export function sceneLocation(target: WindowSceneTarget) {
  return target.kind === "terminal" ? target.reference : target;
}

export function sceneLink(target: WindowSceneTarget) {
  if (target.kind === "terminal") return terminalLink(target.reference);
  if (target.kind === "empty") return workbenchLink(target.environmentId);
  return {
    ...spaceLink(target.environmentId, target.coreId, target.spaceId),
    ...(target.tabId && { state: { tabId: target.tabId } }),
  };
}

export function sameTarget(a: WindowSceneTarget, b: WindowSceneTarget) {
  if (a.kind === "terminal" && b.kind === "terminal") {
    return (
      a.reference.environmentId === b.reference.environmentId &&
      a.reference.coreId === b.reference.coreId &&
      a.reference.address === b.reference.address
    );
  }
  if (a.kind === "empty")
    return b.kind === "empty" && a.environmentId === b.environmentId && a.coreId === b.coreId;
  return (
    a.kind === "workspace" &&
    b.kind === "workspace" &&
    a.environmentId === b.environmentId &&
    a.coreId === b.coreId &&
    a.spaceId === b.spaceId &&
    a.tabId === b.tabId &&
    a.paneId === b.paneId
  );
}

export interface WindowSceneIntent {
  focus?: "output";
  /** Entry clicked by the user, known before resolution; entries switch visual highlight immediately from this (see `pending-choice.ts`). */
  choice?: WindowSceneTarget;
  resolve(signal: AbortSignal, retry: boolean): Promise<WindowSceneTarget> | WindowSceneTarget;
  revalidate?(target: WindowSceneTarget, signal: AbortSignal): WindowSceneTarget;
  restoreAddress?(): void;
  navigate(target: WindowSceneTarget): Promise<void>;
}

export interface WindowSceneRequest {
  intent: WindowSceneIntent;
  signal: AbortSignal;
  target?: WindowSceneTarget;
  /**
   * Waiting for the remote first screen (the only wait in the system): a workspace target is handed to the target workspace, which reopens itself on arrival;
   * a terminal target is staged off screen by its computer's main area, which settles it on arrival (`settleStaged`). No retry here either way.
   */
  waiting?: boolean;
}

/**
 * How a computer's main area opens a standalone terminal page (SIGO-344):
 * - `"stage"`: remote terminal without a first screen of its own yet; render the page off screen and switch once its first screen arrives;
 * - `"commit"`: update the URL right away and let the router render the page;
 * - `"pending"`: the computer's directory is not loaded yet; ask again via `offerPages`.
 */
export type TerminalPageStaging = (reference: TerminalReference) => "stage" | "commit" | "pending";

interface WindowSceneState {
  request?: WindowSceneRequest;
  /** `holding`: local redraw wait (<= 150 ms); entries, view, and URL stay put (switching in one frame after redraw) without blocking input. */
  phase: "idle" | "holding" | "opening" | "failed";
  error?: string;
}

/** Standalone terminal page focus: maximum animation frames to wait for it to mount in the main area. */
const TERMINAL_FOCUS_FRAMES = 120;
/** Staged remote terminal page: switch anyway after this long so the user is not stranded on the old view (matches the workspace first-screen wait). */
const STAGED_PAGE_WAIT_MS = 5000;

/**
 * Window-level open-scene handoff (ADR-0028). All terminals stay mounted locally, so opening takes one of three paths:
 * - Workspace target: present in place via the target workspace (selection store + canvas), then update the URL after paint;
 * - Workspace not mounted yet (another computer or new core) or layout unloaded: stay in "opening" and retry via `offer` once ready;
 * - Standalone terminal page or empty workbench: navigate directly and let the router render.
 * When a remote terminal's first screen has not arrived, the workspace returns `"waiting"`: keep the previous main view and reopen when ready (the only wait in the system).
 * A standalone page for a remote terminal waits the same way (SIGO-344): its computer's main area stages the page off screen and the URL commits once its first screen arrives.
 */
export class WindowSceneHandoff {
  #controller: AbortController | undefined;
  #accepted: ((opened: boolean) => void) | undefined;
  #listeners = new Set<() => void>();
  #state: WindowSceneState = { phase: "idle" };
  /** Most recently completed target (in-place presentation skips notifications and records this for reselection and history comparison). */
  #displayed: WindowSceneTarget | undefined;
  /** Selection state and in-place presentation registry (SIGO-290). */
  readonly selection = new WorkbenchSelection();
  /** Intent generation: deferred URL update after in-place presentation runs only if this is still the latest intent. */
  #presentation = 0;
  /** Focus element when this intent started (clicked entry or active terminal): used on failure to check whether the user has moved focus away. */
  #opener: Element | null = null;
  /** Standalone terminal page staging per mounted computer (SIGO-344). */
  readonly #pages = new Map<string, TerminalPageStaging>();

  snapshot = () => this.#state;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(state: WindowSceneState) {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }

  displayed(): WindowSceneTarget | undefined {
    return this.#displayed;
  }

  reset() {
    this.cancel();
    this.#displayed = undefined;
  }

  cancel = () => {
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#controller?.abort();
    this.#controller = undefined;
    if (this.#state.phase !== "idle") this.#set({ phase: "idle" });
  };

  open(intent: WindowSceneIntent): Promise<boolean> {
    const retry = this.#state.phase === "failed" && this.#state.request?.intent === intent;
    this.#opener = typeof document === "undefined" ? null : document.activeElement;
    // A newer intent invalidates any pending URL update from an earlier in-place presentation.
    this.#presentation += 1;
    this.#accepted?.(false);
    this.#controller?.abort();
    this.#controller = new AbortController();
    const request: WindowSceneRequest = { intent, signal: this.#controller.signal };
    const accepted = new Promise<boolean>((resolve) => {
      this.#accepted = resolve;
    });
    let resolved: Promise<WindowSceneTarget> | WindowSceneTarget;
    try {
      resolved = intent.resolve(request.signal, retry);
    } catch {
      // Synchronous resolution threw: use the same error message as the async rejection branch below.
      this.#set({ phase: "opening", request });
      this.fail(request, "Could not read target layout. Please try again.");
      return accepted;
    }
    if (resolved instanceof Promise) {
      this.#set({ phase: "opening", request });
      void resolved.then(
        (target) => {
          if (!this.isCurrent(request)) return;
          this.#advance({ ...request, target });
          this.#watch(this.#state.request);
        },
        () => this.fail(request, "Could not read target layout. Please try again."),
      );
    } else {
      // Try presenting synchronously resolvable targets in place first to avoid handoff notifications on the click frame.
      this.#advance({ ...request, target: resolved });
      this.#watch(this.#state.request);
    }
    return accepted;
  }

  /** Revalidate frame-by-frame while preparing: if layout changed (terminal moved or deleted), retry with the updated target. */
  #watch(request: WindowSceneRequest | undefined) {
    if (!request?.target || !request.intent.revalidate) return;
    const check = () => {
      const current = this.#state.request;
      if (
        current?.signal !== request.signal ||
        request.signal.aborted ||
        this.#state.phase !== "opening" ||
        !current.target
      )
        return;
      let next: WindowSceneTarget;
      try {
        next = request.intent.revalidate!(current.target, request.signal);
      } catch {
        this.fail(current, "Could not verify target layout. Please try again.");
        return;
      }
      if (!sameTarget(current.target, next)) this.#advance({ ...current, target: next });
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }

  /** Advance once for the target: present in place, wait for workspace mount, stage a remote terminal page, or navigate directly. */
  #advance(request: WindowSceneRequest & { target: WindowSceneTarget }) {
    const { target } = request;
    if (target.kind === "terminal") {
      this.#openPage(request, target.reference);
      return;
    }
    if (target.kind !== "workspace") {
      this.#commitAddress(request);
      return;
    }
    const result = this.selection.present(target, request.intent.focus, request.signal);
    this.#settle(request, result);
  }

  #settle(request: WindowSceneRequest, result: PresentResult) {
    if (typeof result === "object" && "failure" in result) {
      if (this.#state.request !== request) this.#set({ phase: "opening", request });
      this.fail(request, result.failure);
      return;
    }
    if (result === "holding") {
      // Local redraw hold (<= 150 ms): keep view, selection, URL, and entry highlights unchanged without blocking input (sidebar and main area switch in one frame);
      // the workspace reopens itself once the redraw finishes.
      this.#accepted?.(false);
      this.#accepted = undefined;
      this.#set({ phase: "holding", request });
      return;
    }
    if (result === "waiting" || result === "pending") {
      this.#set({
        phase: "opening",
        request: result === "waiting" ? { ...request, waiting: true } : request,
      });
      return;
    }
    this.#presented(result, request.intent);
  }

  /**
   * Standalone terminal page: ask the target computer's main area whether the page must wait for its first screen.
   * An unmounted computer stays "opening" (the window mounts its layer for this request) until it registers and offers.
   */
  #openPage(
    request: WindowSceneRequest & { target: WindowSceneTarget },
    reference: TerminalReference,
  ) {
    const staging = this.#pages.get(reference.environmentId)?.(reference) ?? "pending";
    if (staging === "commit") {
      this.#commitAddress(request);
      return;
    }
    if (staging === "pending") {
      if (this.#state.request !== request) this.#set({ phase: "opening", request });
      return;
    }
    const waiting = { ...request, waiting: true };
    this.#set({ phase: "opening", request: waiting });
    const timer = setTimeout(() => this.settleStaged(waiting), STAGED_PAGE_WAIT_MS);
    request.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }

  /**
   * Register how a mounted computer's main area opens terminal pages; returns an unregister callback.
   * Registering (or re-registering after its directory changes) retries an open intent still pending on this computer.
   */
  registerPages(environmentId: string, staging: TerminalPageStaging): () => void {
    this.#pages.set(environmentId, staging);
    this.offerPages(environmentId);
    return () => {
      if (this.#pages.get(environmentId) === staging) this.#pages.delete(environmentId);
    };
  }

  /** Retry a terminal page intent still pending on this computer (its directory just loaded). */
  offerPages(environmentId: string) {
    const { phase, request } = this.#state;
    const target = request?.target;
    if (
      phase !== "opening" ||
      !request ||
      request.waiting ||
      request.signal.aborted ||
      target?.kind !== "terminal" ||
      target.reference.environmentId !== environmentId
    )
      return;
    this.#openPage({ ...request, target }, target.reference);
  }

  /**
   * Staged terminal page has its first screen at pane size (or the wait timed out): commit the URL so the router shows the already drawn page in one frame.
   * Ignored once the intent is superseded, cancelled, or failed (revoked or disconnected).
   */
  settleStaged(request: Pick<WindowSceneRequest, "signal">) {
    const current = this.#state.request;
    if (
      !this.isCurrent(request) ||
      this.#state.phase !== "opening" ||
      !current?.waiting ||
      current.target?.kind !== "terminal"
    )
      return;
    this.#commitAddress({ ...current, target: current.target });
  }

  /** Workspace has already switched view and selection: clear opening state and update the URL after this frame paints. */
  #presented(shown: WindowWorkspaceTarget, intent: WindowSceneIntent) {
    this.#accepted?.(true);
    this.#accepted = undefined;
    this.#controller = undefined;
    this.#displayed = shown;
    if (this.#state.phase !== "idle") this.#set({ phase: "idle" });
    const presentation = this.#presentation;
    this.selection.track(
      new Promise<void>((resolve) => afterPaint(resolve)).then(() => {
        if (presentation !== this.#presentation) return;
        return intent.navigate(shown);
      }),
    );
  }

  /** Standalone terminal page and empty workbench: update the URL for router rendering and focus the new terminal. */
  #commitAddress(request: WindowSceneRequest & { target: WindowSceneTarget }) {
    const current = this.#state.request;
    // Keep a staged page's waiting state while the URL commits: its computer keeps the drawn page mounted until the router shows it.
    if (current !== request && !(current?.signal === request.signal && current.waiting))
      this.#set({ phase: "opening", request });
    const { target, intent } = request;
    void intent.navigate(target).then(
      () => {
        if (!this.isCurrent(request)) return;
        // URL now matches this page: yield workspace in-place selection to the URL.
        this.selection.clear();
        this.#displayed = target;
        this.#accepted?.(true);
        this.#accepted = undefined;
        this.#controller = undefined;
        this.#set({ phase: "idle" });
        if (target.kind === "terminal") focusTerminalPage(intent.focus);
      },
      () => this.fail(request, "Could not update workbench URL. Please try again."),
    );
  }

  /** Called when a workspace finishes a remote first-screen wait (`waiting`) or local redraw hold (`holding`): re-present the original intent so its `navigate` / `onOpen` callbacks run. */
  resume(environmentId: string, coreId: string) {
    const { phase, request } = this.#state;
    const target = request?.target;
    if (
      (phase !== "opening" && phase !== "holding") ||
      !request ||
      request.signal.aborted ||
      target?.kind !== "workspace" ||
      target.environmentId !== environmentId ||
      target.coreId !== coreId
    )
      return;
    this.#settle(request, this.selection.present(target, request.intent.focus, request.signal));
  }

  /** Called when a workspace mounts, loads layout, or recovers: retry any open intent still waiting on this workspace. */
  offer(environmentId: string, coreId: string) {
    const { phase, request } = this.#state;
    const target = request?.target;
    if (
      phase !== "opening" ||
      !request ||
      request.waiting ||
      request.signal.aborted ||
      target?.kind !== "workspace" ||
      target.environmentId !== environmentId ||
      target.coreId !== coreId
    )
      return;
    this.#settle(request, this.selection.present(target, request.intent.focus, request.signal));
  }

  blocksInput() {
    return this.#state.phase === "opening";
  }

  isCurrent(request: Pick<WindowSceneRequest, "signal">) {
    return this.#state.request?.signal === request.signal && !request.signal.aborted;
  }

  fail(request: Pick<WindowSceneRequest, "signal">, error: string) {
    if (!this.isCurrent(request)) return;
    this.#controller?.abort();
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#set({ ...this.#state, phase: "failed", error });
    this.#state.request?.intent.restoreAddress?.();
    this.#returnFocus();
  }

  /**
   * Open failed: stay on the source scene and return focus to its focused pane (keeping input active if it was active).
   * Failing after entering "opening" already restores focus when the source scene transitions back to active; this covers
   * immediate failure (target computer offline or revoked) so both paths match. Do not steal focus if the user already moved
   * it elsewhere (neither on body nor on the element that initiated the open).
   */
  #returnFocus() {
    if (typeof document === "undefined") return;
    const opener = this.#opener;
    requestAnimationFrame(() => {
      const shown = document.querySelector('.window-scene-slot[data-scene-role="active"]');
      const active = document.activeElement;
      if (!shown) return;
      if (active && active !== opener && active !== document.body) return;
      focusScene(shown);
    });
  }
}

/** Focus the standalone terminal page once mounted (its input box, or the output region when `focus: "output"`). */
function focusTerminalPage(focus: WindowSceneIntent["focus"]) {
  focusWhenReady(
    () =>
      document.querySelector<HTMLElement>(
        '.window-scene-slot[data-scene-role="active"] .terminal-page-stage',
      ),
    focus,
  );
}

/**
 * Focus the target scene's focused pane after paint. If the pane is not mounted yet (newly created terminal or
 * newly foregrounded computer), retry frame-by-frame up to `TERMINAL_FOCUS_FRAMES` frames; stop if the user
 * moves focus elsewhere (neither body nor the opener element).
 */
export function focusWhenReady(find: () => Element | null, focus: WindowSceneIntent["focus"]) {
  const opener = document.activeElement;
  let frames = 0;
  const attempt = () => {
    const panel = find();
    const active = document.activeElement;
    // User moved focus elsewhere (not on body, opener, or inside target): do not steal it.
    if (active && active !== opener && active !== document.body && !panel?.contains(active)) return;
    const viewport = panel?.querySelector<HTMLElement>(".terminal-viewport");
    if (panel && viewport && viewport.clientWidth > 0) {
      focusScene(panel, focus);
      // Input box stays disabled until the terminal connects: land on output first, then move into input once ready.
      const landed = document.activeElement;
      if (landed && panel.contains(landed) && (focus === "output" || landed.matches("textarea")))
        return;
    }
    frames += 1;
    if (frames < TERMINAL_FOCUS_FRAMES) requestAnimationFrame(attempt);
  };
  attempt();
}

/** Move focus to the scene's focused pane (input box by default, or output region when `focus: "output"`). Do not steal focus from overlays or form fields. */
export function focusScene(panel: Element, focus?: WindowSceneIntent["focus"]) {
  const active = document.activeElement;
  if (
    active?.closest('[role="menu"], [role="listbox"]') ||
    (active?.matches('input, textarea, [contenteditable="true"]') &&
      !active.closest(".terminal-viewport"))
  )
    return;
  if (
    document.querySelector(
      ':modal, [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    )
  )
    return;
  const viewport =
    panel.querySelector<HTMLElement>('[data-focused="true"] .terminal-viewport') ??
    panel.querySelector<HTMLElement>(".terminal-viewport");
  const input =
    focus !== "output" && viewport?.querySelector<HTMLElement>("textarea:not(:disabled, [inert])");
  (input || viewport)?.focus({ preventScroll: true });
}

export const WindowSceneContext = createContext<WindowSceneHandoff | undefined>(undefined);
/**
 * Role of a main-area layer in the window: `active` is currently visible; `source` is the prior view retained while
 * opening elsewhere (no input); `hidden` stays mounted in the background (another computer, another core, or the workspace under a terminal page) without displaying or taking control.
 */
export const WindowSceneRole = createContext<"active" | "source" | "hidden">("active");
export function useWindowScene() {
  const scene = use(WindowSceneContext);
  if (!scene) throw new Error("Workbench window is missing scene handoff.");
  return scene;
}
