// 手机登出电脑（ADR-0207 §6，SIGLA-1705）：设备页单台「Log out」/「Log out all computers」、恢复钱包后的提示共用。
//
// - agent 仍在链上的：一次 user presence 预签 removal——同名 approveAgent 指向零地址、短效 valid_until
//   （HL 同名重批到零地址即当场移除并释放名额，SIGLA-1394 spike；金库只放行 ≤ 1 h + 10 min 的同名短效撤销，且撤销必须
//   单独成批，SIGLA-1702）。server 串行中继（HL 同账户只允许一个 removal 在途）并轮询 `userRole` 到 `missing`，server 只中继、
//   不是权威。
// - agent 从没上链的（未入金登录、没开过交易）：不签——同名 approveAgent 反而会新挂一把短效 agent、占一个名额。
// - 还登着的会话在签完后立即结束：那台电脑的实时通道当场收到「会话已结束」，不等撤销中继跑完。
import { apiWalletRemovalName } from "@sigla/account/shell";
import type { ComputerDevice, HlUserSignedTypedData, RelayedRemoval } from "@sigla/users";
import { AGENT_REMOVAL_ADDRESS, computerDevicesOf, signedExchangeBody } from "@sigla/users/shell";

import { withUserData } from "../users/userDataAccess";
import type { UserSessionMetadata } from "../users/userSessionAccess";
import { captureApproveAgent, readPairingChainState } from "./pairingChain";
import { listDeviceSessions } from "./phoneSignerDeps";
import { signTypedDataBatch } from "./vaultBatchSigner";

/** 金库一批上限（`MAX_BATCH_STEPS`）。 */
const REMOVALS_PER_BATCH = 4;
/** 撤销 agent 的有效期：够 HL 接受即可（金库上限 1 h + 10 min）。 */
const REMOVAL_VALIDITY_MS = 60 * 60 * 1000;

/** 名下的电脑：已登录的 + 已登出 / 已过期但 agent 仍在链上的（待撤销）。 */
export async function readComputerDevices(
  metadata: UserSessionMetadata,
): Promise<ComputerDevice[]> {
  const [sessions, chain] = await Promise.all([
    listDeviceSessions(metadata),
    readPairingChainState(metadata.walletAddress),
  ]);
  return computerDevicesOf(sessions, chain.agents, Date.now());
}

/** 撤销中继进度（SIGLA-1710）：设备页据此把待撤销的电脑分成「待撤销 / 正在撤销 / 失败」。 */
export function readAgentRemovals(metadata: UserSessionMetadata): Promise<RelayedRemoval[]> {
  return withUserData(metadata, (api, token) => api.readAgentRemovals(token));
}

export async function logOutComputers(
  metadata: UserSessionMetadata,
  selected: readonly ComputerDevice[],
): Promise<void> {
  // 调用方给的是设备页打开时的快照：电脑的 agent 可能在那之后才上链（Web 配对登录后才提交 approveAgent），快照里还是
  // 「没上链」⇒ 不签撤销、只结束会话，agent 却留在链上（SIGLA-1937）。故按登出这一刻重读的会话 × 链上状态判定；
  // 新列表里已没有的电脑（会话已结束且 agent 已不在链上）无事可做。
  const current = new Map(
    (await readComputerDevices(metadata)).map((device) => [device.session.sessionId, device]),
  );
  const devices = selected.flatMap((device) => current.get(device.session.sessionId) ?? []);
  const revocable = devices.filter((device) => device.agentOnChain);
  for (let start = 0; start < revocable.length; start += REMOVALS_PER_BATCH) {
    const batch = revocable.slice(start, start + REMOVALS_PER_BATCH);
    const base = Date.now();
    const typed: HlUserSignedTypedData[] = [];
    for (const [index, { session }] of batch.entries()) {
      if (session.agentName === null) throw new Error("computerLogout: agent without name");
      typed.push(
        await captureApproveAgent(metadata.walletAddress, {
          agentAddress: AGENT_REMOVAL_ADDRESS,
          agentName: apiWalletRemovalName(session.agentName, base + index, REMOVAL_VALIDITY_MS),
          nonce: base + index,
        }),
      );
    }
    const signatures = await signTypedDataBatch(metadata.walletAddress, typed);
    await endLiveSessions(
      metadata,
      batch.filter((device) => device.state === "active"),
    );
    const items = batch.map(({ session }, index) => ({
      sessionId: session.sessionId,
      request: signedExchangeBody(typed[index], signatures[index]),
    }));
    await withUserData(metadata, (api, token) => api.enqueueAgentRemovals(token, items));
  }
  await endLiveSessions(
    metadata,
    devices.filter((device) => !device.agentOnChain && device.state === "active"),
  );
}

async function endLiveSessions(
  metadata: UserSessionMetadata,
  devices: readonly ComputerDevice[],
): Promise<void> {
  for (const { session } of devices)
    await withUserData(metadata, (api, token) => api.endDeviceSession(token, session.sessionId));
}
