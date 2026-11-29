import {
  expectOk,
  joinEnvironment,
  proveDevice,
  readJson,
  type DeviceSigner,
  type EnvironmentPost,
  type JoinOptions,
} from "@sigo/access/client";
import { type ProofPurpose } from "@sigo/access/contract";
import { issueLocalOwnerToken, readLocalCredential } from "@sigo/access/server";
import { AccountApi, AccountSessionExpired, GrantRefused } from "@sigo/accounts/client";
import { requestThroughRelay } from "@sigo/relay/client";
import { terminalDirectorySchema } from "@sigo/terminals/contract";
import { z } from "zod";

import { createDevice } from "../tests/environment-client.ts";

export interface Connection {
  post: EnvironmentPost;
  proof(purpose: ProofPurpose, signal: AbortSignal): Promise<object>;
}

export function relayClient(
  account: AccountApi,
  target: { environmentId: string; pin: string; webOrigin: string },
) {
  // Node 的 WebSocket 支持 headers，DOM 构造函数类型只声明了 protocols。
  const Socket = WebSocket as unknown as new (
    url: URL,
    options: { protocols: string[]; headers: Record<string, string> },
  ) => WebSocket;
  return async (device: DeviceSigner, signal: AbortSignal, requireGrant: boolean) => {
    const credential = await account.readAccountToken(signal);
    let session: string | null = null;
    const post: EnvironmentPost = async (path, body, requestSignal) => {
      const response = await requestThroughRelay(
        {
          service: account.service,
          environmentId: target.environmentId,
          pin: target.pin,
          credential,
          openSocket: (url, protocols) =>
            new Socket(url, { protocols, headers: { Origin: target.webOrigin } }),
        },
        { path, body: JSON.stringify(body), session },
        requestSignal,
      );
      if (response.head.session !== undefined) session = response.head.session;
      return {
        status: response.head.status,
        chunks: () => response.body,
        discard: async () => response.close(),
      };
    };
    let requestedGrant = false;
    const options: JoinOptions = {
      sha256: async (bytes) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))),
      async issueGrant(key, grantSignal) {
        if (!requireGrant) throw new Error("凭同一设备钥重连时意外需要 grant。");
        requestedGrant = true;
        return account.requestBootstrapGrant(target.environmentId, key, grantSignal);
      },
      refusesGrant: (error) =>
        error instanceof GrantRefused || error instanceof AccountSessionExpired,
      pin: async () => target.pin,
      label: { name: "Sigo relay benchmark", kind: "computer" },
    };
    await joinEnvironment(post, device, signal, options);
    if (requireGrant && !requestedGrant) throw new Error("首次接入未经过 grant。");
    return {
      post,
      proof: (purpose, proofSignal) => proveDevice(post, device, purpose, proofSignal),
    } satisfies Connection;
  };
}

export async function loopbackClient(
  origin: string,
  directory: string,
  signal: AbortSignal,
): Promise<Connection> {
  const credential = readLocalCredential(directory);
  if (!credential) throw new Error("隔离 Companion 缺少本机凭据。");
  const session = await fetch(new URL("/api/local/session", origin), {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ token: issueLocalOwnerToken(credential) }),
    signal,
  });
  const cookie = session.headers.getSetCookie()[0]?.split(";")[0];
  await session.body?.cancel();
  if (!session.ok || !cookie) throw new Error(`本机会话兑换失败（HTTP ${session.status}）。`);
  return {
    proof: async () => ({}),
    post: async (path, body, requestSignal) => {
      const response = await fetch(new URL(path, origin), {
        method: "POST",
        headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: requestSignal,
      });
      return {
        status: response.status,
        async *chunks() {
          if (!response.body) return;
          const reader = response.body.getReader();
          try {
            while (true) {
              const next = await reader.read();
              if (next.done) return;
              yield next.value;
            }
          } finally {
            try {
              await reader.cancel();
            } finally {
              reader.releaseLock();
            }
          }
        },
        discard: async () => response.body?.cancel(),
      };
    },
  };
}

export const newDevice = createDevice;

export const probeNameSchema = z.string().regex(/^sigo-bench-[0-9a-f]{12}$/);

export async function findProbe(connection: Connection, name: string, signal: AbortSignal) {
  const proof = await connection.proof("directory", signal);
  const directory = terminalDirectorySchema.parse(
    await readJson(await expectOk(await connection.post("/api/terminals", proof, signal))),
  );
  const matches = directory.cores.flatMap(({ coreId, terminals }) =>
    terminals
      .filter((terminal) => terminal.state === "live" && terminal.name === name)
      .map(({ address }) => ({ coreId, address, environmentId: directory.environmentId })),
  );
  if (matches.length !== 1 || !matches[0]) throw new Error(`需要唯一的运行中基准探针：${name}`);
  return matches[0];
}
