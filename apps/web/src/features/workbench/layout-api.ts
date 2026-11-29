import { repositoryProjectionSchema, type RepositoryProjection } from "@sigo/environment/contract";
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
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useEffect, useState } from "react";
import { z } from "zod";

import { workbenchProof, type EnvironmentClient } from "../environment/environment-api.ts";

/**
 * 布局读取的回复：布局快照，加上环境算出的各 Space 仓库投影（按 Space id 索引，ADR-0009）。
 * 没有接入仓库投影的环境（旧版 Companion）不带这一项，Space 行只显示名字。
 * `repositories` 在线上放宽成 unknown 后逐条校验：旧版 Companion 发的投影没有 commonDir/checkout
 * （SIGO-198），不能让一条旧投影把整份布局读取变成硬失败。`pendingRepositories` 是本轮算不出落点的
 * Space（终端已退出且 folder 不可用），侧栏据此暂不写回顺序。
 */
export const layoutViewSchema = layoutSnapshotSchema.extend({
  repositories: z.record(z.string(), z.unknown()).optional(),
  pendingRepositories: z.array(z.string()).optional(),
});

export interface LayoutView extends LayoutSnapshot {
  repositories?: Record<string, RepositoryProjection>;
  pendingRepositories?: string[];
}

/**
 * 解析布局读取的回复：布局本身必须合法；每条仓库投影单独校验，认不出的丢掉，只影响那一行的分支信息。
 * 旧版 Companion 的旧形状投影（没有 commonDir/checkout）按此丢弃，不会让改名、关闭等编辑不可用。
 */
export function parseLayoutView(reply: unknown): LayoutView {
  const { repositories: raw, pendingRepositories, ...snapshot } = layoutViewSchema.parse(reply);
  const repositories: Record<string, RepositoryProjection> = {};
  for (const [spaceId, value] of Object.entries(raw ?? {})) {
    const parsed = repositoryProjectionSchema.safeParse(value);
    if (parsed.success) repositories[spaceId] = parsed.data;
  }
  return {
    ...snapshot,
    ...(raw && { repositories }),
    ...(pendingRepositories && { pendingRepositories }),
  };
}

/**
 * 两份布局视图合并：较旧的版本不覆盖较新的。轮询请求可能先发出、推送先落地，旧响应回来时
 * 不能把已经更新的侧栏/标签栏退回去（ADR-0017「不闪回」）。推送快照不带仓库投影和待定落点时，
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
export function layoutQuery(client: EnvironmentClient | undefined, coreId: string) {
  return queryOptions({
    queryKey: ["layout", client?.target.environmentId ?? "", coreId],
    enabled: Boolean(client && coreId),
    retry: false,
    refetchInterval: 5000,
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
export function useLayout(computer: EnvironmentClient | undefined, coreId: string) {
  const client = useQueryClient();
  const query = layoutQuery(computer, coreId);
  const { queryKey } = query;
  const layout = useQuery(query);

  function publish(snapshot: LayoutSnapshot) {
    // 写入回执只带布局；仓库投影沿用上次读到的，等下次读取再刷新。
    client.setQueryData<LayoutView>(queryKey, (current) => mergeLayoutView(current, snapshot));
  }

  const edit = useMutation({
    mutationFn: async ({ intent, version }: { intent: LayoutIntent; version: number }) => {
      let expected = version;
      for (let attempt = 0; attempt < 5; attempt++) {
        if (!computer) throw new Error("Missing computer.");
        const proof = await workbenchProof(computer, "layout-edit");
        try {
          const reply = await computer.api
            .post("/api/layout/edit", {
              json: { ...proof, coreId, version: expected, intent },
            })
            .json();
          return layoutReceiptSchema.parse(reply);
        } catch (error) {
          if (!(error instanceof HTTPError) || error.response.status !== 409) throw error;
          const snapshot = layoutSnapshotSchema.parse(await error.response.json());
          expected = snapshot.version;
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

/**
 * 订阅这台电脑上一个 core 的布局变化（SIGO-196）：先收到当前快照，之后外部客户端或另一端写入时
 * 即时写进布局缓存，不用等轮询。断线后自动重连并补读最新文档；旧版 Companion 没有这条路由回 404，
 * 有路由但环境没有文档通知回 501，都退回查询自己的轮询。
 */
export function useLayoutLive(client: EnvironmentClient | undefined, coreId: string) {
  const queryClient = useQueryClient();
  /** 收到过至少一条推送快照：页面用它判断推送真的接上了（测试和折叠状态排查可见）。 */
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!client || !coreId) return;
    const queryKey = ["layout", client.target.environmentId, coreId] as const;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    function update(snapshot: LayoutSnapshot) {
      queryClient.setQueryData<LayoutView>(queryKey, (current) =>
        mergeLayoutView(current, snapshot),
      );
    }
    async function connect() {
      try {
        const proof = await workbenchProof(client!, "layout-read", controller.signal);
        const response = await client!.api.post("/api/layout/watch", {
          json: { ...proof, coreId },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) throw new Error("Layout watch unavailable.");
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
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
        let received = false;
        for await (const event of readLayoutEvents(chunks())) {
          // 只有真的收到快照才认为流可用；200 后立刻断掉的流仍按失败退避重连。
          if (!received) {
            received = true;
            attempt = 0;
            setLive(true);
          }
          update(event.snapshot);
        }
        throw new Error("Layout stream ended.");
      } catch {
        if (controller.signal.aborted) return;
        setLive(false);
      }
      const delay = Math.min(LIVE_RETRY_MIN_MS * 2 ** attempt, LIVE_RETRY_MAX_MS);
      attempt += 1;
      timer = setTimeout(() => void connect(), delay);
    }
    void connect();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [client, coreId, queryClient]);
  return live;
}
