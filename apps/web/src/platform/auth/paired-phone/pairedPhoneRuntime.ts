import type { Hex } from "viem";

import type {
  AgentKeyRecord,
  ApiWallet,
  PhoneSignatureRequester,
  SessionWallet,
} from "@sigla/account";
import {
  apiWalletRemovalName,
  apiWalletsOf,
  captureUserSignedAction,
  clearDeviceAgentKeyWith,
  createDetachedDeviceAgentKey,
  createPhoneMasterWallet,
  persistDeviceAgentKeyWith,
} from "@sigla/account/shell";
import { asAddress, createExchangeClient, createInfoClient } from "@sigla/shared-kernel";
import type {
  ComputerDevice,
  ComputerPairing,
  ComputerSessionWatch,
  DeviceSession,
  HlUserSignedTypedData,
  RedeemedPairing,
} from "@sigla/users";
import {
  AGENT_REMOVAL_ADDRESS,
  computerDevicesOf,
  createComputerApi,
  createComputerPairing,
  createComputerSessionWatch,
  createPhoneSignRequester,
  isUnauthorizedUserApiError,
  MAX_PHONE_SIGN_ACTIONS,
  phoneSessionsOf,
  PhoneSignRequestExpiredError,
  phoneSignRequestKindFor,
  signedExchangeBody,
  watchComputerSessionSocket,
  watchPairingSocket,
  watchSignRequestSocket,
} from "@sigla/users/shell";

import { platformRuntime } from "@/boot/platformRuntime";
import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";
import { publicWebOrigin } from "@/platform/shell/env";
import { webUserSession } from "@/platform/users/webUserSession";

import { createDeviceAccess } from "./deviceAccess";
import { DEVICE_API_ORIGIN, deviceSessions } from "./deviceSessions";
import type { DeviceSessionRecord } from "./deviceSessionStore";
import { endComputerLogin, type PairedLogoutResult } from "./pairedLogout";
import { submitSignedExchange } from "./submitSignedExchange";

type TypedDataPayload = Parameters<PhoneSignatureRequester>[0][number];

/**
 * 配对手机腿的壳级运行时（ADR-0207）：一个 API 客户端、一份设备会话、一个手机待签请求通道。模块级单例——
 * 扫码登录面、AuthSession 适配器、等待弹窗都读同一份。
 */

/** 撤销 agent：同名 approveAgent 指向零地址、短效（HL 当场移除并释放名额，SIGLA-1394；金库只放行 ≤ 1 h + 10 min，SIGLA-1702）。 */
const REVOKE_VALIDITY_MS = 55 * 60 * 1000;

export const computerApi = createComputerApi(DEVICE_API_ORIGIN);

/** 设备会话的 access token 只在 users 会话 controller 内存（ADR-0249）：每次请求现取，被拒先刷新一次。 */
export const deviceAccess = createDeviceAccess(webUserSession.session);

const setTimer = (callback: () => void, delayMs: number) => {
  const handle = globalThis.setTimeout(callback, delayMs);
  return () => globalThis.clearTimeout(handle);
};

const signRequestAccess = createDeviceAccess(
  webUserSession.session,
  () => new PhoneSignRequestExpiredError(),
);

/** 待签结局通道：凭据异步现取，取到前就退订则不再开；断了由请求方轮询兜底。 */
function watchSignRequests(onFrame: Parameters<typeof watchSignRequestSocket>[2]): () => void {
  let stop: (() => void) | null = null;
  let stopped = false;
  void signRequestAccess.token().then(
    (token) => {
      if (!stopped && token !== null) stop = watchSignRequestSocket(computerApi, token, onFrame);
    },
    () => undefined,
  );
  return () => {
    stopped = true;
    stop?.();
  };
}

export const phoneSignRequester = createPhoneSignRequester({
  api: computerApi,
  withAccess: signRequestAccess.withAccess,
  deviceAgentAddress: () => deviceSessions.current()?.agentAddress ?? null,
  watch: watchSignRequests,
  now: Date.now,
  setTimer,
});

/** 会话在 server 侧已失效（手机踢下线 / 被顶掉 / 过期）：本机清掉会话与 agent key，AuthSession 随之回到 SignedOut。 */
async function forgetDevice(): Promise<void> {
  const record = deviceSessions.current();
  phoneSignRequester.cancel();
  await deviceSessions.clear().catch(() => undefined);
  if (record) await clearDeviceAgentKeyWith(deviceSlot(record)).catch(() => undefined);
}

async function forgetIfUnauthorized(error: unknown): Promise<void> {
  if (isUnauthorizedUserApiError(error)) await forgetDevice();
}

/** 本机正在退出：server 结束会话时也会推「会话已结束」，那不是远端登出，不提示。 */
let loggingOut = false;

/**
 * 盯住本机设备会话（SIGLA-1705）：手机把这台电脑登出 / 撤销、或新设备满额时把它顶掉 ⇒ server 推「会话已结束」，
 * 本机当场清会话（不等下一次碰 API）。`onEnded` 在本机清完之后调，壳据此提示「已在手机上登出」。
 */
export function createPairedSessionWatch(onEnded: () => void): ComputerSessionWatch {
  return createComputerSessionWatch({
    token: deviceAccess.token,
    open: (token, listener) => watchComputerSessionSocket(computerApi, token, listener),
    async verify() {
      try {
        await deviceAccess.withAccess((token) => computerApi.listSessions(token));
        return true;
      } catch (error) {
        if (isUnauthorizedUserApiError(error)) return false;
        throw error;
      }
    },
    onEnded: () => {
      // 本机已退出（帧晚到 / 组件卸载前）同样不算远端登出。
      if (loggingOut || deviceSessions.current() === null) return;
      void forgetDevice().then(onEnded);
    },
    setTimer,
  });
}

function deviceSlot(record: Pick<DeviceSessionRecord, "network" | "sessionId">) {
  return {
    storage: shellAdapter().agentKeyStorage,
    network: record.network,
    sessionId: record.sessionId,
  };
}

/**
 * 配对手机 master 的签名通道：一批 typed data = 一条手机待签请求。续期（换了一把新的设备 agent）签完后，
 * 凭这条请求让 server 把设备会话延 30 天并记下新地址，再交回签名给 AuthSession 提交 HL。
 */
async function requestPhoneSignatures(batch: readonly TypedDataPayload[]): Promise<readonly Hex[]> {
  const record = deviceSessions.current();
  const kind = phoneSignRequestKindFor(batch, record?.agentAddress ?? null);
  try {
    const { requestId, signatures } = await phoneSignRequester.request(batch, kind ?? undefined);
    if (kind === "renew" && record) await renewDeviceSession(record, requestId, batch);
    return signatures;
  } catch (error) {
    await forgetIfUnauthorized(error);
    throw error;
  }
}

/**
 * 续期签完：让 server 延会话并记新 agent 地址。延期失败不丢弃手机已批的签名——新 agent 照常交 HL，交易不断；
 * 本地先记下新地址（下一次开启交易才不会再被当成续期），会话到期日仍是旧的，下次进入窗口再续。
 */
async function renewDeviceSession(
  record: DeviceSessionRecord,
  requestId: string,
  batch: readonly TypedDataPayload[],
): Promise<void> {
  const agentAddress = batch[0]?.message["agentAddress"];
  try {
    await deviceSessions.update(
      await deviceAccess.withAccess((token) => computerApi.renewSession(token, requestId)),
    );
  } catch (error) {
    await forgetIfUnauthorized(error);
    if (typeof agentAddress === "string")
      await deviceSessions
        .update({ expiresAt: record.expiresAt, agentAddress: agentAddress.toLowerCase() })
        .catch(() => undefined);
  }
}

const phoneMasters = new Map<string, SessionWallet>();

/** 同一个 master 地址恒返回同一个句柄（AuthSession 按引用判输入未变）。 */
export function phoneMasterWalletFor(address: string): SessionWallet {
  const key = address.toLowerCase();
  let wallet = phoneMasters.get(key);
  if (!wallet) {
    wallet = createPhoneMasterWallet({
      address: asAddress(address),
      label: "Sigla App",
      chainId: platformRuntime.network.getChainId(),
      requestSignatures: requestPhoneSignatures,
    });
    phoneMasters.set(key, wallet);
  }
  return wallet;
}

/**
 * 兑换成功：先把设备 agent 落到会话槽位（落盘失败 = 登录未完成，作废 server 会话），再把手机已签的 action 提交 HL，
 * 最后才发布本机会话——AuthSession 看到会话那一刻做首次链上就绪判定，agent 必须已经在链上，否则会停在 NeedsApproval。
 * HL 拒了不算登录失败：照常登录，「开启交易」走手机补签。
 */
async function completePairing(
  redeemed: RedeemedPairing,
  agentKey: AgentKeyRecord,
): Promise<{ readonly tradingEnabled: boolean }> {
  // 只落 refresh token（ADR-0249）；兑换得到的 access 只用于下面的失败收尾，会话恢复时由 controller 刷新换新。
  const record: DeviceSessionRecord = {
    version: 2,
    apiOrigin: DEVICE_API_ORIGIN,
    network: platformRuntime.network.getCurrentNetwork(),
    sessionId: redeemed.sessionId,
    refreshToken: redeemed.refreshToken,
    userId: redeemed.userId,
    client: redeemed.client,
    walletAddress: redeemed.walletAddress,
    agentName: redeemed.agentName,
    agentAddress: agentKey.address.toLowerCase(),
    expiresAt: redeemed.sessionExpiresAt,
  };
  try {
    await persistDeviceAgentKeyWith(deviceSlot(record), agentKey);
  } catch (error) {
    await computerApi.endSession(redeemed.accessToken).catch(() => undefined);
    throw error;
  }
  let tradingEnabled = false;
  for (const action of redeemed.actions) {
    try {
      await submitSignedExchange(action);
      if (action.action["type"] === "approveAgent") tradingEnabled = true;
    } catch {
      break; // 后一步（builder fee）依赖前一步，失败即停；由「开启交易」补齐。
    }
  }
  try {
    await deviceSessions.save(record);
  } catch (error) {
    await Promise.allSettled([
      computerApi.endSession(redeemed.accessToken),
      clearDeviceAgentKeyWith(deviceSlot(record)),
    ]);
    throw error;
  }
  return { tradingEnabled };
}

export function createLoginPairing(): ComputerPairing {
  return createComputerPairing<AgentKeyRecord>({
    api: computerApi,
    client: shellAdapter().pairingClient,
    // 二维码链接 = 手机认的 Sigla 站点（构建期 `SIGLA_PUBLIC_WEB_ORIGIN`，按网络各一；桌面壳下不能用 location.origin）。
    pairingLinkOrigin: publicWebOrigin,
    watch: (pairing, listener) => watchPairingSocket(computerApi, pairing, listener),
    createAgentKey: () => createDetachedDeviceAgentKey(),
    randomIndex: (bound) => (globalThis.crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % bound,
    complete: completePairing,
    canAutoRefresh: () => document.visibilityState === "visible" && navigator.onLine,
    now: Date.now,
    setTimer,
  });
}

async function deviceAgentOnChain(record: DeviceSessionRecord): Promise<boolean> {
  const agents = await createInfoClient(platformRuntime.network).extraAgents({
    user: asAddress(record.walletAddress),
  });
  return agents.some((agent) => agent.name === record.agentName);
}

async function revokeTypedData(
  walletAddress: string,
  agentName: string,
  nonce: number,
): Promise<TypedDataPayload> {
  const master = asAddress(walletAddress);
  return captureUserSignedAction(master, platformRuntime.network, (wallet) =>
    createExchangeClient(platformRuntime.network, {
      wallet,
      nonceManager: () => nonce,
    }).approveAgent({
      agentAddress: asAddress(AGENT_REMOVAL_ADDRESS),
      agentName: apiWalletRemovalName(agentName, nonce, REVOKE_VALIDITY_MS),
    }),
  );
}

export interface DeviceList {
  /** 还登着的手机（「Your phone」）。 */
  readonly phones: readonly DeviceSession[];
  /** 本机 + 其他电脑（已登录 / 待撤销），本机最前。 */
  readonly computers: readonly ComputerDevice[];
}

/** 设备页（ADR-0207 §6）：设备会话 × 链上 `extraAgents`（agent 是否仍有效以链上为准，server 不存）。 */
export async function readDeviceList(): Promise<DeviceList> {
  const record = deviceSessions.current();
  if (!record) return { phones: [], computers: [] };
  try {
    const [sessions, agents] = await Promise.all([
      deviceAccess.withAccess((token) => computerApi.listSessions(token)),
      createInfoClient(platformRuntime.network).extraAgents({
        user: asAddress(record.walletAddress),
      }),
    ]);
    const now = Date.now();
    return {
      phones: phoneSessionsOf(sessions, now),
      computers: computerDevicesOf(sessions, agents, now),
    };
  } catch (error) {
    await forgetIfUnauthorized(error);
    throw error;
  }
}

/**
 * 登出别的电脑（ADR-0207 §6）：撤销要 master 签名，故整批送手机一条 `revokeDevice` 待签请求（每条最多
 * `MAX_PHONE_SIGN_ACTIONS` 台）。手机签完把撤销交 server 串行中继，并当场结束那些还登着的会话。
 * 只收 agent 仍在链上的电脑：没上链的签了反而会新挂一把短效 agent，那种只能在手机上直接登出。
 */
function agentNameOf(device: ComputerDevice): string {
  if (device.session.agentName === null)
    throw new Error("logOutOtherComputers: agent without name");
  return device.session.agentName;
}

export async function logOutOtherComputers(devices: readonly ComputerDevice[]): Promise<void> {
  const record = deviceSessions.current();
  if (!record) return;
  const targets = devices.filter(
    (device) => device.agentOnChain && device.session.agentName !== null && !device.session.current,
  );
  for (let start = 0; start < targets.length; start += MAX_PHONE_SIGN_ACTIONS) {
    const base = Date.now();
    const batch = await Promise.all(
      targets
        .slice(start, start + MAX_PHONE_SIGN_ACTIONS)
        .map((device, index) =>
          revokeTypedData(record.walletAddress, agentNameOf(device), base + index),
        ),
    );
    const computers = targets.slice(start, start + MAX_PHONE_SIGN_ACTIONS).map((device) => ({
      agentName: agentNameOf(device),
      label: device.session.deviceLabel,
      client: device.session.client,
    }));
    try {
      await phoneSignRequester.request(batch, "revokeDevice", computers);
    } catch (error) {
      await forgetIfUnauthorized(error);
      throw error;
    }
  }
}

/** 本机退出（ADR-0207 §6，SIGLA-1710）：编排与分项结果见 `pairedLogout.ts`。 */
export async function logoutPairedDevice(): Promise<PairedLogoutResult> {
  const record = deviceSessions.current();
  if (!record) return { localCleared: true, sessionEnded: true, tradingKey: "none" };
  loggingOut = true;
  phoneSignRequester.cancel();
  try {
    return await endComputerLogin({
      agentOnChain: () => deviceAgentOnChain(record),
      requestRevocation: async () => {
        await phoneSignRequester.deliver(
          [await revokeTypedData(record.walletAddress, record.agentName, Date.now())],
          "revokeDevice",
        );
      },
      endSession: () => deviceAccess.withAccess((token) => computerApi.endSession(token)),
      isUnauthorized: isUnauthorizedUserApiError,
      clearSession: () => deviceSessions.clear(),
      clearAgentKey: () => clearDeviceAgentKeyWith(deviceSlot(record)),
    });
  } finally {
    loggingOut = false;
  }
}

/**
 * API Wallets（SIGLA-1394）：账户上全部 named agent（`extraAgents` 全量），标注本机与本人的 Sigla 电脑。
 * 本机地址由调用方取 AuthSession 当前选定的 agent（与 mobile 同源），不取设备会话记录——续期换 key 后两者可能不同步。
 */
export async function readApiWallets(
  localAgentAddress: string | null,
): Promise<readonly ApiWallet[]> {
  const record = deviceSessions.current();
  if (!record) return [];
  try {
    const [sessions, chain] = await Promise.all([
      deviceAccess.withAccess((token) => computerApi.listSessions(token)),
      createInfoClient(platformRuntime.network).extraAgents({
        user: asAddress(record.walletAddress),
      }),
    ]);
    return apiWalletsOf({
      chain,
      localAgentAddress,
      sessions,
      now: Date.now(),
    });
  } catch (error) {
    await forgetIfUnauthorized(error);
    throw error;
  }
}

/**
 * 撤销一把 API wallet（SIGLA-1394）：电脑不持 master，送手机一条 `revokeAgent` 待签请求（同名 approveAgent → 零地址，
 * 手机原生确认面所见即所签），签名回来由本机提交 HL。HL 拒绝时抛出 HL 原文。
 */
export async function removeApiWallet(agentName: string): Promise<void> {
  const record = deviceSessions.current();
  if (!record) throw new Error("removeApiWallet: not logged in");
  const typed = await revokeTypedData(record.walletAddress, agentName, Date.now());
  let signature: Hex | undefined;
  try {
    [signature] = (await phoneSignRequester.request([typed], "revokeAgent")).signatures;
  } catch (error) {
    await forgetIfUnauthorized(error);
    throw error;
  }
  if (signature === undefined) throw new Error("removeApiWallet: phone returned no signature");
  await submitSignedExchange(
    signedExchangeBody(typed as unknown as HlUserSignedTypedData, signature),
  );
}
