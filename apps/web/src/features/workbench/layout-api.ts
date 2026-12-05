import { parseLayoutView, type LayoutView } from "@sigo/layout/client";
import {
  layoutReceiptSchema,
  layoutSnapshotSchema,
  readLayoutEvents,
  type LayoutIntent,
  type LayoutSnapshot,
} from "@sigo/layout/contract";
import {
  queryOptions,
  replaceEqualDeep,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useEffect } from "react";

import {
  workbenchProof,
  type EnvironmentClient,
  type WorkbenchProof,
} from "../environment/environment-api.ts";
import { useLocalProjectionStreams } from "../environment/local-projection-streams.ts";

export { parseLayoutView, type LayoutView };

/** End target may have changed; must display the new layout and require user reconfirmation. */
export class EndTargetChanged extends Error {
  constructor() {
    super("Layout changed. Select the terminal again and confirm ending it.");
    this.name = "EndTargetChanged";
  }
}

/** Preview version is stale; the old draft cannot be applied to the new layout. */
export class LayoutPreviewChanged extends Error {
  constructor() {
    super("Layout changed. Start the adjustment again.");
    this.name = "LayoutPreviewChanged";
  }
}

/** Write operation sent but receipt lost: never auto-replay; callers reconcile via directory and layout. */
export class LayoutWriteOutcomeUnknown extends Error {
  readonly outcomeUnknown = true;
  constructor(
    message = "Operation outcome unknown. Checking the shared directory; do not submit again.",
  ) {
    super(message);
    this.name = "LayoutWriteOutcomeUnknown";
  }
}

/** Write operation cancelled or failed before sending: distinct from rejection and unknown outcome. */
export class LayoutWriteUnsent extends Error {
  readonly unsent = true;
  constructor(
    message = "Request was not sent. Check your connection and try again.",
    cause?: unknown,
  ) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "LayoutWriteUnsent";
  }
}

const DIRECT_CREATE_ERROR_COPY = {
  split: {
    outcomeUnknown:
      "Split outcome unknown. Check the shared directory and current layout before splitting again.",
    unsent: "Split request was not sent. Check your connection and try again.",
    unsupported: "This computer's Sigo version does not support direct splitting.",
    fallback: "Could not confirm whether the split succeeded. Check the current layout.",
  },
  tab: {
    outcomeUnknown:
      "New tab outcome unknown. Check the shared directory and current layout before creating another tab.",
    unsent: "New tab request was not sent. Check your connection and try again.",
    unsupported: "This computer's Sigo version does not support direct new tabs.",
    fallback: "Could not confirm whether the tab was created. Check the current layout.",
  },
} as const;

/** User-facing error text for direct terminal creation (direct split or direct new tab). */
export function directCreateErrorMessage(
  kind: "split" | "tab",
  error: unknown,
): { message: string; outcomeUnknown: boolean } {
  const copy = DIRECT_CREATE_ERROR_COPY[kind];
  if (error instanceof LayoutWriteOutcomeUnknown) {
    return { message: copy.outcomeUnknown, outcomeUnknown: true };
  }
  if (error instanceof LayoutWriteUnsent) {
    return { message: copy.unsent, outcomeUnknown: false };
  }
  const status = error instanceof HTTPError ? error.response.status : undefined;
  if (status === 400) return { message: copy.unsupported, outcomeUnknown: false };
  if (status === 403) {
    return {
      message: "This computer does not allow this device to create terminals.",
      outcomeUnknown: false,
    };
  }
  return { message: copy.fallback, outcomeUnknown: false };
}

async function isServerOutcomeUnknown(error: HTTPError): Promise<boolean> {
  if (error.response.status === 504 || error.response.status === 502) return true;
  const body: unknown = await error.response
    .clone()
    .json()
    .catch(() => undefined);
  if (typeof body !== "object" || body === null) return false;
  if ("outcomeUnknown" in body && body.outcomeUnknown === true) return true;
  return "error" in body && body.error === "outcome_unknown";
}

/**
 * Merge two layout views: older versions never overwrite newer ones. A polling request may start first while push lands first,
 * so a stale response must not revert an already-updated sidebar/tab bar (ADR-0020 "no flash-back"). When a push snapshot omits
 * repository projections or pending places, keep the previous read's values.
 */
export function mergeLayoutView(current: LayoutView | undefined, next: LayoutView): LayoutView {
  if (!current) return next;
  if (current.version > next.version) return current;
  const merged = {
    ...next,
    // Full read (with repositories) is the complete projection for this round: normalize omitted pendingRepositories to empty,
    // otherwise stale pending entries would never clear after "pending first, recovered later" (SIGO-198 review J6).
    ...(next.repositories
      ? { pendingRepositories: next.pendingRepositories ?? [] }
      : next.pendingRepositories
        ? {}
        : current.pendingRepositories && { pendingRepositories: current.pendingRepositories }),
    // Push snapshot carries layout only: keep repository projections from the previous read.
    ...(next.repositories ? {} : current.repositories && { repositories: current.repositories }),
    // Places and home update on full reads and pushes; keep previous values when write receipts omit them.
    ...(next.places ? {} : current.places && { places: current.places }),
    ...(next.home ? {} : current.home && { home: current.home }),
  };
  // Same as React Query's default structural sharing: keep the old object when content is unchanged,
  // so idle polling and duplicate receipts do not re-compute or re-render every layout consumer.
  return replaceEqualDeep<LayoutView>(current, merged);
}

/**
 * Layout query for one core on a computer; the sidebar aggregates multiple cores per computer and shares the same cache via useQueries across computers.
 * Do not query before a computer or core is selected (no placement in modal) to avoid hitting the environment with an empty coreId.
 * External changes are written immediately by `useLayoutLive` push; polling here is only a fallback when push breaks (older environments, during reconnect),
 * and also refreshes time-varying repository projections (branch, behind count).
 */
export function layoutQuery(
  client: EnvironmentClient | undefined,
  coreId: string,
  /** False when computer is offline, awaiting approval, or machine target is disconnected: skip polling and re-enable on recovery (SIGO-195 review A5). */
  enabled = true,
) {
  return queryOptions({
    queryKey: ["layout", client?.target.environmentId ?? "", coreId],
    enabled: Boolean(client && coreId) && enabled,
    retry: false,
    refetchInterval: enabled ? 5000 : false,
    queryFn: async ({ signal }) => {
      if (!client) throw new Error("Missing computer.");
      const { proof, lease } = await workbenchProof(client, "layout-read", signal);
      const reply = await lease.api
        .post("/api/layout", {
          json: { ...proof, coreId },
          signal,
        })
        .json();
      return parseLayoutView(reply);
    },
    // Polling response may arrive after push: stale snapshot must not overwrite newer snapshot.
    structuralSharing: (current, next) =>
      mergeLayoutView(current as LayoutView | undefined, next as LayoutView),
  });
}

/** Sends a single layout edit intent with proof and CAS version retry, returning the updated layout receipt. */
export async function editLayout(
  computer: EnvironmentClient | undefined,
  coreId: string,
  version: number,
  intent: LayoutIntent,
): Promise<LayoutSnapshot> {
  let expected = version;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (!computer)
      throw new LayoutWriteUnsent("Not connected to the target computer; request was not sent.");
    let proved: WorkbenchProof;
    try {
      proved = await workbenchProof(computer, "layout-edit");
    } catch (error) {
      if (error instanceof HTTPError) throw error;
      throw new LayoutWriteUnsent(
        "Request was not sent. Check your connection and try again.",
        error,
      );
    }
    try {
      const reply = await proved.lease.api
        .post("/api/layout/edit", {
          json: { ...proved.proof, coreId, version: expected, intent },
        })
        .json();
      return layoutReceiptSchema.parse(reply).snapshot;
    } catch (error) {
      if (error instanceof HTTPError) {
        if (error.response.status === 409) {
          const snapshot = layoutSnapshotSchema.parse(await error.response.json());
          expected = snapshot.version;
          continue;
        }
        if (await isServerOutcomeUnknown(error)) throw new LayoutWriteOutcomeUnknown();
        throw error;
      }
      throw new LayoutWriteOutcomeUnknown();
    }
  }
  throw new Error("Layout conflict did not settle after retries.");
}

/** Layout read and edit for one core on a computer; does not query when `computer` is undefined or coreId is empty. */
export function useLayout(computer: EnvironmentClient | undefined, coreId: string, enabled = true) {
  const client = useQueryClient();
  const query = layoutQuery(computer, coreId, enabled);
  const { queryKey } = query;
  const layout = useQuery(query);

  function publish(snapshot: LayoutSnapshot) {
    // Write receipt carries layout only; keep repository projections from the previous read until the next refresh.
    client.setQueryData<LayoutView>(queryKey, (current) => mergeLayoutView(current, snapshot));
  }

  const edit = useMutation({
    mutationFn: async ({
      intent,
      version,
      preview,
    }: {
      intent: LayoutIntent;
      version: number;
      preview?: true;
    }) => {
      let expected = version;
      for (let attempt = 0; attempt < 5; attempt++) {
        if (!computer)
          throw new LayoutWriteUnsent(
            "Not connected to the target computer; request was not sent.",
          );
        let proved: WorkbenchProof;
        try {
          proved = await workbenchProof(computer, "layout-edit");
        } catch (error) {
          if (error instanceof HTTPError) throw error;
          throw new LayoutWriteUnsent(
            "Request was not sent. Check your connection and try again.",
            error,
          );
        }
        try {
          const reply = await proved.lease.api
            .post("/api/layout/edit", {
              json: { ...proved.proof, coreId, version: expected, intent },
            })
            .json();
          return layoutReceiptSchema.parse(reply);
        } catch (error) {
          if (error instanceof HTTPError) {
            if (error.response.status === 409) {
              const snapshot = layoutSnapshotSchema.parse(await error.response.json());
              if (preview) {
                await client.cancelQueries({ queryKey });
                publish(snapshot);
                throw new LayoutPreviewChanged();
              }
              if (
                (intent.kind === "close-pane" || intent.kind === "close-tab") &&
                intent.disposition === "end"
              ) {
                await client.cancelQueries({ queryKey });
                publish(snapshot);
                throw new EndTargetChanged();
              }
              expected = snapshot.version;
              continue;
            }
            if (await isServerOutcomeUnknown(error)) {
              throw new LayoutWriteOutcomeUnknown();
            }
            throw error;
          }
          // Request was sent but no HTTP receipt arrived (disconnect, timeout, connection reset): classify as outcome unknown, never auto-replay.
          throw new LayoutWriteOutcomeUnknown();
        }
      }
      throw new Error("Layout kept changing.");
    },
    onSuccess: async ({ snapshot }) => {
      await client.cancelQueries({ queryKey });
      publish(snapshot);
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });

  /** Re-read immediately when layout was modified directly by the environment (e.g. pane replaced with a new terminal after rerun), without waiting for the next poll. */
  function refresh() {
    void client.invalidateQueries({ queryKey });
  }

  return { layout, edit, refresh };
}

/** Layout stream reconnect interval: starts fast then backs off up to 10 s; query fallback polling keeps running while push is down. */
const LIVE_RETRY_MIN_MS = 500;
const LIVE_RETRY_MAX_MS = 10_000;

function layoutLiveKey(client: EnvironmentClient | undefined, coreId: string) {
  return ["layout-live", client?.target.environmentId ?? "", coreId] as const;
}

export function useLayoutPushAvailable(client: EnvironmentClient | undefined, coreId: string) {
  return (
    useQuery<boolean>({ queryKey: layoutLiveKey(client, coreId), queryFn: skipToken }).data === true
  );
}

/**
 * Subscribe to layout changes across multiple cores on a computer (sharing a single `/api/layout/watch` connection to protect the browser's HTTP/1.1 6-connection pool):
 * - Single core keeps `{ coreId }` payload for older Companion compatibility;
 * - Multiple cores merge into a `{ coreIds }` single stream and write back to each cache by `coreId`.
 */
export function useLayoutLiveBatch(
  client: EnvironmentClient | undefined,
  coreIds: readonly string[],
  /** False when computer is offline or machine target is disconnected: skip push and re-attach on recovery (SIGO-195 review A5). */
  enabled = true,
): void {
  const single = useLocalProjectionStreams();
  const streaming = enabled && (client?.target.via !== "local" || single);
  const queryClient = useQueryClient();
  const coreKey = Array.from(new Set(coreIds.filter(Boolean)))
    .sort()
    .join("\0");

  useEffect(() => {
    const targets = coreKey ? coreKey.split("\0") : [];
    if (!client || !streaming || targets.length === 0) return;
    const targetSet = new Set(targets);
    const setLive = (targetCoreId: string, value: boolean) =>
      queryClient.setQueryData(layoutLiveKey(client, targetCoreId), value);
    const setAllLive = (value: boolean) => {
      for (const targetCoreId of targets) setLive(targetCoreId, value);
    };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    function update(
      targetCoreId: string,
      snapshot: LayoutSnapshot,
      places?: Record<string, string>,
      home?: string,
    ) {
      const queryKey = ["layout", client!.target.environmentId, targetCoreId] as const;
      queryClient.setQueryData<LayoutView>(queryKey, (current) =>
        mergeLayoutView(current, {
          ...snapshot,
          ...(places && { places }),
          ...(home && { home }),
        }),
      );
    }
    async function connect() {
      try {
        const { proof, lease } = await workbenchProof(client!, "layout-read", controller.signal);
        const payload =
          targets.length === 1 ? { ...proof, coreId: targets[0]! } : { ...proof, coreIds: targets };
        const response = await lease.api.post("/api/layout/watch", {
          json: payload,
          signal: controller.signal,
        });
        // Older environment lacks this route (404) or does not support document notifications (501): fall back to query polling without reconnecting repeatedly.
        if (response.status === 404 || response.status === 501) {
          setAllLive(false);
          return;
        }
        if (!response.ok || !response.body) throw new Error("Layout watch unavailable.");
        const reader = response.body
          .pipeThrough(new TextDecoderStream(), { signal: controller.signal })
          .getReader();
        async function* chunks() {
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) return;
              yield value;
            }
          } finally {
            await reader.cancel().catch(() => undefined);
            reader.releaseLock();
          }
        }
        const liveTargets = new Set<string>();
        for await (const event of readLayoutEvents(chunks())) {
          const targetCoreId = event.coreId ?? targets[0];
          if (!targetCoreId || !targetSet.has(targetCoreId)) continue;
          // Consider the stream live only after actually receiving a snapshot; a stream that closes right after 200 still backs off and reconnects as a failure.
          if (!liveTargets.has(targetCoreId)) {
            liveTargets.add(targetCoreId);
            attempt = 0;
            setLive(targetCoreId, true);
          }
          update(targetCoreId, event.snapshot, event.places, event.home);
        }
        throw new Error("Layout stream ended.");
      } catch (error) {
        if (controller.signal.aborted) return;
        setAllLive(false);
        if (
          error instanceof HTTPError &&
          (error.response.status === 404 ||
            error.response.status === 501 ||
            (targets.length > 1 && error.response.status === 400))
        ) {
          return;
        }
      }
      const delay = Math.min(LIVE_RETRY_MIN_MS * 2 ** attempt, LIVE_RETRY_MAX_MS);
      attempt += 1;
      timer = setTimeout(() => void connect(), delay);
    }
    void connect();
    return () => {
      controller.abort();
      setAllLive(false);
      if (timer) clearTimeout(timer);
    };
  }, [client, coreKey, streaming, queryClient]);
}

/**
 * Subscribe to layout changes for one core on this computer (SIGO-196): receives the current snapshot first, then writes external or remote edits
 * into the layout cache immediately without waiting for polling. Automatically reconnects and catches up on disconnect; older Companion without
 * this route returns 404, and environments with the route but no document notifications return 501, both falling back to query polling.
 */
export function useLayoutLive(
  client: EnvironmentClient | undefined,
  coreId: string,
  /** False when computer is offline or machine target is disconnected: skip push and re-attach on recovery (SIGO-195 review A5). */
  enabled = true,
) {
  const single = useLocalProjectionStreams();
  const streaming = enabled && (client?.target.via !== "local" || single);
  useLayoutLiveBatch(client, coreId ? [coreId] : [], enabled);
  /** Received at least one pushed snapshot: pages use this to check whether push is truly connected (for tests and collapsed-state diagnostics). */
  const live = useLayoutPushAvailable(client, coreId);
  // Disabled cores do not report "push connected"; wait for the first snapshot before flipping true on re-enable.
  return streaming && live;
}
