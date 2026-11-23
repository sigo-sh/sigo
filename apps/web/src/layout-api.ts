import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  layoutReceiptSchema,
  layoutSnapshotSchema,
  type LayoutIntent,
  type LayoutSnapshot,
} from "@herdbeat/layout/contract";
import { HTTPError } from "ky";
import { api, workbenchProof } from "./environment-api.js";

export function useLayout(environmentId: string, coreId: string) {
  const client = useQueryClient();
  const queryKey = ["layout", environmentId, coreId];

  const layout = useQuery({
    queryKey,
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

  function publish(snapshot: LayoutSnapshot) {
    client.setQueryData<LayoutSnapshot>(queryKey, (current) =>
      current && current.version > snapshot.version ? current : snapshot,
    );
  }

  const edit = useMutation({
    mutationFn: async ({
      intent,
      version,
    }: {
      intent: LayoutIntent;
      version: number;
    }) => {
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
          if (!(error instanceof HTTPError) || error.response.status !== 409)
            throw error;
          const snapshot = layoutSnapshotSchema.parse(
            await error.response.json(),
          );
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
