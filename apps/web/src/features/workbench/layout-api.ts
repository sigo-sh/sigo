import { repositoryProjectionSchema } from "@sigo/environment/contract";
import {
  layoutReceiptSchema,
  layoutSnapshotSchema,
  type LayoutIntent,
  type LayoutSnapshot,
} from "@sigo/layout/contract";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { z } from "zod";

import { workbenchProof, type EnvironmentClient } from "../environment/environment-api.ts";

/**
 * 布局读取的回复：布局快照，加上环境算出的各 Space 仓库投影（按 Space id 索引，ADR-0009）。
 * 没有接入仓库投影的环境（旧版 Companion）不带这一项，Space 行只显示名字。
 */
export const layoutViewSchema = layoutSnapshotSchema.extend({
  repositories: z.record(z.string(), repositoryProjectionSchema).optional(),
});
export type LayoutView = z.infer<typeof layoutViewSchema>;

/**
 * 一台电脑上一个 core 的布局查询；侧栏按电脑汇总多个 core、多台电脑时用 useQueries 共用同一份缓存。
 * 还没选出电脑或 core（弹窗没有落点）时不请求，免得每 3 秒拿空 coreId 打一次环境。
 */
export function layoutQuery(client: EnvironmentClient | undefined, coreId: string) {
  return queryOptions({
    queryKey: ["layout", client?.target.environmentId ?? "", coreId],
    enabled: Boolean(client && coreId),
    retry: false,
    refetchInterval: 3000,
    queryFn: async ({ signal }) => {
      if (!client) throw new Error("Missing computer.");
      const proof = await workbenchProof(client, "layout-read", signal);
      const reply = await client.api
        .post("/api/layout", {
          json: { ...proof, coreId },
          signal,
        })
        .json();
      return layoutViewSchema.parse(reply);
    },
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
    client.setQueryData<LayoutView>(queryKey, (current) =>
      current && current.version > snapshot.version
        ? current
        : { ...snapshot, ...(current?.repositories && { repositories: current.repositories }) },
    );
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
