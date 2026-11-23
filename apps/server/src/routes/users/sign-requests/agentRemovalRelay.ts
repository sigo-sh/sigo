import type { JsonObject } from "@sigla/users/server";

/**
 * 设备 agent 撤销的串行中继（ADR-0207 §6「Log out all computers」）。
 *
 * 手机一次 user presence 预签全部 removal：同名 `approveAgent` 指向无人持有的地址——同名重批会把旧 named
 * agent 注销（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets
 * 「This also happens to an existing named API Wallet when an ApproveAgent action is sent with a matching name」）。
 * HL 同一账户只允许一个 removal 在途，故按顺序提交，每条轮询旧 agent 的 `userRole` 到 `missing`
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint 「userRole」）再提下一条。
 *
 * server 只中继手机已签的 payload：不持有私钥、不改写 action、不判定 agent 是否有效（ADR-0083）。
 * 轮询只用来排队，结果以链上为准。
 */

export const REMOVAL_POLL_FIRST_MS = 1_000;
export const REMOVAL_POLL_INTERVAL_MS = 2_000;
export const REMOVAL_NETWORK_RETRY_MS = 5_000;
export const REMOVAL_MAX_ATTEMPTS = 3;
export const REMOVAL_CONFIRM_TIMEOUT_MS = 60_000;

export interface AgentRemoval {
  readonly id: string;
  /** 被撤销的那台电脑的设备会话。 */
  readonly sessionId: string;
  readonly agentAddress: string;
  readonly agentName: string;
  /** 手机已签的 `/exchange` 请求体，原样提交。 */
  readonly request: JsonObject;
  readonly status: "queued" | "submitted" | "done" | "failed";
  readonly attempts: number;
  readonly queuedAt: number;
  readonly submittedAt?: number;
  readonly finishedAt?: number;
  readonly error?: string;
}

export interface HyperliquidRelay {
  exchange(request: unknown): Promise<unknown>;
  userRole(address: string): Promise<string>;
}

const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** HL 的 named agent 名 = 去掉 ` valid_until <ms>` 后缀的部分，同名顶替按它匹配（SIGLA-1700 mainnet 实测）。 */
const VALID_UNTIL_SUFFIX = / valid_until \d{13}$/;
const HEX_32 = /^0x[0-9a-fA-F]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 只放行「撤销这台设备的 agent」这一种 payload：`approveAgent`、与该设备 agent 同名（可带 ` valid_until` 后缀——
 * 手机金库只签短效撤销，SIGLA-1702）、指向别的地址、外层 nonce 与 action 一致且带签名。挡的是把中继当成任意 action 的代发口。
 */
export function checkRemovalRequest(
  request: unknown,
  device: { readonly agentAddress: string; readonly agentName: string },
): boolean {
  if (!isRecord(request) || !isRecord(request["action"]) || !isRecord(request["signature"]))
    return false;
  const action = request["action"];
  const signature = request["signature"];
  return (
    action["type"] === "approveAgent" &&
    typeof action["agentName"] === "string" &&
    action["agentName"].replace(VALID_UNTIL_SUFFIX, "") === device.agentName &&
    typeof action["agentAddress"] === "string" &&
    HEX_ADDRESS.test(action["agentAddress"]) &&
    action["agentAddress"].toLowerCase() !== device.agentAddress.toLowerCase() &&
    typeof request["nonce"] === "number" &&
    action["nonce"] === request["nonce"] &&
    typeof signature["r"] === "string" &&
    HEX_32.test(signature["r"]) &&
    typeof signature["s"] === "string" &&
    HEX_32.test(signature["s"]) &&
    (signature["v"] === 27 || signature["v"] === 28)
  );
}

function hlError(response: unknown): string {
  const detail = isRecord(response) ? response["response"] : response;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail ?? null);
  return text.slice(0, 200);
}

/** 推进一条撤销；`retryInMs = null` 表示这条已经结束，可以处理下一条。 */
export async function stepAgentRemoval(
  item: AgentRemoval,
  hl: HyperliquidRelay,
  now: number,
): Promise<{ readonly item: AgentRemoval; readonly retryInMs: number | null }> {
  if (item.status === "done" || item.status === "failed") return { item, retryInMs: null };
  if (item.status === "queued") {
    // 先核实目标还在：撤销按名字生效，旧 agent 若已不在链上（到期 / 被同名的新登录顶替 / 别处已撤），再提交就会撤到
    // 同名的新登录——直接结束这条，不提交（SIGLA-1710）。查询失败不算结论，照常提交。
    const role = await Promise.resolve()
      .then(() => hl.userRole(item.agentAddress))
      .catch(() => null);
    if (role === "missing")
      return { item: { ...item, status: "done", finishedAt: now }, retryInMs: null };
    const attempts = item.attempts + 1;
    let response: unknown;
    try {
      response = await hl.exchange(item.request);
    } catch {
      return attempts >= REMOVAL_MAX_ATTEMPTS
        ? {
            item: { ...item, attempts, status: "failed", error: "NETWORK", finishedAt: now },
            retryInMs: null,
          }
        : { item: { ...item, attempts }, retryInMs: REMOVAL_NETWORK_RETRY_MS };
    }
    if (isRecord(response) && response["status"] === "ok")
      return {
        item: { ...item, attempts, status: "submitted", submittedAt: now },
        retryInMs: REMOVAL_POLL_FIRST_MS,
      };
    return {
      item: { ...item, attempts, status: "failed", error: hlError(response), finishedAt: now },
      retryInMs: null,
    };
  }
  let role: string | null = null;
  try {
    role = await hl.userRole(item.agentAddress);
  } catch {
    // 查询失败不算结论：按超时兜底。
  }
  if (role === "missing")
    return { item: { ...item, status: "done", finishedAt: now }, retryInMs: null };
  if (now - (item.submittedAt ?? item.queuedAt) > REMOVAL_CONFIRM_TIMEOUT_MS)
    return {
      item: { ...item, status: "failed", error: "TIMEOUT", finishedAt: now },
      retryInMs: null,
    };
  return { item, retryInMs: REMOVAL_POLL_INTERVAL_MS };
}

/** HL REST 适配：`/exchange` 原样提交，`/info` 查 `userRole`。 */
export function hyperliquidRelay(apiUrl: string, fetcher: typeof fetch = fetch): HyperliquidRelay {
  const post = async (path: string, body: unknown) => {
    const response = await fetcher(`${apiUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status >= 500) throw new Error(`hl ${response.status}`);
    return response.json();
  };
  return {
    exchange: (request) => post("/exchange", request),
    async userRole(address) {
      const result = await post("/info", { type: "userRole", user: address });
      return isRecord(result) && typeof result["role"] === "string" ? result["role"] : "unknown";
    },
  };
}
