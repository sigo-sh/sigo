import { randomUUID } from "node:crypto";
import { request, type IncomingMessage } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { accessSessionCookie } from "@sigo/access/server";
import {
  joinBytes,
  MAX_RESPONSE_CHUNK,
  openCompanionChannel,
  TunnelSocket,
  waitForTunnel,
} from "@sigo/relay-tunnel";
import {
  companionChallengeMessage,
  isRelayId,
  MAX_RELAY_LATENCY_MS,
  MAX_RELAY_REQUEST_BODY,
  MAX_TUNNEL_FRAME,
  MAX_TUNNELS,
  relayEnvironmentPath,
  relaySocketUrl,
  RELAY_CHALLENGE,
  RELAY_LATENCY,
  RELAY_IMAGE_STREAM_PATH,
  RELAY_PROOF,
  RELAY_PROTOCOL,
  RELAY_READY,
  RELAY_RECORDS_PATH,
  responseFrame,
  type TunnelRequest,
  type TunnelResponseHead,
  TUNNEL_HEARTBEAT_MS,
  TUNNEL_TIMEOUT_MS,
  tunnelFollowUpSchema,
  type TunnelFollowUp,
} from "@sigo/relay/contract";

import { bridgeRecords } from "./relay-records-bridge.ts";

interface Options {
  relay: URL;
  environmentId: string;
  identity: { publicKey: string; signingKey: CryptoKey };
  /**
   * Companion 的本机监听。`tunnelKey` 随每条转入请求放在 `X-Sigo-Tunnel` 头里：Companion 凭它把请求认作
   * 受信设备路径（会话与证明由 Access 核对），其余本机直连只认本机主人（ADR-0014）。
   */
  local: { port: number; imagePort: number; origin: URL; tunnelKey: string };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * 解析隧道里的请求。请求体超过上限时返回 `too_large`，由隧道回 413（与本机监听、桌面协议一致）；
 * 其余形状不对的请求抛错，直接关掉隧道。
 */
function readRequest(plaintext: Uint8Array<ArrayBuffer>): TunnelRequest | "too_large" {
  const raw: unknown = JSON.parse(decoder.decode(plaintext));
  if (
    typeof raw !== "object" ||
    !raw ||
    !("path" in raw) ||
    typeof raw.path !== "string" ||
    // 最多三段小写路径（如 `/api/account/link/status`、`/api/access/devices/revoke`）：本机主人专用端点也要能
    // 走到 Companion，由它按身份回 403 `owner_only`，而不是在隧道里直接断开。
    (raw.path !== RELAY_IMAGE_STREAM_PATH && !/^\/api\/[a-z]+(?:\/[a-z]+){0,2}$/.test(raw.path)) ||
    !("body" in raw) ||
    typeof raw.body !== "string" ||
    !("session" in raw) ||
    (raw.session !== null && typeof raw.session !== "string")
  )
    throw new Error("Invalid environment API request.");
  if (Buffer.byteLength(raw.body) > MAX_RELAY_REQUEST_BODY) return "too_large";
  return { path: raw.path, body: raw.body, session: raw.session };
}

/** 解析隧道里的后续请求（SIGO-189）：按 relay 契约校验，只认允许列表里的路径，形状或大小不对就抛错关隧道。 */
function readFollowUp(plaintext: Uint8Array<ArrayBuffer>): TunnelFollowUp {
  const followUp = tunnelFollowUpSchema.safeParse(JSON.parse(decoder.decode(plaintext)));
  if (!followUp.success) throw new Error("Invalid tunnel follow-up.");
  return followUp.data;
}

function requestLocalApi(
  local: Options["local"],
  { path, body }: Pick<TunnelRequest, "path" | "body">,
  cookie: string | undefined,
  signal: AbortSignal,
  screenTunnel?: string,
) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const call = request(
      {
        hostname: "127.0.0.1",
        port: local.port,
        method: "POST",
        path,
        signal,
        headers: {
          Host: local.origin.host,
          Origin: local.origin.origin,
          "X-Sigo-Tunnel": local.tunnelKey,
          ...(screenTunnel && { "X-Sigo-Screen-Tunnel": screenTunnel }),
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          ...(cookie && { Cookie: cookie }),
        },
      },
      resolve,
    );
    call.on("error", reject);
    call.end(body);
  });
}

/** 保持同一条本机 HTTP 请求，隧道断开会销毁请求和未完成的 core 上传。 */
function openLocalImageStream(
  local: Options["local"],
  cookie: string | undefined,
  signal: AbortSignal,
) {
  const call = request({
    hostname: "127.0.0.1",
    port: local.imagePort,
    method: "POST",
    path: RELAY_IMAGE_STREAM_PATH,
    signal,
    headers: {
      Host: local.origin.host,
      Origin: local.origin.origin,
      "X-Sigo-Tunnel": local.tunnelKey,
      "Content-Type": "application/x-ndjson",
      "Transfer-Encoding": "chunked",
      ...(cookie && { Cookie: cookie }),
    },
  });
  const reply = new Promise<IncomingMessage>((resolve, reject) => {
    call.once("response", resolve);
    call.on("error", reject);
  });
  call.flushHeaders();
  return {
    reply,
    async send(body: string) {
      // 最后一帧随 HTTP 请求体结束发送，响应仍继续读取。
      const command: unknown = JSON.parse(body);
      if (
        typeof command === "object" &&
        command !== null &&
        "kind" in command &&
        (command.kind === "finish" || command.kind === "cancel")
      ) {
        call.end(body + "\n");
        return false;
      }
      await new Promise<void>((resolve, reject) => {
        call.write(body + "\n", (error) => (error ? reject(error) : resolve()));
      });
      return true;
    },
  };
}

function encodeBase64Url(bytes: ArrayBuffer) {
  return Buffer.from(bytes).toString("base64url");
}

/** 用环境私钥应答中继的挑战（ECDSA P-256、SHA-256；WebCrypto 输出即 P1363）。 */
async function answerChallenge(
  environmentId: string,
  nonce: string,
  signingKey: CryptoKey,
): Promise<string> {
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    encoder.encode(companionChallengeMessage(environmentId, nonce)),
  );
  return RELAY_PROOF + encodeBase64Url(signature);
}

const HEARTBEAT_MS = 10_000;

function ignore() {
  // 占位：Promise 构造器会同步替换掉它。
}

/** 等中继确认挑战：resolve 于 `ready`，reject 于连接关闭。 */
function deferred() {
  let resolve: () => void = ignore;
  let reject: (reason: Error) => void = ignore;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/**
 * Companion 出站接入中继：环境私钥应答挑战证明身份（不再用共享 connector 密钥），之后按心跳上报往返时间，
 * 并为中继转来的每个隧道 id 开一条端到端加密的隧道。中继断开或重启后按退避自动重连。
 */
export async function runRelayConnector(options: Options, signal: AbortSignal): Promise<void> {
  const { relay, environmentId, identity, local } = options;
  const path = relayEnvironmentPath(environmentId);
  const accessCookie = accessSessionCookie(local.origin);
  const protocols = [RELAY_PROTOCOL];
  const registration = relaySocketUrl(relay, path + "/companion");
  registration.searchParams.set("key", identity.publicKey);
  let backoff = 500;

  async function serveTunnel(id: string, owner: AbortSignal) {
    const socket = new WebSocket(relaySocketUrl(relay, path + "/tunnel/" + id), protocols);
    const disconnected = new AbortController();
    socket.addEventListener("close", () => disconnected.abort(), {
      once: true,
    });
    const connected = AbortSignal.any([disconnected.signal, owner]);
    const tunnel = new TunnelSocket(socket, connected);
    const handshake = AbortSignal.any([connected, AbortSignal.timeout(TUNNEL_TIMEOUT_MS)]);
    try {
      await waitForTunnel(socket, handshake);
      const channel = await openCompanionChannel(environmentId, identity.signingKey);
      await tunnel.send(channel.greeting, handshake);
      const {
        request: plaintext,
        encrypt,
        open: openFollowUp,
      } = await channel.accept(await tunnel.read(handshake));

      let sending = Promise.resolve();
      function send(kind: number, content: Uint8Array<ArrayBuffer> = new Uint8Array()) {
        sending = sending.then(async () => {
          await tunnel.send(await encrypt(joinBytes(Uint8Array.of(kind), content)), connected);
        });
        return sending;
      }

      const apiRequest = readRequest(plaintext);
      if (apiRequest === "too_large") {
        const header: TunnelResponseHead = { status: 413, contentType: "application/json" };
        await send(responseFrame.headers, encoder.encode(JSON.stringify(header)));
        await send(
          responseFrame.data,
          encoder.encode(JSON.stringify({ error: "payload_too_large" })),
        );
        await send(responseFrame.end);
        return;
      }
      const cookie = accessCookie.forRequest(apiRequest.session);
      if (apiRequest.path === RELAY_RECORDS_PATH) {
        // 终端数据通道（SIGO-293）：接到本机数据通道 WebSocket，搬运记录直到任一头结束。
        const heartbeat = setInterval(() => {
          void send(responseFrame.heartbeat).catch(() => disconnected.abort());
        }, TUNNEL_HEARTBEAT_MS);
        try {
          await bridgeRecords({
            local,
            proof: apiRequest.body,
            cookie,
            signal: connected,
            send,
            followUps: (async function* () {
              while (!connected.aborted) yield await openFollowUp(await tunnel.read(connected));
            })(),
          });
        } finally {
          clearInterval(heartbeat);
        }
        return;
      }
      const screenTunnel = apiRequest.path === "/api/terminal/screen" ? randomUUID() : undefined;
      if (apiRequest.path === RELAY_IMAGE_STREAM_PATH) tunnel.limitPendingBytes(MAX_TUNNEL_FRAME);
      const image =
        apiRequest.path === RELAY_IMAGE_STREAM_PATH
          ? openLocalImageStream(local, cookie, connected)
          : undefined;
      const reply = await (image?.reply ??
        requestLocalApi(local, apiRequest, cookie, connected, screenTunnel));
      if (!reply.statusCode) throw new Error("Missing local response status.");
      const session = accessCookie.update(reply.headers["set-cookie"]?.[0]);
      const header: TunnelResponseHead = {
        status: reply.statusCode,
        contentType: reply.headers["content-type"] ?? "application/json",
        ...(session !== undefined && { session }),
      };
      await send(responseFrame.headers, encoder.encode(JSON.stringify(header)));

      // 后续请求（SIGO-189）：响应头之后浏览器在同一条隧道上发来的请求，按序转给本机接口、沿用这条隧道的会话，
      // 回复只看状态（失败就关隧道，浏览器按流中断处理）。没有后续请求的隧道在这里一直等到隧道关闭。
      const followUpCookie = accessCookie.forRequest(
        session === undefined ? apiRequest.session : session,
      );
      void (async () => {
        while (!connected.aborted) {
          const followUp = readFollowUp(await openFollowUp(await tunnel.read(connected)));
          if (image && followUp.path === RELAY_IMAGE_STREAM_PATH) {
            if (!(await image.send(followUp.body))) return;
            continue;
          }
          if (!screenTunnel || followUp.path !== "/api/terminal/screen/update")
            throw new Error("Unexpected tunnel follow-up.");
          const answer = await requestLocalApi(
            local,
            followUp,
            followUpCookie,
            connected,
            screenTunnel,
          );
          answer.resume();
          if (!answer.statusCode || answer.statusCode >= 400)
            throw new Error("Tunnel follow-up refused.");
        }
      })().catch(() => disconnected.abort());

      // 空闲时仍证明数据通道可达。所有帧共用顺序计数器。
      const heartbeat = setInterval(() => {
        void send(responseFrame.heartbeat).catch(() => disconnected.abort());
      }, TUNNEL_HEARTBEAT_MS);
      try {
        for await (const chunk of reply) {
          if (!Buffer.isBuffer(chunk)) throw new Error("Invalid local response.");
          for (let offset = 0; offset < chunk.length; offset += MAX_RESPONSE_CHUNK) {
            const bytes = Uint8Array.from(chunk.subarray(offset, offset + MAX_RESPONSE_CHUNK));
            await send(responseFrame.data, bytes);
          }
        }
      } finally {
        clearInterval(heartbeat);
      }
      await send(responseFrame.end);
    } finally {
      tunnel.close();
      disconnected.abort();
    }
  }

  while (!signal.aborted) {
    const socket = new WebSocket(registration, protocols);
    const disconnected = new AbortController();
    const connected = AbortSignal.any([disconnected.signal, signal]);
    const tunnels = new Set<string>();
    let ready = false;
    const accepted = deferred();
    let pingSentAt: number | undefined;
    let lastPong = Date.now();
    socket.addEventListener(
      "close",
      () => {
        disconnected.abort();
        accepted.reject(new Error("Relay closed the connection."));
      },
      { once: true },
    );
    socket.addEventListener("error", () => disconnected.abort(), {
      once: true,
    });
    socket.addEventListener("message", ({ data }) => {
      if (typeof data !== "string" || connected.aborted) return;
      if (!ready) {
        if (data.startsWith(RELAY_CHALLENGE))
          void answerChallenge(
            environmentId,
            data.slice(RELAY_CHALLENGE.length),
            identity.signingKey,
          )
            .then((proof) => socket.send(proof))
            .catch(() => disconnected.abort());
        else if (data === RELAY_READY) {
          ready = true;
          accepted.resolve();
        }
        return;
      }
      if (data === "pong") {
        lastPong = Date.now();
        if (pingSentAt !== undefined) {
          const latency = Math.min(
            Math.round(performance.now() - pingSentAt),
            MAX_RELAY_LATENCY_MS,
          );
          pingSentAt = undefined;
          socket.send(RELAY_LATENCY + latency);
        }
        return;
      }
      if (!isRelayId(data) || tunnels.has(data) || tunnels.size >= MAX_TUNNELS) return;
      tunnels.add(data);
      void serveTunnel(data, connected)
        .catch(() => undefined)
        .finally(() => tunnels.delete(data));
    });
    // 未等到 ready 就断开时 accepted 会 reject；先挂上处理，避免未处理的拒绝。
    accepted.promise.catch(() => undefined);
    try {
      const handshake = AbortSignal.any([connected, AbortSignal.timeout(TUNNEL_TIMEOUT_MS)]);
      await waitForTunnel(socket, handshake);
      await Promise.race([
        accepted.promise,
        new Promise<never>((_, reject) => {
          handshake.addEventListener("abort", () => reject(handshake.reason), { once: true });
        }),
      ]);
      backoff = 500;
      lastPong = Date.now();
      while (!connected.aborted) {
        if (Date.now() - lastPong > 3 * HEARTBEAT_MS || socket.readyState !== WebSocket.OPEN) break;
        pingSentAt = performance.now();
        socket.send("ping");
        await delay(HEARTBEAT_MS, undefined, { signal: connected });
      }
    } catch {
      // 中继重连独立于 Companion 的本地监听。
    } finally {
      disconnected.abort();
      socket.close();
    }
    await delay(backoff, undefined, { signal }).catch(() => undefined);
    backoff = Math.min(backoff * 2, 8000);
  }
}
