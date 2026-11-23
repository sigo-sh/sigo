import { describe, expect, it } from "vitest";

import { contractProblems, type AnyEndpoint, type AnySocket } from "@sigla/contract-kit";

import * as contract from "./index";

/** 契约门导出的全部描述符（social 没有跨 Worker RPC：只有端点与 WS）。 */
function descriptors(): Record<string, AnyEndpoint | AnySocket> {
  const all: Record<string, AnyEndpoint | AnySocket> = {};
  for (const [name, value] of Object.entries(contract as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null || !("kind" in value)) continue;
    if (value.kind === "endpoint" || value.kind === "socket")
      all[name] = value as AnyEndpoint | AnySocket;
  }
  return all;
}

describe("social 契约（ADR-0319 §1）", () => {
  it("每个描述符都有样例，且样例合自己的 schema", () => {
    const all = descriptors();
    expect(Object.keys(all).length).toBeGreaterThan(60);
    expect(contractProblems(all)).toEqual([]);
  });

  it("全部路径在 /api/social/v1 下（ADR-0319 §3），端点身份不重复", () => {
    const ids = new Set<string>();
    for (const descriptor of Object.values(descriptors())) {
      expect(
        descriptor.path.startsWith("/api/social/v1/") ||
          descriptor.path === "/api/social/v1/groups",
      ).toBe(true);
      const id =
        descriptor.kind === "endpoint"
          ? `${descriptor.method} ${descriptor.path}`
          : `WS ${descriptor.path}`;
      expect(ids.has(id)).toBe(false);
      ids.add(id);
    }
  });

  it("WS RPC 结果帧的 result 合各方法的结果 schema（样例里的成功结果逐条对上）", () => {
    const sockets = [
      [contract.dmConversationSocket, contract.dmRpcResults],
      [contract.inboxSocket, contract.inboxRpcResults],
      [contract.groupChannelSocket, contract.groupRpcResults],
    ] as const;
    for (const [socket, results] of sockets)
      for (const example of socket.examples) {
        const methods = new Map<string, string>();
        for (const message of example.clientMessages as readonly { id: string; method: string }[])
          methods.set(message.id, message.method);
        for (const frame of example.serverMessages as readonly Record<string, unknown>[]) {
          if (frame["ok"] !== true) continue;
          const method = methods.get(String(frame["id"]));
          if (method === undefined) continue;
          const schema = (
            results as Record<string, { safeParse: (value: unknown) => { success: boolean } }>
          )[method];
          expect(schema?.safeParse(frame["result"]).success, `${socket.path} ${method}`).toBe(true);
        }
      }
  });

  it("客户端帧严格：多余字段、未知方法拒收；服务端帧宽进：未知字段剥掉、未知 type 也解析得过", () => {
    const send = {
      type: contract.GROUP_RPC_FRAME,
      id: "1",
      method: "watch",
      params: { channelId: "c" },
    };
    expect(contract.groupClientFrameSchema.safeParse(send).success).toBe(true);
    expect(contract.groupClientFrameSchema.safeParse({ ...send, extra: 1 }).success).toBe(false);
    expect(
      contract.groupClientFrameSchema.safeParse({ ...send, params: { channelId: "c", x: 1 } })
        .success,
    ).toBe(false);
    expect(contract.groupClientFrameSchema.safeParse({ ...send, method: "nuke" }).success).toBe(
      false,
    );
    expect(
      contract.inboxServerFrameSchema.parse({ type: "sigla_inbox_added_later", x: 1 }),
    ).toEqual({
      type: "sigla_inbox_added_later",
    });
    expect(
      contract.groupOnlineFrameSchema.parse({
        type: contract.GROUP_ONLINE_FRAME,
        online: 3,
        later: true,
      }),
    ).toEqual({ type: contract.GROUP_ONLINE_FRAME, online: 3 });
  });
});
