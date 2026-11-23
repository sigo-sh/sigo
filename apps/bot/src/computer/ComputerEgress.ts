import { WorkerEntrypoint } from "cloudflare:workers";

import {
  CONNECTOR_PROXY_EXEC_HEADER,
  CONNECTOR_PROXY_HOST,
  CONNECTOR_PROXY_MAX_BODY_BYTES,
  connectorProxyFailure,
} from "@sigla/connectors/server";
import {
  computerEgressBytesOpsOf,
  computerEgressCostOf,
  computerEgressDenialMessage,
  computerEgressDeniedOpsOf,
  decideComputerEgress,
  type ComputerEgressBucket,
  type ComputerEgressDenyReason,
  type ComputerEgressTake,
} from "@sigla/execution-target/server";

import type { Env } from "../bindings";
import { readComputerEgressPolicy } from "../platform/botConfig";

export interface ComputerEgressProps {
  readonly ownerId: string;
}

/** 放行请求的请求体上限：白名单里唯一的写方法是 HL `POST /info`，请求体只有几百字节。 */
const MAX_BODY_BYTES = 65_536;

/**
 * 云电脑出网 Worker 入口（ADR-0256 §1–§3、§7，SIGLA-2198）：容器 `enableInternet: false`，`BotComputer` 起机时用
 * `interceptOutboundHttps("*")` + `interceptAllOutboundHttp()` 把全部 HTTP(S) 出网交给它（SIGLA-2158 FINDINGS §5）。props 带所有者 id
 *（`ctx.exports.ComputerEgress({ props })`，容器自己改不了）。
 *
 * 每个请求：现读 KV 策略（读失败 fail-closed 全拒）→ 判定（拒绝清单 → 白名单）→ 放行才读请求体 → 所有者的 `BotComputer` 扣
 * (所有者, host) 令牌桶 → 原样转上游：
 * - `redirect: "manual"`：重定向交回容器里的客户端去跟，下一跳再过一次本入口——Worker 自己跟会把白名单外的落点带出去；
 * - 剥掉 `Host`：上游只按判定过的 URL 走，不留 Host 与 URL 不一致的口子；
 * - 零凭据注入（ADR-0256 §6）：不加任何 header。
 * 被拒回 403（限流 429 + `Retry-After`）+ 说明正文；日志只记 `user_id` / 原因 / host，不记 path / query（ADR-0258）。
 */
export class ComputerEgress extends WorkerEntrypoint<Env, ComputerEgressProps> {
  override async fetch(request: Request): Promise<Response> {
    const ownerId = this.ctx.props.ownerId;
    const method = request.method.toUpperCase();
    // 连接代理（ADR-0300 §2，SIGLA-2407）：内部 host 先于白名单判，转所有者 DO 的代理入口；不出网、不扣出网令牌桶（代理调用另有每 exec
    // 上限与 connector 自己的令牌桶 / 每日上限）。
    if (isConnectorProxyHost(request.url)) return this.connectorProxy(ownerId, method, request);
    const policy = await readComputerEgressPolicy(this.env.BOT_CONFIG);
    const decision = decideComputerEgress(policy, { method, url: request.url });
    // 判定放行时策略必非 null、桶必在（`computerEgressPolicyOf` 已校验白名单引用的桶都存在）；兜底仍 fail-closed。
    const bucket = decision.kind === "allow" ? policy?.buckets[decision.bucket] : undefined;
    if (decision.kind === "deny" || bucket === undefined) {
      return deny(
        ownerId,
        decision.host,
        decision.kind === "deny" ? decision.reason : "config_unavailable",
      );
    }

    let body: ArrayBuffer | null = null;
    if (method !== "GET" && method !== "HEAD") {
      body = await request.arrayBuffer();
      if (body.byteLength > MAX_BODY_BYTES) {
        return new Response("Sigla computer egress: request body too large.\n", { status: 413 });
      }
    }

    const take = await this.env.COMPUTER.getByName(ownerId).takeEgressTokens({
      host: decision.host,
      bucket,
      cost: computerEgressCostOf(bucket, hlInfoTypeOf(body)),
    });
    if (!take.allowed) return deny(ownerId, decision.host, "rate_limited", take.retryAfterSec);

    const headers = new Headers(request.headers);
    headers.delete("Host");
    try {
      const response = await fetch(request.url, { method, headers, body, redirect: "manual" });
      return countedResponse(response, ownerId);
    } catch {
      return new Response("Sigla computer egress: upstream unreachable.\n", { status: 502 });
    }
  }

  /** 读 exec id 与请求体（≤ 64 KB、JSON），交给所有者 DO；DO 回什么照原样回给脚本。日志只记事件名与所有者（ADR-0258）。 */
  private async connectorProxy(
    ownerId: string,
    method: string,
    request: Request,
  ): Promise<Response> {
    let body: unknown = null;
    if (method === "POST") {
      const raw = await request.arrayBuffer();
      if (raw.byteLength > CONNECTOR_PROXY_MAX_BODY_BYTES) {
        const failed = connectorProxyFailure("invalid_input", "Request body too large.");
        return proxyJson(failed.status, failed.body);
      }
      try {
        body = raw.byteLength === 0 ? {} : (JSON.parse(new TextDecoder().decode(raw)) as unknown);
      } catch {
        const failed = connectorProxyFailure("invalid_input");
        return proxyJson(failed.status, failed.body);
      }
    }
    try {
      const response = await this.env.BOT_OWNER.getByName(ownerId)
        .connectors()
        .proxyConnectorCall({
          execId: request.headers.get(CONNECTOR_PROXY_EXEC_HEADER),
          method,
          path: new URL(request.url).pathname,
          body,
        });
      return new Response(response.json, {
        status: response.status,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    } catch {
      console.error(JSON.stringify({ event: "computer_connector_proxy_failed", user_id: ownerId }));
      return proxyJson(502, { error: "internal", message: "The connector proxy is unavailable." });
    }
  }
}

/** 请求打的是连接代理的内部 host 吗（只认这个主机名本身，http / https 都算）。 */
function isConnectorProxyHost(url: string): boolean {
  try {
    return new URL(url).hostname === CONNECTOR_PROXY_HOST;
  } catch {
    return false;
  }
}

/** 代理响应：一律 JSON，不缓存。 */
function proxyJson(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** `BotComputer.takeEgressTokens` 的入参：host 即桶键（DO 按所有者命名）。 */
export interface ComputerEgressTakeRequest {
  readonly host: string;
  readonly bucket: ComputerEgressBucket;
  readonly cost: number;
}

export type ComputerEgressTakeResult = Pick<ComputerEgressTake, "allowed"> & {
  readonly retryAfterSec?: number;
};

function deny(
  ownerId: string,
  host: string,
  reason: ComputerEgressDenyReason,
  retryAfterSec?: number,
): Response {
  // 运营元数据（SIGLA-2207，ADR-0258 §4）：只记 host 与原因码，不记 path / query。
  console.warn(
    JSON.stringify({
      event: "computer_egress_denied",
      user_id: ownerId,
      ...computerEgressDeniedOpsOf(host, reason),
    }),
  );
  const rateLimited = reason === "rate_limited";
  const headers = new Headers({ "Content-Type": "text/plain; charset=utf-8" });
  if (rateLimited && retryAfterSec !== undefined) headers.set("Retry-After", String(retryAfterSec));
  return new Response(computerEgressDenialMessage(reason, host), {
    status: rateLimited ? 429 : 403,
    headers,
  });
}

/**
 * 放行的出网响应：字节过一层计数器，读完记一条 `computer_egress`（运营元数据，ADR-0258 §4 的出网字节数）。流被中途取消
 * 就不记——拿不到完整字节数，宁缺勿错。
 */
function countedResponse(response: Response, ownerId: string): Response {
  const body = response.body;
  if (body === null) return response;
  let bytes = 0;
  const counted = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      flush() {
        // eslint-disable-next-line no-console -- 运营元数据是正常事件（出网字节数），不是告警。
        console.log(
          JSON.stringify({
            event: "computer_egress",
            user_id: ownerId,
            ...computerEgressBytesOpsOf(bytes),
          }),
        );
      },
    }),
  );
  return new Response(counted, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** HL `/info` 请求体里的 `type`（按官方 weight 扣令牌）；不是 `{ type: string }` 就按读不出处理（按 weight 20 计）。 */
function hlInfoTypeOf(body: ArrayBuffer | null): string | null {
  if (body === null || body.byteLength === 0) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
    if (typeof parsed !== "object" || parsed === null || !("type" in parsed)) return null;
    return typeof parsed.type === "string" ? parsed.type : null;
  } catch {
    return null;
  }
}
