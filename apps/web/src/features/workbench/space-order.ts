import {
  layoutReceiptSchema,
  layoutSnapshotSchema,
  type LayoutSnapshot,
} from "@sigo/layout/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useEffect, useRef, useState } from "react";

import { workbenchProof, type EnvironmentClient } from "../environment/environment-api.ts";
import { mergeLayoutView, type LayoutView } from "./layout-api.ts";

// 把侧栏按检出归组后的 Space 顺序写回共享布局（SIGO-198，ADR-0019）：Herdr App 用 space.move 收敛到同一顺序，
// Sigo 一次写完整顺序（reorder-spaces）。只在文档顺序和归组结果不一致时写，同一个版本不连续重试，
// 避免两端往返改写；写失败（离线、会话失效）后短暂退避再试同一版本（SIGO-198 review J2）。

export interface SpaceOrderTarget {
  coreId: string;
  /** 读到这份布局时的文档版本。 */
  version: number;
  /** 文档现在的 Space 顺序。 */
  current: readonly string[];
  /** 归组后的目标顺序。 */
  order: readonly string[];
  /** 所有 Space 的落点都已知：落点未知时本帧不写，免得按不完整归组改写共享顺序。 */
  complete: boolean;
}

/** 写失败后等多久再试同一版本；够长到不会打爆离线环境，又能跟上重新连上。 */
const RETRY_MS = 2000;

function sameOrder(current: readonly string[], order: readonly string[]): boolean {
  return current.length === order.length && current.every((id, index) => id === order[index]);
}

/**
 * 观察每个 core 的布局：文档顺序和归组结果不同、且这个版本还没试过时，写入一次完整顺序。
 * 写入遇到 409 用最新快照重放同一个顺序；另一端刚增删 Space 时服务器按过期处理，不写，等下一次读到再算。
 * 请求失败清掉「这个版本试过」的记录并退避重试，恢复在线后不用等版本变化也能补写。
 */
export function useSpaceOrdering(
  client: EnvironmentClient | undefined,
  targets: readonly SpaceOrderTarget[],
) {
  const queryClient = useQueryClient();
  /** coreId → 已经试过的「版本 + 顺序」；同版本同一顺序不连续重发。 */
  const tried = useRef(new Map<string, string>());
  /** coreId → 下次允许重试的时间（失败退避）。 */
  const retryAt = useRef(new Map<string, number>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  const { mutate } = useMutation({
    mutationFn: async ({
      coreId,
      version,
      order,
    }: {
      coreId: string;
      version: number;
      order: readonly string[];
    }) => {
      if (!client) throw new Error("Missing computer.");
      let expected = version;
      for (let attempt = 0; attempt < 5; attempt++) {
        const proof = await workbenchProof(client, "layout-edit");
        try {
          const reply = await client.api
            .post("/api/layout/edit", {
              json: {
                ...proof,
                coreId,
                version: expected,
                intent: { kind: "reorder-spaces", order },
              },
            })
            .json();
          return { coreId, receipt: layoutReceiptSchema.parse(reply) };
        } catch (error) {
          if (!(error instanceof HTTPError) || error.response.status !== 409) throw error;
          const snapshot: LayoutSnapshot = layoutSnapshotSchema.parse(await error.response.json());
          expected = snapshot.version;
        }
      }
      throw new Error("Layout kept changing.");
    },
    onSuccess: ({ coreId, receipt }) => {
      retryAt.current.delete(coreId);
      const environmentId = client?.target.environmentId ?? "";
      queryClient.setQueryData<LayoutView>(["layout", environmentId, coreId], (current) =>
        mergeLayoutView(current, receipt.snapshot),
      );
    },
    onError: (_error, { coreId }) => {
      // 失败不记成「这个版本试过了」：退避后同一版本还会再试一次。
      tried.current.delete(coreId);
      retryAt.current.set(coreId, Date.now() + RETRY_MS);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setRetryTick((tick) => tick + 1), RETRY_MS);
    },
  });

  useEffect(() => {
    if (!client) return;
    const now = Date.now();
    for (const target of targets) {
      if (!target.complete || sameOrder(target.current, target.order)) continue;
      if (now < (retryAt.current.get(target.coreId) ?? 0)) continue;
      const key = `${target.version}\u0000${target.order.join("\u0000")}`;
      if (tried.current.get(target.coreId) === key) continue;
      tried.current.set(target.coreId, key);
      mutate({ coreId: target.coreId, version: target.version, order: target.order });
    }
  }, [client, targets, mutate, retryTick]);
}
