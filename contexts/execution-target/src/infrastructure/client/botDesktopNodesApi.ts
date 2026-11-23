// `apps/bot` 的桌面节点设置端点（SIGLA-2245，规格 `docs/bot/desktop-node.md` §10.1，ADR-0262 §3）：执行端列表、远程关开关 / 信任、
// 改名、移除、停后台命令；手机扫码钉住与批准卡（SIGLA-2253）。远程只能收紧，没有放宽入口；二次确认在客户端。线上形状由
// `@sigla/bot/contract` 派生（SIG-228），这里只做失败归一。
import { HTTPError } from "ky";

import type { ContractClient } from "@sigla/contract-kit/client";

import {
  desktopApprovalEndpoint,
  desktopApproverPairingEndpoint,
  desktopNodesEndpoint,
  disableDesktopNodeEndpoint,
  enrollDesktopNodeEndpoint,
  pairDesktopApproverEndpoint,
  removeDesktopApproverEndpoint,
  removeDesktopNodeEndpoint,
  renameDesktopNodeEndpoint,
  revokeDesktopTrustEndpoint,
  stopDesktopCommandEndpoint,
  submitDesktopApprovalEndpoint,
} from "../../contract/desktopEndpoints";
import type { DesktopApprovalRequestView } from "../../domain/value-objects/desktop/desktopApprovalRequest";
import type {
  DesktopApproverPairingState,
  DesktopNodesView,
} from "../../domain/value-objects/desktop/desktopNodeSettingsProtocol";
import { botContractClient } from "./botContract";

export type BotDesktopNodesFailure =
  /** 接入只认桌面 App 的会话（`client = desktop`）。 */
  | "desktop_required"
  /** 台数已满（KV `maxNodesPerOwner`）。 */
  | "node_limit"
  | "session_invalid"
  /** 全局暂停：调用方重拉 `/me` 让 Bot tab 换态。 */
  | "access_denied"
  /** 节点已不存在（别的端刚移除过）：调用方重拉列表。 */
  | "not_found"
  /** 关信任 / 扫码钉住时电脑离线：本机 main 是权威，离线改不了。 */
  | "offline"
  /** 只有手机 App 能当审批手机（`client = mobile`）。 */
  | "phone_required"
  /** 扫码回传的公钥形状不对（原生层出错）。 */
  | "invalid_key"
  /** 手机批准：这部手机不是这台电脑的审批手机。 */
  | "not_approver"
  /** 手机批准：这次确认已有结论 / 不再等。 */
  | "resolved"
  | "unknown";

export class BotDesktopNodesError extends Error {
  readonly failure: BotDesktopNodesFailure;

  constructor(failure: BotDesktopNodesFailure) {
    super(`Bot desktop nodes request failed: ${failure}`);
    this.name = "BotDesktopNodesError";
    this.failure = failure;
  }
}

function failureOf(error: unknown): BotDesktopNodesError {
  if (error instanceof BotDesktopNodesError) return error;
  if (!(error instanceof HTTPError)) return new BotDesktopNodesError("unknown");
  const { status } = error.response;
  if (status === 401) return new BotDesktopNodesError("session_invalid");
  if (status === 404) return new BotDesktopNodesError("not_found");
  if (status === 403) return new BotDesktopNodesError("desktop_required");
  if (status === 409) return new BotDesktopNodesError("node_limit");
  if (status === 503) return new BotDesktopNodesError("access_denied");
  return new BotDesktopNodesError("unknown");
}

const ENDPOINTS = {
  desktopNodesEndpoint,
  enrollDesktopNodeEndpoint,
  renameDesktopNodeEndpoint,
  disableDesktopNodeEndpoint,
  revokeDesktopTrustEndpoint,
  stopDesktopCommandEndpoint,
  removeDesktopNodeEndpoint,
  pairDesktopApproverEndpoint,
  desktopApproverPairingEndpoint,
  removeDesktopApproverEndpoint,
  desktopApprovalEndpoint,
  submitDesktopApprovalEndpoint,
} as const;

/** 发一次请求；`special` 先认端点自己的状态码（如 409 = 电脑离线），其余走通用归一。 */
async function call<T>(
  origin: string,
  accessToken: string,
  run: (client: ContractClient<typeof ENDPOINTS>) => Promise<T>,
  special: (
    status: number,
    error: HTTPError,
  ) => Promise<BotDesktopNodesError | null> | BotDesktopNodesError | null = () => null,
): Promise<T> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS));
  } catch (error) {
    if (error instanceof HTTPError) {
      const mapped = await special(error.response.status, error);
      if (mapped !== null) throw mapped;
    }
    throw failureOf(error);
  }
}

const offlineOn409 = (status: number) =>
  status === 409 ? new BotDesktopNodesError("offline") : null;

export function fetchDesktopNodes(origin: string, accessToken: string): Promise<DesktopNodesView> {
  return call(origin, accessToken, (client) => client.desktopNodesEndpoint());
}

export interface DesktopNodeEnrollment {
  /** MAC 封过的 60 s 一次性接入码：只交给本机执行器认领，不落盘、不进日志。 */
  readonly code: string;
  readonly nodeId: string;
  readonly name: string;
  /** 认领要打的 bot Worker origin（接入码只在这里有效）。 */
  readonly botOrigin: string;
}

/** 接入第 1–2 步（规格 §2）：`client = desktop` 会话登记这台电脑，拿 60 s 一次性接入码。 */
export async function enrollDesktopNode(
  origin: string,
  accessToken: string,
  name: string,
): Promise<DesktopNodeEnrollment> {
  const body = await call(origin, accessToken, (client) =>
    client.enrollDesktopNodeEndpoint({ name }),
  );
  return { code: body.code, nodeId: body.nodeId, name: body.name, botOrigin: origin };
}

/**
 * 改名（三端都能发，规格 §2）：服务端回实际生效的名字（所有者内唯一，重名自动加 `(2)` / `(3)`）。
 * 节点不存在 → 404（调用方重拉列表）。
 */
export async function renameDesktopNode(
  origin: string,
  accessToken: string,
  nodeId: string,
  name: string,
): Promise<string> {
  const body = await call(origin, accessToken, (client) =>
    client.renameDesktopNodeEndpoint({ id: nodeId, name }),
  );
  if (body.name === "") throw new BotDesktopNodesError("unknown");
  return body.name;
}

/** 远程关「允许 Bot 使用这台电脑」（服务端回 204，连接以 4006 断开）。 */
export async function disableDesktopNode(
  origin: string,
  accessToken: string,
  nodeId: string,
): Promise<void> {
  await call(origin, accessToken, (client) => client.disableDesktopNodeEndpoint({ id: nodeId }));
}

/**
 * 远程关「信任这台电脑」（服务端回 204；节点把 `trust_off` 转给 main 后回镜像，列表随即显示「需确认」）。
 * 远程打不开：契约里 `trusted` 只认 `false`。
 */
export async function revokeDesktopNodeTrust(
  origin: string,
  accessToken: string,
  nodeId: string,
): Promise<void> {
  await call(
    origin,
    accessToken,
    (client) => client.revokeDesktopTrustEndpoint({ id: nodeId, trusted: false }),
    offlineOn409,
  );
}

/**
 * 停一条后台命令（收紧，任一端，SIGLA-2256）：服务端回 202，终态随后经镜像出现；电脑离线回 409（`offline`），已结束 / 不存在
 * 回 404（当作已停，重拉列表即可）。
 */
export async function stopDesktopCommand(
  origin: string,
  accessToken: string,
  nodeId: string,
  commandId: string,
): Promise<void> {
  try {
    await call(
      origin,
      accessToken,
      (client) => client.stopDesktopCommandEndpoint({ id: nodeId, commandId }),
      offlineOn409,
    );
  } catch (error) {
    if (error instanceof BotDesktopNodesError && error.failure === "not_found") return;
    throw error;
  }
}

/** 移除这台电脑（服务端回 204，连接以 4005 断开、节点行删除）。 */
export async function removeDesktopNode(
  origin: string,
  accessToken: string,
  nodeId: string,
): Promise<void> {
  await call(origin, accessToken, (client) => client.removeDesktopNodeEndpoint({ id: nodeId }));
}

/** 扫码钉住第 2 步（规格 §4.4）：手机把审批公钥与 `mac` 经 DO 转给电脑。回 `pairingId` 供结果页轮询。 */
export function pairDesktopApprover(
  origin: string,
  accessToken: string,
  input: {
    readonly nodeId: string;
    readonly approverPubKey: string;
    readonly deviceName: string;
    readonly mac: string;
  },
): Promise<{ readonly pairingId: string; readonly approverId: string }> {
  const { nodeId, ...body } = input;
  return call(
    origin,
    accessToken,
    (client) => client.pairDesktopApproverEndpoint({ id: nodeId, ...body }),
    (status) =>
      status === 409
        ? new BotDesktopNodesError("offline")
        : status === 403
          ? new BotDesktopNodesError("phone_required")
          : status === 400
            ? new BotDesktopNodesError("invalid_key")
            : null,
  );
}

/** 手机结果页轮询：扫码钉住在电脑上的结论。 */
export async function fetchDesktopApproverPairing(
  origin: string,
  accessToken: string,
  nodeId: string,
  pairingId: string,
): Promise<DesktopApproverPairingState> {
  return (
    await call(origin, accessToken, (client) =>
      client.desktopApproverPairingEndpoint({ id: nodeId, pairingId }),
    )
  ).status;
}

/** 删某台电脑上的某部审批手机（收紧，三端都能发；电脑离线时上线补删）。 */
export async function removeDesktopNodeApprover(
  origin: string,
  accessToken: string,
  nodeId: string,
  approverId: string,
): Promise<void> {
  await call(origin, accessToken, (client) =>
    client.removeDesktopApproverEndpoint({ id: nodeId, approverId }),
  );
}

/** 手机批准卡（规格 §4.3）：拉这次确认的结构化动作与状态。不存在 / 已清掉 → `not_found`。 */
export function fetchDesktopApproval(
  origin: string,
  accessToken: string,
  requestId: string,
): Promise<DesktopApprovalRequestView> {
  return call(origin, accessToken, (client) => client.desktopApprovalEndpoint({ requestId }));
}

/**
 * 手机提交批准 / 拒绝（规格 §4.4）：签名由调用方（原生审批密钥）算好，DO 原样转给电脑验。回 202 只代表已转达，
 * 结论以轮询到的状态为准。
 */
export async function submitDesktopApproval(
  origin: string,
  accessToken: string,
  input: {
    readonly requestId: string;
    readonly approverId: string;
    readonly decision: "allow_once" | "deny";
    readonly ts: number;
    readonly signature: string;
  },
): Promise<void> {
  await call(
    origin,
    accessToken,
    (client) => client.submitDesktopApprovalEndpoint(input),
    async (status, error) => {
      if (status === 403) return new BotDesktopNodesError("not_approver");
      if (status !== 409) return null;
      const body = await error.response.json<{ error?: unknown }>().catch(() => ({}));
      return new BotDesktopNodesError(
        (body as { error?: unknown }).error === "NODE_OFFLINE" ? "offline" : "resolved",
      );
    },
  );
}
