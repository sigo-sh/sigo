/**
 * 扫码配对端点（ADR-0207 §3，ADR-0208 §2 §4）。码由 Web / 桌面本机出（编号、密钥、二维码链接都不经 server），
 * 再匿名登记（按 IP 限流），手机凭 mobile 会话推进，
 * 兑换只认登记时交的 Web 密钥。状态在 `PairingSession` DO，D1 只在兑换时写一条设备会话。
 *
 *   PUT  /pairings/:id                Web 登记本机出的码 { webSecret, client, agent… } → 200 { expiresAt }（重放同）；
 *                                     编号须由密钥推出，否则 400；编号已被占 409（ADR-0207 修订 2026-11-06）
 *   GET  /pairings/:id/socket         Web 可休眠 WebSocket（子协议带密钥）等状态；WS 升级不走契约，住 `../userSockets.ts`
 *   POST /pairings/:id/cancel         Web 取消
 *   POST /pairings/:id/scan           手机扫码 → 设备信息 + 扫码票据 + 默认顶替对象（满额时 = 最久未活跃的电脑）
 *   POST /pairings/:id/decline        手机取消（Web 收到 `declined` 帧自动换码）
 *   POST /pairings/:id/approve        手机交 SIWE 签名（+ 已签 action 原样中继），按扫码时定的顶替对象同名顶替，
 *                                     回生效的 agent 名；扫码后名额才被占满 → 409 COMPUTER_LIMIT
 *   POST /pairings/:id/redeem         Web 兑换 → users 会话 Bearer（一次性）
 *
 * 除 socket 外都按 `@sigla/users/contract` 的描述符 `mountEndpoint`（ADR-0319，SIG-228），限流 / 会话门挂 `before`。
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  approvePairingEndpoint,
  cancelPairingEndpoint,
  declinePairingEndpoint,
  redeemPairingEndpoint,
  registerPairingEndpoint,
  scanPairingEndpoint,
  USER_API_BASE,
} from "@sigla/users/contract";
import {
  authorizePairedComputer,
  deviceLabelFromUserAgent,
  isPairingIdOf,
  issuePairedComputerSession,
  pairingReplacement,
  pairingWebView,
  UserError,
  type PairingErrorCode,
  type PairingEvent,
  type PairingResult,
} from "@sigla/users/server";

import type { ServerEnv } from "../../../bindings";
import { sessionsEnded } from "../sessions/sessionsEnded";
import {
  pairingRuntime,
  requireUserSession,
  userIp,
  userPlace,
  userRateLimit,
  userRuntime,
  verifiedSessionOf,
} from "../userHttp";
import { pairingSession } from "./pairingRpc";

export const pairingRoutes = new Hono<ServerEnv>();

const PAIRING_ID = /^[A-Za-z0-9_-]{43}$/;

/** `PAIRING_ID_TAKEN`：登记的编号已被占（别的密钥抢注 / 已推进 / 已结束），只在登记时出现。 */
type PairingRouteError = PairingErrorCode | "PAIRING_NOT_FOUND" | "PAIRING_ID_TAKEN";

const PAIRING_STATUS: Record<PairingRouteError, 403 | 404 | 409 | 410> = {
  PAIRING_NOT_FOUND: 404,
  PAIRING_ID_TAKEN: 409,
  PAIRING_EXPIRED: 410,
  PAIRING_CLOSED: 409,
  PAIRING_ALREADY_SCANNED: 409,
  PAIRING_OUT_OF_ORDER: 409,
  PAIRING_FORBIDDEN: 403,
};

function pairingError(code: PairingRouteError): never {
  throw new HTTPException(PAIRING_STATUS[code], { message: code });
}

export function pairingStub(c: Context<ServerEnv>) {
  const pairingId = c.req.param("pairingId") ?? "";
  if (!PAIRING_ID.test(pairingId)) pairingError("PAIRING_NOT_FOUND");
  if (!c.env.PAIRING_SESSION) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return { pairingId, stub: pairingSession(c.env.PAIRING_SESSION, pairingId) };
}

async function applyOrThrow(
  c: Context<ServerEnv>,
  event: PairingEvent,
): Promise<PairingResult & { ok: true }> {
  const { stub } = pairingStub(c);
  const result = await stub.apply(event, c.get("nowMs"));
  if (!result) pairingError("PAIRING_NOT_FOUND");
  if (!result.ok) pairingError(result.error);
  return result;
}

async function hash(c: Context<ServerEnv>, value: string): Promise<string> {
  return userRuntime(c).credentials.hash(value);
}

/** 同一配对的手机 / Web 动作共用一个桶：挡对 2 分钟窗口的爆破。 */
async function limitPairing(c: Context<ServerEnv>): Promise<void> {
  await userRateLimit(c.env.USER_LIMIT_10, `pairing:${c.req.param("pairingId") ?? ""}`);
}

/**
 * 在 DO 里开配对（或识别重放）。设备信息取自本次请求头，不信客户端自报。
 * 匿名开配对按 IP 限流（`pairing-ip:<ip>` 桶）。
 */
async function registerPairing(
  c: Context<ServerEnv>,
  input: {
    readonly pairingId: string;
    readonly webSecret: string;
    readonly client: "web" | "desktop";
    readonly agentAddress: string;
    readonly agentName: string;
  },
) {
  if (!c.env.PAIRING_SESSION) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const { credentials } = userRuntime(c);
  const ip = userIp(c.req.raw.headers);
  const ua = (c.req.header("User-Agent") ?? "").slice(0, 512);
  return pairingSession(c.env.PAIRING_SESSION, input.pairingId).register({
    pairingId: input.pairingId,
    webSecretHash: await credentials.hash(input.webSecret),
    device: {
      client: input.client,
      label: deviceLabelFromUserAgent(ua, input.client),
      ua,
      city: userPlace(c.req.raw),
      ipHash: await credentials.hash(`pairing-ip:${ip}`),
    },
    agent: { address: input.agentAddress.toLowerCase(), name: input.agentName },
    now: c.get("nowMs"),
  });
}

async function limitPairingIp(c: Context<ServerEnv>): Promise<void> {
  await userRateLimit(c.env.USER_LIMIT_10, `pairing-ip:${userIp(c.req.raw.headers)}`);
}

const base = `${USER_API_BASE}/pairings`;
/** 手机推进配对：同一配对的爆破桶 + mobile 会话（先限流再验会话，与迁移前同序）。 */
async function phoneGate(c: Context<ServerEnv>): Promise<void> {
  await limitPairing(c);
  await requireUserSession(["mobile"])(c);
}

/**
 * 登记电脑本机出的码（ADR-0207 修订 2026-11-06）。编号必须由密钥推出，否则看到码的人能抢先登记；
 * 不符一律当参数错拒掉，不透露是哪一项。同编号同密钥重放幂等，其余占用 409。首次与重放都回 200（SIG-228：契约单一成功码）。
 */
mountEndpoint(
  pairingRoutes,
  registerPairingEndpoint,
  async (input, c) => {
    if (!isPairingIdOf(input.pairingId, input.webSecret)) throw new UserError("VALIDATION_ERROR");
    const registration = await registerPairing(c, input);
    if (registration.outcome === "conflict") pairingError("PAIRING_ID_TAKEN");
    return { expiresAt: new Date(registration.state.expiresAt).toISOString() };
  },
  { base, before: limitPairingIp },
);

mountEndpoint(
  pairingRoutes,
  cancelPairingEndpoint,
  async ({ webSecret }, c) => {
    const result = await applyOrThrow(c, {
      type: "cancel",
      webSecretHash: await hash(c, webSecret),
    });
    return pairingWebView(result.state);
  },
  { base, before: limitPairing },
);

mountEndpoint(
  pairingRoutes,
  scanPairingEndpoint,
  async (_input, c) => {
    const deps = pairingRuntime(c);
    const phone = verifiedSessionOf(c);
    // 登录账户 = 扫码时的活跃账户；满额时顶掉哪台也在这一步定下，流程内不改选（ADR-0208 §4）。
    const { replace, noRoom } = await pairingReplacement(deps, phone);
    const scanTicket = deps.credentials.randomToken();
    const result = await applyOrThrow(c, {
      type: "scan",
      scanTicketHash: await deps.credentials.hash(scanTicket),
      ipHash: await deps.credentials.hash(`pairing-ip:${userIp(c.req.raw.headers)}`),
      phoneUserId: phone.userId,
      replaceSessionId: replace?.sessionId ?? null,
    });
    if (!result.view) throw new Error("scan without view");
    return {
      scanTicket,
      device: result.view.device,
      agent: result.view.agent,
      sameNetwork: result.view.sameNetwork,
      replace,
      noRoom,
      expiresAt: new Date(result.view.expiresAt).toISOString(),
    };
  },
  { base, before: phoneGate },
);

mountEndpoint(
  pairingRoutes,
  declinePairingEndpoint,
  async ({ scanTicket }, c) => {
    const result = await applyOrThrow(c, {
      type: "decline",
      scanTicketHash: await hash(c, scanTicket),
    });
    return pairingWebView(result.state);
  },
  { base, before: phoneGate },
);

mountEndpoint(
  pairingRoutes,
  approvePairingEndpoint,
  async (input, c) => {
    const deps = pairingRuntime(c);
    const phone = verifiedSessionOf(c);
    const scanTicketHash = await deps.credentials.hash(input.scanTicket);
    // 先确认是扫码的那台手机、那个账户、正处在「已扫」：避免挑战被消费了配对却推进不了。
    const { stub } = pairingStub(c);
    const current = await stub.view(c.get("nowMs"));
    if (!current) pairingError("PAIRING_NOT_FOUND");
    if (current.status === "expired") pairingError("PAIRING_EXPIRED");
    if (current.status !== "scanned") pairingError("PAIRING_OUT_OF_ORDER");
    if (current.scanTicketHash !== scanTicketHash || current.phoneUserId !== phone.userId)
      pairingError("PAIRING_FORBIDDEN");
    const owner = await authorizePairedComputer(deps, {
      challengeId: input.challengeId,
      signature: input.signature,
      agentName: current.agent.name,
      replaceSessionId: current.replaceSessionId,
      phone,
      now: c.get("nowMs"),
    });
    const result = await applyOrThrow(c, {
      type: "sign",
      scanTicketHash,
      grant: { ...owner, actions: input.actions ?? [] },
    });
    // 顶掉旧设备时 agent 名换成旧设备的：手机据此签 approveAgent。
    return { ...pairingWebView(result.state), agentName: owner.agentName };
  },
  { base, before: phoneGate },
);

mountEndpoint(
  pairingRoutes,
  redeemPairingEndpoint,
  async ({ webSecret }, c) => {
    const result = await applyOrThrow(c, {
      type: "redeem",
      webSecretHash: await hash(c, webSecret),
    });
    const grant = result.grant;
    if (!grant) throw new Error("redeem without grant");
    const now = c.get("nowMs");
    const { displacedSessionIds, ...session } = await issuePairedComputerSession(
      pairingRuntime(c),
      {
        userId: grant.userId,
        device: result.state.device,
        agent: { address: result.state.agent.address, name: grant.agentName },
        now,
      },
    );
    // 满额时选的旧电脑被同名顶掉：当场踢下线（关它的实时通道、作废它挂着的待签）。
    await sessionsEnded(c.env, grant.userId, displacedSessionIds, now);
    return { ...session, walletAddress: grant.walletAddress, actions: grant.actions };
  },
  { base, before: limitPairing },
);
