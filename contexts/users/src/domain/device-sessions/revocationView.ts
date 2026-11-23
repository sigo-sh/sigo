import type { ComputerDevice } from "./computerSessions";

/** 撤销中继里一条 removal 的状态（server `GET /me/agent-removals`，ADR-0207 §6）。 */
export const AGENT_REMOVAL_STATUSES = ["queued", "submitted", "done", "failed"] as const;
export type AgentRemovalStatus = (typeof AGENT_REMOVAL_STATUSES)[number];

export function isAgentRemovalStatus(value: unknown): value is AgentRemovalStatus {
  return AGENT_REMOVAL_STATUSES.some((status) => status === value);
}

/** 中继里的一条 removal：撤哪条电脑会话、走到哪一步。 */
export interface RelayedRemoval {
  readonly sessionId: string;
  readonly status: AgentRemovalStatus;
}

/** 设备页撤销区要显示的东西。 */
export interface RevocationView {
  /** 待撤销、可以手动发起（含中继最近一次失败、要重试的）。 */
  readonly toRevoke: readonly ComputerDevice[];
  /** 已签名、中继排队 / 提交中，或中继报完成但链上还没反映：等链上确认，不再给撤销入口。 */
  readonly revoking: readonly ComputerDevice[];
  /** 待撤销里有中继最近一次失败的（HL 拒绝 / 超时）。 */
  readonly failed: boolean;
  /** 本次签完的那一批都已不再挂着交易授权（链上确认失效，或本来没上链只结束了会话）；否则 `null`。 */
  readonly removed: readonly ComputerDevice[] | null;
}

export interface RevocationViewInput {
  readonly devices: readonly ComputerDevice[];
  /** 中继进度；读不到为 `null`（一律给撤销入口）。 */
  readonly removals: readonly RelayedRemoval[] | null;
  /** 本次在手机上刚签完的那一批（只用于「已撤销」提示）；没签过为 `null`。 */
  readonly submitted: readonly ComputerDevice[] | null;
}

/**
 * 设备页撤销区的读模型（SIGLA-1710：后端退出与链上失效分别确认，两者都完成才算设备已移除）。
 *
 * - 分组只看待撤销的电脑（`revokePending`），按它在中继里最近一条 removal 的状态：排队 / 提交中 / 中继报完成但设备列表
 *   （按链上 `extraAgents` 求交）还列着 = 正在撤销；失败 = 要重试；没有 = 待撤销。进度从 server 读，离开页面、重启 App
 *   后照样接得上。中继进度读不到（`removals` 为 `null`）时一律给撤销入口：宁可让用户重试（server 按 agent 地址去重），
 *   也不把待办藏起来。
 * - 「已移除」以设备列表为准：本次签完的那一批都不再列出（`computerDevicesOf` 只列还活着或 agent 仍在链上的电脑）。
 */
export function revocationViewOf(input: RevocationViewInput): RevocationView {
  const latest = (device: ComputerDevice) =>
    input.removals?.findLast((removal) => removal.sessionId === device.session.sessionId)?.status;
  const pending = input.devices.filter((device) => device.state === "revokePending");
  const revoking = pending.filter((device) => {
    const status = latest(device);
    return status === "queued" || status === "submitted" || status === "done";
  });
  const listed = new Set(input.devices.map((device) => device.session.sessionId));
  const batch = input.submitted;
  return {
    toRevoke: pending.filter((device) => !revoking.includes(device)),
    revoking,
    failed: pending.some((device) => latest(device) === "failed"),
    removed:
      batch !== null && batch.length > 0 && batch.every((d) => !listed.has(d.session.sessionId))
        ? batch
        : null,
  };
}
