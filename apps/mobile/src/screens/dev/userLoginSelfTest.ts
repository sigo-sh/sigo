// Sigla 用户登录自检（dev-only，SIGLA-1630）：当前本机钱包 → 真实 User API 挑战 → 原生受限 SIWE 确认 + user presence →
// 兑换会话 → GET /me 核对本人地址 → 尽力退出。不是正式登录：会话凭据只活在本次调用的局部变量里，不落 KV / 安全存储、
// 不进日志 / 错误上报，结束即 DELETE /auth/session。正式的会话存储与切账户编排已收敛到 `platform/users`（SIGLA-1631）。
//
// 失败一律停在原地、不自动重来：取消确认、挑战失效、原生拒签都只报一次结果（重来 = 用户再点一次，拿新挑战）。
// 钱包在编排途中变了（切账户 / 删账户）⇒ 立即放弃旧编排，已拿到的会话照样退出，结果不显示成新钱包的身份。
import type { SavedAccount, SavedAccounts } from "@sigla/account";
import { activeSavedAccount } from "@sigla/account/shell";
import { BUILDER_CONFIG, normalizeAddress, type Address } from "@sigla/shared-kernel";

import type { VaultBatchStep, VaultStepSignature } from "../../../modules/sigla-key-vault/src";
import type { SelfTestCheck } from "./keyVaultSelfTest";

const USER_API_PATH = "/api/user/v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACCESS_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;

export interface UserLoginSelfTestDeps {
  /** iOS / Android 原生都开放登录签名（SIGLA-1630 / SIGLA-1702）；其余平台入口关闭。 */
  readonly platform: string;
  /** 当前构建的 User API origin（`platformRuntime.api.getBaseUrl()`）。 */
  readonly apiOrigin: string | undefined;
  readonly accounts: () => SavedAccounts;
  readonly confirmAndSign: (
    address: string,
    steps: VaultBatchStep[],
  ) => Promise<VaultStepSignature[]>;
  readonly fetch: typeof fetch;
  readonly createSilentKey: () => Promise<string>;
  readonly deleteKey: (address: string) => Promise<void>;
  /** viem `verifyTypedData`：核对三步批里两份 HL typed data 签名确实出自当前 master。 */
  readonly verifyTypedData: (input: {
    readonly typedData: HlTypedData;
    readonly address: Address;
    readonly signature: `0x${string}`;
  }) => Promise<boolean>;
  /** 原生时钟之外的同一个墙钟（agent `valid_until` 与 nonce 用）。 */
  readonly now: () => number;
  /** 设备 agent 名的 6 位 base32 后缀（测试注入固定值）。 */
  readonly randomSuffix: () => string;
}

const NATIVE_LOGIN_PLATFORMS = new Set(["ios", "android"]);

/** 电脑设备 agent 有效期 = 设备会话 30 天（ADR-0207 §5；金库钉死 ± 10 min）。 */
const DEVICE_AGENT_VALIDITY_MS = 30 * 24 * 60 * 60 * 1000;

export interface HlTypedData {
  readonly domain: {
    readonly name: string;
    readonly version: string;
    readonly chainId: number;
    readonly verifyingContract: `0x${string}`;
  };
  readonly types: Record<string, readonly { readonly name: string; readonly type: string }[]>;
  readonly primaryType: string;
  readonly message: Record<string, string | number>;
}

/** HL testnet user-signed action（signatureChainId 421614）：结构同 HL 文档 / nktkas SDK。 */
function hlTestnetTypedData(
  primaryType: string,
  fields: readonly { readonly name: string; readonly type: string }[],
  message: Record<string, string | number>,
): HlTypedData {
  return {
    domain: {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: 421_614,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    },
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      [primaryType]: fields,
    },
    primaryType,
    message: { hyperliquidChain: "Testnet", ...message },
  };
}

/** 扫码配对一批签完的后两步（ADR-0207 §4）：电脑设备 agent 授权 + builder fee。 */
export function pairedLoginTypedData(
  agentAddress: string,
  agentName: string,
  now: number,
): readonly [HlTypedData, HlTypedData] {
  return [
    hlTestnetTypedData(
      "HyperliquidTransaction:ApproveAgent",
      [
        { name: "hyperliquidChain", type: "string" },
        { name: "agentAddress", type: "address" },
        { name: "agentName", type: "string" },
        { name: "nonce", type: "uint64" },
      ],
      {
        agentAddress: agentAddress.toLowerCase(),
        agentName: `${agentName} valid_until ${now + DEVICE_AGENT_VALIDITY_MS}`,
        nonce: now,
      },
    ),
    hlTestnetTypedData(
      "HyperliquidTransaction:ApproveBuilderFee",
      [
        { name: "hyperliquidChain", type: "string" },
        { name: "maxFeeRate", type: "string" },
        { name: "builder", type: "address" },
        { name: "nonce", type: "uint64" },
      ],
      { maxFeeRate: BUILDER_CONFIG.maxFeeRate, builder: BUILDER_CONFIG.address, nonce: now + 1 },
    ),
  ];
}

class LoginAborted extends Error {}

export function errorDetail(error: unknown): string {
  if (error instanceof Error) {
    const detail = (error as { detail?: unknown }).detail;
    const code = (error as { code?: unknown }).code;
    return typeof code === "string"
      ? `${code}${typeof detail === "string" ? ` ${detail}` : ""}`
      : error.message;
  }
  return String(error);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** 同一个已保存账户仍是活跃账户（地址 + 来源都没变）。 */
function sameAccount(a: SavedAccount | undefined, b: SavedAccount): boolean {
  return (
    a !== undefined &&
    a.address === b.address &&
    JSON.stringify(a.source) === JSON.stringify(b.source)
  );
}

/**
 * `loginOnly`：只签 `siweLogin`（SIGLA-1630）。`pairedBatch`：扫码配对一批签完（SIGLA-1702）——`siweLogin` +
 * 电脑设备 agent（`sigla-<6 位>`、30 天，地址取一把临时静默档 key、结束即删）+ builder fee，原生一面一次 user presence；
 * 两份 typed data 签名用 viem 验签，登录签名照常兑换会话。HL action 只签不提交（不在测试账户名下留 agent）。
 */
export type UserLoginSelfTestVariant = "loginOnly" | "pairedBatch";

export async function runUserLoginSelfTest(
  deps: UserLoginSelfTestDeps,
  variant: UserLoginSelfTestVariant = "loginOnly",
): Promise<SelfTestCheck[]> {
  const id = variant === "pairedBatch" ? "user-login-paired-batch" : "user-login";
  if (!NATIVE_LOGIN_PLATFORMS.has(deps.platform))
    return [
      { id, pass: false, detail: `Sigla 用户登录签名仅 iOS / Android 开放（${deps.platform}）` },
    ];
  const account = activeSavedAccount(deps.accounts());
  if (account === undefined) return [{ id, pass: false, detail: "没有活跃账户" }];
  if (!deps.apiOrigin) return [{ id, pass: false, detail: "未配置 User API origin" }];

  const api = `${deps.apiOrigin}${USER_API_PATH}`;
  const master: Address = normalizeAddress(account.address);
  const ensureCurrent = () => {
    if (!sameAccount(activeSavedAccount(deps.accounts()), account))
      throw new LoginAborted("账户已切换，放弃本次登录编排");
  };
  const request = async (path: string, init: RequestInit, token?: string): Promise<unknown> => {
    const response = await deps.fetch(`${api}${path}`, {
      ...init,
      headers: {
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
    });
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok)
      throw new Error(
        `${init.method ?? "GET"} ${path} → ${response.status} ${isRecord(body) && typeof body.error === "string" ? body.error : ""}`,
      );
    return body;
  };

  // 会话凭据只在这个局部变量里；finally 尽力退出后丢弃
  let token: string | undefined;
  let deviceAgent: string | undefined;
  try {
    const challenge = await request("/auth/challenges", {
      method: "POST",
      body: JSON.stringify({ walletAddress: master }),
    });
    if (
      !isRecord(challenge) ||
      typeof challenge.challengeId !== "string" ||
      !UUID.test(challenge.challengeId) ||
      typeof challenge.message !== "string"
    )
      throw new Error("挑战响应形状不对");
    ensureCurrent();
    const loginStep: VaultBatchStep = {
      kind: "siweLogin",
      message: challenge.message,
      requestId: challenge.challengeId,
    };
    let hlTypedData: readonly HlTypedData[] = [];
    if (variant === "pairedBatch") {
      deviceAgent = await deps.createSilentKey();
      hlTypedData = pairedLoginTypedData(deviceAgent, `sigla-${deps.randomSuffix()}`, deps.now());
    }
    const steps: VaultBatchStep[] = [
      loginStep,
      ...hlTypedData.map((typedData) => ({
        kind: "typedData" as const,
        typedDataJson: JSON.stringify(typedData),
      })),
    ];
    const signatures = await deps.confirmAndSign(master, steps);
    const [signed, ...hlSignatures] = signatures;
    if (
      signatures.length !== steps.length ||
      signed?.kind !== "personalMessage" ||
      !SIGNATURE.test(signed.signature)
    )
      throw new Error("原生返回的不是一份登录签名");
    for (const [index, typedData] of hlTypedData.entries()) {
      const signature = hlSignatures[index];
      if (signature?.kind !== "typedData")
        throw new Error(`第 ${index + 2} 步不是 typed data 签名`);
      if (
        !(await deps.verifyTypedData({
          typedData,
          address: master,
          signature: signature.signature,
        }))
      )
        throw new Error(`第 ${index + 2} 步 ${typedData.primaryType} 验签失败`);
    }
    ensureCurrent();
    const session = await request("/auth/session", {
      method: "POST",
      body: JSON.stringify({ challengeId: challenge.challengeId, signature: signed.signature }),
    });
    if (
      !isRecord(session) ||
      typeof session.accessToken !== "string" ||
      !ACCESS_TOKEN.test(session.accessToken)
    )
      throw new Error("会话响应形状不对");
    token = session.accessToken;
    ensureCurrent();
    const me = await request("/me", { method: "GET" }, token);
    ensureCurrent();
    if (!isRecord(me) || typeof me.walletAddress !== "string" || typeof me.userId !== "string")
      throw new Error("/me 响应形状不对");
    const matches = normalizeAddress(me.walletAddress as Address) === master;
    return [
      {
        id,
        pass: matches,
        detail: matches
          ? `signedIn=${master} userId=${me.userId} kind=${account.source.kind}${
              hlTypedData.length > 0
                ? ` steps=${steps.length} agentName=${String(hlTypedData[0]?.message.agentName)} typedData verified`
                : ""
            }`
          : `/me 地址 ${me.walletAddress} ≠ 当前账户 ${master}`,
      },
    ];
  } catch (error) {
    return [{ id, pass: false, detail: errorDetail(error) }];
  } finally {
    if (token !== undefined) {
      const credential = token;
      token = undefined;
      await request("/auth/session", { method: "DELETE" }, credential).catch(() => undefined);
    }
    if (deviceAgent !== undefined) await deps.deleteKey(deviceAgent).catch(() => undefined);
  }
}

/** 公开测试地址（anvil #0）：「挑战绑的是别人的地址」那一条反例用它要挑战，本机从无它的 key 也无妨。 */
const FOREIGN_ADDRESS = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

/**
 * 反例：拿真实挑战逐条递给原生，每条都必须在**亮确认面之前**被拒（毫秒级返回，不弹认证）。
 * 交易 agent key / 地址错配 / 原文被改 / 挑战 ID 不符 / 登录步骤混批。
 */
export async function runUserLoginRejections(
  deps: UserLoginSelfTestDeps,
): Promise<SelfTestCheck[]> {
  if (!NATIVE_LOGIN_PLATFORMS.has(deps.platform))
    return [{ id: "user-login-rejections", pass: false, detail: "仅 iOS / Android 开放" }];
  const account = activeSavedAccount(deps.accounts());
  if (account === undefined || !deps.apiOrigin)
    return [{ id: "user-login-rejections", pass: false, detail: "需要活跃本机钱包账户" }];
  const master = normalizeAddress(account.address);
  const challengeFor = async (walletAddress: string) => {
    const response = await deps.fetch(`${deps.apiOrigin}${USER_API_PATH}/auth/challenges`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ walletAddress }),
    });
    if (!response.ok) throw new Error(`challenge → ${response.status}`);
    const body: unknown = await response.json();
    if (!isRecord(body) || typeof body.challengeId !== "string" || typeof body.message !== "string")
      throw new Error("挑战响应形状不对");
    return { challengeId: body.challengeId, message: body.message };
  };
  const expectRejected = async (
    id: string,
    signer: string,
    steps: VaultBatchStep[],
    expected: string,
  ): Promise<SelfTestCheck> => {
    const started = Date.now();
    try {
      await deps.confirmAndSign(signer, steps);
      return { id, pass: false, detail: "was signed" };
    } catch (error) {
      const detail = errorDetail(error);
      return { id, pass: detail === expected, detail: `${detail} in ${Date.now() - started}ms` };
    }
  };

  let own: Awaited<ReturnType<typeof challengeFor>>;
  let foreign: Awaited<ReturnType<typeof challengeFor>>;
  try {
    own = await challengeFor(master);
    foreign = await challengeFor(FOREIGN_ADDRESS);
  } catch (error) {
    // 拿不到真实挑战 = 后端 / 网络问题，不是原生策略结论
    return [{ id: "user-login-rejections-setup", pass: false, detail: errorDetail(error) }];
  }
  const login = (message: string, requestId: string): VaultBatchStep => ({
    kind: "siweLogin",
    message,
    requestId,
  });
  const results = [
    await expectRejected(
      "login-address-mismatch",
      master,
      [login(foreign.message, foreign.challengeId)],
      "ERR_VAULT_POLICY_REJECTED LoginNotAllowed",
    ),
    await expectRejected(
      "login-tampered-message",
      master,
      [login(`${own.message}\n`, own.challengeId)],
      "ERR_VAULT_POLICY_REJECTED LoginNotAllowed",
    ),
    await expectRejected(
      "login-wrong-purpose",
      master,
      [
        login(
          own.message.replace("/api/user/v1/auth/session", "/api/notifications/v1"),
          own.challengeId,
        ),
      ],
      "ERR_VAULT_POLICY_REJECTED LoginNotAllowed",
    ),
    await expectRejected(
      "login-challenge-id-mismatch",
      master,
      [login(own.message, foreign.challengeId)],
      "ERR_VAULT_POLICY_REJECTED LoginNotAllowed",
    ),
    await expectRejected(
      "login-mixed-batch",
      master,
      [login(own.message, own.challengeId), login(own.message, own.challengeId)],
      "ERR_VAULT_INVALID_REQUEST Batch",
    ),
  ];
  const agent = await deps.createSilentKey();
  // 扫码配对批签组合（SIGLA-1702）：登录后只准跟电脑设备 agent [+ builder fee]，且顺序固定
  const [deviceAgent, builderFee] = pairedLoginTypedData(agent, "sigla-abcd23", deps.now());
  const [mobileAgent] = pairedLoginTypedData(agent, "sigla-mobile", deps.now());
  const typedStep = (typedData: HlTypedData): VaultBatchStep => ({
    kind: "typedData",
    typedDataJson: JSON.stringify(typedData),
  });
  results.push(
    await expectRejected(
      "login-builder-fee-without-agent",
      master,
      [login(own.message, own.challengeId), typedStep(builderFee)],
      "ERR_VAULT_INVALID_REQUEST Batch",
    ),
    await expectRejected(
      "login-fee-before-agent",
      master,
      [login(own.message, own.challengeId), typedStep(builderFee), typedStep(deviceAgent)],
      "ERR_VAULT_INVALID_REQUEST Batch",
    ),
    await expectRejected(
      "login-sigla-mobile-30d",
      master,
      [login(own.message, own.challengeId), typedStep(mobileAgent)],
      "ERR_VAULT_POLICY_REJECTED AgentNotAllowed",
    ),
  );
  try {
    results.push(
      await expectRejected(
        "login-agent-key",
        agent,
        [login(own.message, own.challengeId)],
        "ERR_VAULT_POLICY_REJECTED TierMismatch",
      ),
    );
  } finally {
    await deps.deleteKey(agent);
  }
  return results;
}
