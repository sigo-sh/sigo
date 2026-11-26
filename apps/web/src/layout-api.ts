import {
  layoutReceiptSchema,
  layoutSnapshotSchema,
  type LayoutIntent,
  type LayoutSnapshot,
} from "@sigo/layout/contract";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";

import { api, workbenchProof } from "./environment-api.ts";

/** 一个 core 的布局查询；侧栏按电脑汇总多个 core 时用 useQueries 共用同一份缓存。 */
export function layoutQuery(environmentId: string, coreId: string) {
  return queryOptions({
    queryKey: ["layout", environmentId, coreId],
    retry: false,
    refetchInterval: 3000,
    queryFn: async ({ signal }) => {
      const proof = await workbenchProof("layout-read", signal);
      const reply = await api
        .post("/api/layout", {
          json: { ...proof, coreId },
          signal,
        })
        .json();
      return layoutSnapshotSchema.parse(reply);
    },
  });
}

export function useLayout(environmentId: string, coreId: string) {
  const client = useQueryClient();
  const query = layoutQuery(environmentId, coreId);
  const { queryKey } = query;
  const layout = useQuery(query);

  function publish(snapshot: LayoutSnapshot) {
    client.setQueryData<LayoutSnapshot>(queryKey, (current) =>
      current && current.version > snapshot.version ? current : snapshot,
    );
  }

  const edit = useMutation({
    mutationFn: async ({ intent, version }: { intent: LayoutIntent; version: number }) => {
      let expected = version;
      for (let attempt = 0; attempt < 5; attempt++) {
        const proof = await workbenchProof("layout-edit");
        try {
          const reply = await api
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

  return { layout, edit };
}
