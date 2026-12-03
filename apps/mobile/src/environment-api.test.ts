import type { InboxEntryIdentity } from "@sigo/terminals/contract";
import { describe, expect, it } from "vitest";

import { markInboxEntry, replyInboxRequest } from "./environment-api.ts";
import {
  InboxConnectionChanged,
  type EnvironmentConnection,
  type EnvironmentReply,
} from "./environment/connection.ts";

const request = {
  reference: { environmentId: "env", coreId: "core", address: "t1" },
  createdAt: 1,
  turn: 1,
  blockedAt: 2,
};

const entry: InboxEntryIdentity = { ...request, state: "blocked", since: request.blockedAt };

function response(status: number, body: object): EnvironmentReply {
  return {
    status,
    async *chunks() {
      yield new TextEncoder().encode(JSON.stringify(body));
    },
    async discard() {},
  };
}

describe("Inbox 写入只在发起时的连接上发送", () => {
  const actions = {
    快捷回复: {
      path: "/api/inbox/reply",
      run: (environment: EnvironmentConnection, canSend: () => boolean) =>
        replyInboxRequest(
          environment,
          request,
          { kind: "key", key: "1" },
          new AbortController().signal,
          canSend,
        ),
    },
    标记: {
      path: "/api/inbox/mark",
      run: (environment: EnvironmentConnection, canSend: () => boolean) =>
        markInboxEntry(environment, entry, "read", new AbortController().signal, canSend),
    },
  };
  for (const [label, { path, run }] of Object.entries(actions)) {
    it.each([
      { during: "签名", expected: [] },
      { during: "401 后重新接入", expected: [path] },
      { during: "中继握手", expected: [] },
      { during: "同一连接上的 401 重试", expected: [path, path] },
    ])(`${label}在$during 时只向原连接发送`, async ({ during, expected }) => {
      const started = Symbol();
      let connection = started;
      const reconnect = () => {
        connection = Symbol();
      };
      const dispatched: string[] = [];
      const environment: EnvironmentConnection = {
        id: "env",
        device: async () => ({
          key: { kty: "EC", crv: "P-256", x: "x", y: "y" },
          sign: async () => {
            if (during === "签名") reconnect();
            return new Uint8Array(64);
          },
        }),
        post: async (endpoint, _body, _signal, beforeSend) => {
          if (endpoint === "/api/challenge") return response(200, { challenge: "a".repeat(43) });
          if (during === "中继握手") reconnect();
          beforeSend?.();
          dispatched.push(endpoint);
          return dispatched.length === 1 && during !== "签名"
            ? response(401, {})
            : response(200, { status: "sent", agent: null });
        },
        lease: () => ({ post: environment.post }),
        join: async () => {
          if (during === "401 后重新接入") reconnect();
        },
      };
      const completed = await run(environment, () => connection === started).then(
        () => true,
        (error: unknown) => {
          if (error instanceof InboxConnectionChanged) return false;
          throw error;
        },
      );
      expect(completed).toBe(during === "同一连接上的 401 重试");
      expect(dispatched).toEqual(expected);
    });
  }
});
