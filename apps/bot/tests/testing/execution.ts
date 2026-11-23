// 交易执行环境（apps/execution 真身，辅助 worker，SIG-88）的测试工具：写委托根 / attestation key、经它的 HTTP 开委托 / 调交易策略 /
// 答交易审批，等 Queue 事件把 bot 的投影推进到某个状态。两壳改连执行环境在 SIG-89；这里就是改连后的路径。
import { env } from "cloudflare:workers";
import { expect } from "vitest";

import type { AttestedAgentAuthorization, TradingPolicyView } from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { installSecret, LOCAL_DELEGATION_KEK, type TestAccount } from "./ownerAccount";

export const EXECUTION_ORIGIN = "https://execution.testnet.sigla.pro";
/** 公开的 Hardhat 测试账户 #4（同 apps/execution 的 scripts/dev.mjs）。 */
export const EXECUTION_ATTESTATION_KEY =
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a";

interface ExecutionTestBindings {
  readonly EXECUTION_HTTP: Fetcher;
  readonly EXECUTION_DELEGATION_KEK: unknown;
  readonly EXECUTION_ATTESTATION_KEY: unknown;
}

function testBindings(): ExecutionTestBindings {
  return env as unknown as ExecutionTestBindings;
}

/** 委托根与 attestation key 写进执行环境读的那份本地 Secrets Store（已存在就跳过）。 */
export async function installExecutionSecrets(): Promise<void> {
  await installSecret(testBindings().EXECUTION_DELEGATION_KEK, LOCAL_DELEGATION_KEK);
  await installSecret(testBindings().EXECUTION_ATTESTATION_KEY, EXECUTION_ATTESTATION_KEY);
}

/** 以某个会话打执行环境的 HTTP。 */
export function callExecution(
  account: Pick<TestAccount, "token">,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return testBindings().EXECUTION_HTTP.fetch(
    new Request(EXECUTION_ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${account.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

/** 手机会话开 bot 交易：签发 → 测试钱包签 approveAgent → 交回（已有在途请求 / 已开 = 跳过）。 */
export async function activateTrading(
  phone: Pick<TestAccount, "token">,
  masterPrivateKey: `0x${string}`,
): Promise<void> {
  await installExecutionSecrets();
  const issued = await callExecution(phone, "/delegations/hl/requests", { method: "POST" });
  if (issued.status === 409) return;
  expect(issued.status).toBe(201);
  const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
  const submitted = await callExecution(
    phone,
    `/delegations/requests/${request.request.requestId}/submit`,
    { method: "POST", body: await signAgentApprovalForTest(masterPrivateKey, request.request) },
  );
  expect(submitted.status).toBe(200);
}

/** 读当前交易策略、改几项后整份写回（手机会话，调松也放行）。 */
export async function patchTradingPolicy(
  phone: Pick<TestAccount, "token">,
  patch: Partial<TradingPolicyView["policy"]>,
): Promise<TradingPolicyView> {
  const { policy } = await (
    await callExecution(phone, "/trading-policy")
  ).json<TradingPolicyView>();
  const saved = await callExecution(phone, "/trading-policy", {
    method: "PUT",
    body: { policy: { ...policy, ...patch } },
  });
  expect(saved.status).toBe(200);
  return saved.json<TradingPolicyView>();
}

/** 答一张交易审批（执行环境结算，ADR-0320 §5）；回 HTTP 响应。 */
export function answerTrade(
  account: Pick<TestAccount, "token">,
  approvalId: string,
  approved: boolean,
): Promise<Response> {
  return callExecution(account, `/approvals/${approvalId}/answer`, {
    method: "POST",
    body: { approved },
  });
}

/** 轮询直到条件成立（Queue 事件异步回到 bot）；超时抛。 */
export async function eventually<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  { attempts = 200, intervalMs = 50 } = {},
): Promise<T> {
  let value = await read();
  for (let attempt = 0; attempt < attempts && !done(value); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    value = await read();
  }
  if (!done(value)) throw new Error("condition not reached in time");
  return value;
}

/** 在执行环境里开 / 改 / 关一条 Routine 的「允许自动下单」（SIG-91）：`budgetUsd` 给预算（`PUT`，开与调高只认手机会话），null 关（`POST …/close`，三端都行）。 */
export function setRoutineAutoTrade(
  account: Pick<TestAccount, "token">,
  routineId: string,
  budgetUsd: string | null,
): Promise<Response> {
  return budgetUsd === null
    ? callExecution(account, `/routine-grants/${routineId}/close`, { method: "POST" })
    : callExecution(account, `/routine-grants/${routineId}`, {
        method: "PUT",
        body: { budgetUsd },
      });
}
