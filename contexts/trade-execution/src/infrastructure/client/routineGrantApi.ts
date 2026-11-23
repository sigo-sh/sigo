// `apps/execution` 的 Routine 交易授权端点（SIG-91，ADR-0320 §7）：`PUT /routine-grants/:routineId { budgetUsd }` 开 / 改预算（开与调高只在手机会话，
// 非手机回 403 `PHONE_REQUIRED`）、`POST /routine-grants/:routineId/close` 关（三端都行）。授权现值由 bot 的 Routine 视图带回，这里只写。
import ky, { HTTPError } from "ky";

import { isRecord } from "@sigla/shared-kernel/server";

import { API_BASE } from "../../contract/base";

export type RoutineGrantFailure =
  | "session_invalid"
  /** 开 / 调高只在手机会话。 */
  | "phone_required"
  /** 预算越界 / 形状不对。 */
  | "invalid_budget"
  | "unknown";

export class RoutineGrantError extends Error {
  readonly failure: RoutineGrantFailure;

  constructor(failure: RoutineGrantFailure) {
    super(`Routine trade grant request failed: ${failure}`);
    this.name = "RoutineGrantError";
    this.failure = failure;
  }
}

const TIMEOUT_MS = 15_000;

async function failureOf(error: unknown): Promise<RoutineGrantError> {
  if (!(error instanceof HTTPError)) return new RoutineGrantError("unknown");
  if (error.response.status === 401) return new RoutineGrantError("session_invalid");
  const body: unknown = await error.response.json().catch(() => null);
  if (isRecord(body) && body["error"] === "PHONE_REQUIRED")
    return new RoutineGrantError("phone_required");
  if (isRecord(body) && body["error"] === "INVALID_BUDGET")
    return new RoutineGrantError("invalid_budget");
  return new RoutineGrantError("unknown");
}

async function send(
  url: string,
  accessToken: string,
  init: { readonly method: "PUT" | "POST"; readonly json?: unknown },
): Promise<void> {
  try {
    await ky(url, {
      method: init.method,
      headers: { authorization: `Bearer ${accessToken}` },
      ...(init.json === undefined ? {} : { json: init.json }),
      timeout: TIMEOUT_MS,
      retry: 0,
    });
  } catch (error) {
    throw await failureOf(error);
  }
}

/** 开 / 改预算（`budgetUsd` 是十进制串）。 */
export function openRoutineGrant(
  origin: string,
  accessToken: string,
  routineId: string,
  budgetUsd: string,
): Promise<void> {
  return send(`${origin}${API_BASE}/routine-grants/${encodeURIComponent(routineId)}`, accessToken, {
    method: "PUT",
    json: { budgetUsd },
  });
}

/** 关自动下单；本来就没开也成功。 */
export function closeRoutineGrant(
  origin: string,
  accessToken: string,
  routineId: string,
): Promise<void> {
  return send(
    `${origin}${API_BASE}/routine-grants/${encodeURIComponent(routineId)}/close`,
    accessToken,
    {
      method: "POST",
    },
  );
}
