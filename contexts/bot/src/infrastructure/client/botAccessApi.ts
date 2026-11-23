// `GET /me`（apps/bot，SIGLA-1653）：Bot tab 进入判定的服务端那半——全局暂停 / 所有者摘要（SIGLA-1664 起带停用 /
// 休眠的硬删时刻）。
// 线上形状由 `@sigla/bot/contract` 的 `meEndpoint` 派生（SIG-228）。
// 401 = users 会话失效（撤销 / 30 天到期），单列成一个结果交给调用方清 token；其余非 2xx 与坏形状一律抛，
// 由界面出「重试」，不伪装成「维护中」。
import { HTTPError } from "ky";

import { chatKeyFailure, type KeyFailure } from "@sigla/agent-tooling";
import type { EndpointResult } from "@sigla/contract-kit";

import { meEndpoint, type stopOwnerEndpoint } from "../../contract/accountEndpoints";
import type { OwnerStatus } from "../../domain/value-objects/enums";
import { botContractClient } from "./botContract";

/** 所有者摘要（`/me` 与 `/owner/*` 同一形状）。 */
export interface BotOwnerSummary {
  readonly ownerStatus: OwnerStatus;
  /** 已停用 / 休眠：到这一刻硬删全部 Bot 数据（SIGLA-1664）；活跃 = null。 */
  readonly purgeAt: string | null;
  /**
   * 失效且被模型槽引用的自带 key（ADR-0241 §2）：null = 托管模型（没有凭证，或凭证留着但已切回托管，SIGLA-1948）；空 = 都正常。
   * 留着不用的 key 失效不算暂停。
   */
  readonly keyFailures: readonly KeyFailure[] | null;
}

export type BotAccess =
  | ({ readonly status: "ok" } & BotOwnerSummary)
  | { readonly status: "paused" }
  | { readonly status: "session_invalid" };

/** `useBotAccess` 的结果里取失效的 key（托管 = null）；还没拿到 / 失败 / 非 ok 态 = undefined（不知道）。 */
export function ownerKeyFailures(
  access: BotAccess | "error" | undefined,
): readonly KeyFailure[] | null | undefined {
  return typeof access === "object" && access.status === "ok" ? access.keyFailures : undefined;
}

/**
 * 能不能启用模板（模型接入可用，ADR-0239 §1 / SIGLA-1949）：托管（keyFailures = null）恒可——额度耗尽由服务端 422 回
 * `ALLOWANCE_EXHAUSTED`；自带 key 要对话槽可用。还没拿到 / 失败 / 非 ok 态 = undefined（不知道）。
 */
export function templatesUsable(access: BotAccess | "error" | undefined): boolean | undefined {
  const failures = ownerKeyFailures(access);
  if (failures === undefined) return undefined;
  return failures === null || chatKeyFailure(failures) === null;
}

type MeWire = EndpointResult<typeof meEndpoint>;
type OwnerWire = EndpointResult<typeof stopOwnerEndpoint>["owner"];

/** 线上的所有者摘要 → 两壳用的摘要（`status` 在这里叫 `ownerStatus`，与 Bot tab 的 `status` 不撞名）。 */
export function ownerSummaryOf(owner: OwnerWire): BotOwnerSummary {
  return { ownerStatus: owner.status, purgeAt: owner.purgeAt, keyFailures: owner.keyFailures };
}

function accessOf(body: MeWire): BotAccess {
  return body.status === "paused"
    ? { status: "paused" }
    : { status: "ok", ...ownerSummaryOf(body.owner) };
}

/**
 * `/me` 的线上形状 → 进入判定（按 `meEndpoint` 的响应 schema 解析；首页快照存的也是线上形状，走同一份解析）。坏形状抛。
 */
export function decodeBotAccess(body: unknown): BotAccess {
  return accessOf(meEndpoint.response.parse(body));
}

export async function fetchBotAccess(origin: string, accessToken: string): Promise<BotAccess> {
  try {
    return accessOf(
      await botContractClient(origin, accessToken, { meEndpoint }, 10_000).meEndpoint(),
    );
  } catch (error) {
    if (error instanceof HTTPError && error.response.status === 401)
      return { status: "session_invalid" };
    throw error;
  }
}
