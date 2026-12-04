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

import { workbenchProof, type EnvironmentClient } from "../environment/environment-api.ts";
import { useLocalProjectionStreams } from "../environment/local-projection-streams.ts";

export { parseLayoutView, type LayoutView };

/** 结束目标可能已经变化，必须展示新布局并由用户重新确认。 */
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
 * 两份布局视图合并：较旧的版本不覆盖较新的。轮询请求可能先发出、推送先落地，旧响应回来时
 * 不能把已经更新的侧栏/标签栏退回去（ADR-0020「不闪回」）。推送快照不带仓库投影和待定落点时，
 * 沿用上一份读取的结果。
 */
export function mergeLayoutView(current: LayoutView | undefined, next: LayoutView): LayoutView {
  if (!current) return next;
  if (current.version > next.version) return current;
  const merged = {
    ...next,
    // 完整读取（带 repositories）就是这一轮的全部投影：待定落点没给就归一为空，
    // 否则「先 pending、后来恢复」时缓存里的旧 pending 永远清不掉（SIGO-198 review J6）。
    ...(next.repositories
      ? { pendingRepositories: next.pendingRepositories ?? [] }
      : next.pendingRepositories
        ? {}
        : current.pendingRepositories && { pendingRepositories: current.pendingRepositories }),
    // 推送快照只带布局：仓库投影沿用上一份读取。
    ...(next.repositories ? {} : current.repositories && { repositories: current.repositories }),
    // 落点和主目录随完整读取和推送更新；写入回执没有它们时沿用上一份。
    ...(next.places ? {} : current.places && { places: current.places }),
    ...(next.home ? {} : current.home && { home: current.home }),
  };
  // 和 React Query 默认的 structural sharing 一致：内容没变时保留旧对象，
  // 空闲轮询和重复回执不会让每个用布局的组件都重算重渲。
  return replaceEqualDeep<LayoutView>(current, merged);
}

/**
 * 一台电脑上一个 core 的布局查询；侧栏按电脑汇总多个 core、多台电脑时用 useQueries 共用同一份缓存。
 * 还没选出电脑或 core（弹窗没有落点）时不请求，免得拿空 coreId 打一次环境。
 * 外部改动由 `useLayoutLive` 的推送即时写回缓存；这里的轮询只是推送断了（旧环境、重连期间）时的兜底，
 * 也顺带刷新随时间变化的仓库投影（分支、落后数）。
 */
export function layoutQuery(
  client: EnvironmentClient | undefined,
  coreId: string,
  /** 电脑离线、等待批准或机器断线时为 false：不轮询，恢复后调用方重新启用（SIGO-195 review A5）。 */
  enabled = true,
) {
  return queryOptions({
    queryKey: ["layout", client?.target.environmentId ?? "", coreId],
    enabled: Boolean(client && coreId) && enabled,
    retry: false,
    refetchInterval: enabled ? 5000 : false,
    queryFn: async ({ signal }) => {
      if (!client) throw new Error("Missing computer.");
      const proof = await workbenchProof(client, "layout-read", signal);
      const reply = await client.api
        .post("/api/layout", {
          json: { ...proof, coreId },
          signal,
        })
        .json();
      return parseLayoutView(reply);
    },
    // 轮询响应可能晚于推送到达：旧快照不覆盖新快照。
    structuralSharing: (current, next) =>
      mergeLayoutView(current as LayoutView | undefined, next as LayoutView),
  });
}

/** 一台电脑上一个 core 的布局与编辑；还没选出电脑（`computer` 为 undefined）或 core 时不请求。 */
export function useLayout(computer: EnvironmentClient | undefined, coreId: string, enabled = true) {
  const client = useQueryClient();
  const query = layoutQuery(computer, coreId, enabled);
  const { queryKey } = query;
  const layout = useQuery(query);

  function publish(snapshot: LayoutSnapshot) {
    // 写入回执只带布局；仓库投影沿用上次读到的，等下次读取再刷新。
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
        let proof: Record<string, unknown>;
        try {
          proof = await workbenchProof(computer, "layout-edit");
        } catch (error) {
          if (error instanceof HTTPError) throw error;
          throw new LayoutWriteUnsent(
            "Request was not sent. Check your connection and try again.",
            error,
          );
        }
        try {
          const reply = await computer.api
            .post("/api/layout/edit", {
              json: { ...proof, coreId, version: expected, intent },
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
          // 请求已发出但未收到任何 HTTP 回执（断连、超时、连接重置）：归为结果未知，严禁自动重放。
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

  /** 布局被环境直接改过（例如重新运行后窗格改放新终端）时立刻重读，不等下一次轮询。 */
  function refresh() {
    void client.invalidateQueries({ queryKey });
  }

  return { layout, edit, refresh };
}

/** 布局流重连的间隔：先快后慢，最多 10 秒一次；推送断开时查询的兜底轮询继续跑。 */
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
 * 订阅一台电脑上多个 core 的布局变化（共用单条 `/api/layout/watch` 连接，保护本机浏览器 HTTP/1.1 6 连接池）：
 * - 单 core 时沿用 `{ coreId }` 请求体，兼容旧版 Companion；
 * - 多 core 时合并为 `{ coreIds }` 单流推送，按事件里的 `coreId` 写回各自缓存。
 */
export function useLayoutLiveBatch(
  client: EnvironmentClient | undefined,
  coreIds: readonly string[],
  /** 电脑离线或机器断线时为 false：不挂推送，恢复后重新挂上（SIGO-195 review A5）。 */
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
        const proof = await workbenchProof(client!, "layout-read", controller.signal);
        const payload =
          targets.length === 1 ? { ...proof, coreId: targets[0]! } : { ...proof, coreIds: targets };
        const response = await client!.api.post("/api/layout/watch", {
          json: payload,
          signal: controller.signal,
        });
        // 旧环境没有这条路由（404）或不支持文档通知（501）：直接退回查询自己的轮询，不再反复重连。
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
          // 只有真的收到快照才认为流可用；200 后立刻断掉的流仍按失败退避重连。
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
 * 订阅这台电脑上一个 core 的布局变化（SIGO-196）：先收到当前快照，之后外部客户端或另一端写入时
 * 即时写进布局缓存，不用等轮询。断线后自动重连并补读最新文档；旧版 Companion 没有这条路由回 404，
 * 有路由但环境没有文档通知回 501，都退回查询自己的轮询。
 */
export function useLayoutLive(
  client: EnvironmentClient | undefined,
  coreId: string,
  /** 电脑离线或机器断线时为 false：不挂推送，恢复后重新挂上（SIGO-195 review A5）。 */
  enabled = true,
) {
  const single = useLocalProjectionStreams();
  const streaming = enabled && (client?.target.via !== "local" || single);
  useLayoutLiveBatch(client, coreId ? [coreId] : [], enabled);
  /** 收到过至少一条推送快照：页面用它判断推送真的接上了（测试和折叠状态排查可见）。 */
  const live = useLayoutPushAvailable(client, coreId);
  // 停用的 core 不报告「推送已接上」；重新启用时等第一条快照再翻真。
  return streaming && live;
}
