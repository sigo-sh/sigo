/**
 * 本机退出的编排（ADR-0207 §6；SIGLA-1710 Web 先退出）：给手机发撤销本机 agent 的待签请求 → 结束 server 会话 →
 * 清本机会话与 agent key。手机暂时不可用也先结束本机访问；三项各自如实回报，任一项没做成都不算「设备已移除」——
 * 撤销请求送到手机也只是「交易授权待撤销」，链上失效由手机签名、server 中继后确认（手机「设备」里可见）。
 */

/** 退出的分项结果（SIGLA-1026：会话结束与交易授权撤销分别可见）。 */
export interface PairedLogoutResult {
  /** 本机会话与设备 agent key 都已清掉；`false` = 至少一项没清掉，本机可能仍留着凭据。 */
  readonly localCleared: boolean;
  /** server 侧设备会话已结束（server 回 401 = 本来就无效，也算）。 */
  readonly sessionEnded: boolean;
  /**
   * 这台电脑的交易授权（设备 agent）：
   * - `none`：从没上链（未入金登录、没开过交易），无需撤销；
   * - `pending`：撤销请求已送到手机，链上待手机确认；
   * - `unrequested`：没能确认 agent 状态或没送到手机，要在手机「设备」里手动撤销。
   */
  readonly tradingKey: "none" | "pending" | "unrequested";
}

/** 设备已完整移除：本机清干净、server 会话已结束、没有待撤销的交易授权。 */
export function pairedLogoutComplete(result: PairedLogoutResult): boolean {
  return result.localCleared && result.sessionEnded && result.tradingKey === "none";
}

export async function endComputerLogin(deps: {
  /** 设备 agent 是否在链上（链上 `extraAgents` 有它的名字）。 */
  readonly agentOnChain: () => Promise<boolean>;
  /** 给手机发撤销本机 agent 的待签请求（送达即返回，不等签名）。 */
  readonly requestRevocation: () => Promise<void>;
  readonly endSession: () => Promise<void>;
  readonly isUnauthorized: (error: unknown) => boolean;
  readonly clearSession: () => Promise<void>;
  readonly clearAgentKey: () => Promise<void>;
}): Promise<PairedLogoutResult> {
  const tradingKey = await requestRevocationIfOnChain(deps);
  let sessionEnded = false;
  try {
    await deps.endSession();
    sessionEnded = true;
  } catch (error) {
    sessionEnded = deps.isUnauthorized(error);
  }
  return { localCleared: await clearLocal(deps), sessionEnded, tradingKey };
}

/** 从没上过链就没有可撤的：同名 approveAgent 反而会新挂一把短效 agent、占一个名额。 */
async function requestRevocationIfOnChain(deps: {
  readonly agentOnChain: () => Promise<boolean>;
  readonly requestRevocation: () => Promise<void>;
}): Promise<PairedLogoutResult["tradingKey"]> {
  try {
    if (!(await deps.agentOnChain())) return "none";
    await deps.requestRevocation();
    return "pending";
  } catch {
    return "unrequested";
  }
}

/**
 * 先清 agent key、再清会话记录：key 清不掉就留着会话记录，用户「再退一次」会把三步重走一遍（会话记录一清，重退就被当成
 * 没登录、直接报完成，残留的 key 却还能签单）。任一项失败如实回报，不当作已退出干净。
 */
async function clearLocal(deps: {
  readonly clearSession: () => Promise<void>;
  readonly clearAgentKey: () => Promise<void>;
}): Promise<boolean> {
  try {
    await deps.clearAgentKey();
  } catch {
    return false;
  }
  try {
    await deps.clearSession();
    return true;
  } catch {
    return false;
  }
}
