import type { SignRequestKind } from "./signRequest";

/**
 * 手机待签请求的 payload 契约（ADR-0207 §1 §2）：Web 构造 HL user-signed action 的 EIP-712 typed data，
 * 手机原样交给金库——Rust 策略表是最终判官，原生确认面所见即所签（ADR-0178）。
 *
 *   payload = { actions: [typedData, …] }   1–3 条，同一 HL 网络；签名同序回传
 *
 * 这里只做两件事：形状把关，以及「种类 ↔ 内容」一致（推送与确认面标题按种类出，内容对不上整单拒，
 * 不让标题替内容撒谎）。`summary` 只给 RN 预览行用，签的永远是 `actions` 原文。
 *
 * 没有 `vaultTransfer`：L1 action 由电脑自己的设备 agent 签（HL 允许 agent 发，
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#deposit-or-withdraw-from-a-vault）。
 *
 * `botDelegation`（SIGLA-1830）不是 typed data：payload = `{ authorization: { request, attestation, attester } }`，即 bot
 * 所有者 DO 签发的 attested 授权原文（字段契约归 `@sigla/bot`，金库按原文验 attestation）。这里只核形状、出预览行，
 * `actions` 恒空——手机把 `authorization` 交给 bot 的签名器，不经 `signTypedData`。
 */

export const MAX_PHONE_SIGN_ACTIONS = 3;
const HL_USER_SIGNED_DOMAIN = "HyperliquidSignTransaction";
const PRIMARY_PREFIX = "HyperliquidTransaction:";
const VALID_UNTIL = /^(.*) valid_until (\d{13})$/;

export interface HlUserSignedTypedData {
  readonly domain: {
    readonly name: string;
    readonly version: string;
    readonly chainId: number;
    readonly verifyingContract: string;
  };
  readonly types: Readonly<
    Record<string, readonly { readonly name: string; readonly type: string }[]>
  >;
  readonly primaryType: string;
  readonly message: Readonly<Record<string, unknown>>;
}

/** 预览行用的语义投影（不是签名内容）。 */
export type PhoneSignActionSummary =
  | {
      readonly type: "approveAgent";
      readonly agentAddress: string;
      /** 去掉 ` valid_until` 后缀的 agent 名。 */
      readonly agentName: string;
      readonly validUntil: number | null;
    }
  | { readonly type: "approveBuilderFee"; readonly maxFeeRate: string; readonly builder: string }
  | { readonly type: "withdraw"; readonly destination: string; readonly amount: string }
  | {
      /** bot 委托授权（`sigla-bot`）：激活 / 续签换 key / 撤销（顶替到丢弃地址）。 */
      readonly type: "botDelegation";
      readonly grant: BotDelegationGrant;
      readonly master: string;
      readonly agentAddress: string;
      /** 去掉 ` valid_until` 后缀的 agent 名。 */
      readonly agentName: string;
      readonly validUntil: number;
    }
  | {
      readonly type: "send";
      readonly destination: string | null;
      readonly amount: string;
      readonly token: string | null;
      /** usdClassTransfer：perp ↔ spot 本人互转。 */
      readonly toPerp: boolean | null;
    };

export const BOT_DELEGATION_GRANTS = ["activate", "rotate", "revoke"] as const;
export type BotDelegationGrant = (typeof BOT_DELEGATION_GRANTS)[number];

export type PhoneSignPayloadDecode =
  | {
      readonly ok: true;
      readonly actions: readonly HlUserSignedTypedData[];
      readonly summary: readonly PhoneSignActionSummary[];
    }
  | { readonly ok: false; readonly reason: "malformed" | "kind-mismatch" };

/** 每种请求允许的 primaryType 序列（顺序即签名顺序）。 */
const SHAPES: Record<Exclude<SignRequestKind, "botDelegation">, readonly (readonly string[])[]> = {
  enableTrading: [["ApproveAgent"], ["ApproveBuilderFee"], ["ApproveAgent", "ApproveBuilderFee"]],
  // testnet / CCTP 提现走 `sendToEvmWithData`（Arbitrum 经 CCTP 落地），legacy 走 `withdraw3`。
  withdraw: [["Withdraw"], ["SendToEvmWithData"]],
  transfer: [["UsdSend"], ["SpotSend"], ["SendAsset"], ["UsdClassTransfer"]],
  renew: [["ApproveAgent"], ["ApproveAgent", "ApproveBuilderFee"]],
  // Web「登出其他电脑」一批撤多台；金库要求撤销单独成批、名字互异（SIGLA-1702）。
  revokeDevice: [
    ["ApproveAgent"],
    ["ApproveAgent", "ApproveAgent"],
    ["ApproveAgent", "ApproveAgent", "ApproveAgent"],
  ],
  // API Wallets 撤销（SIGLA-1394）：一次一把，HL 同账户只允许一个 removal 在途（SIGLA-1700）。
  revokeAgent: [["ApproveAgent"]],
};

/** 撤销 = 同名 approveAgent 指向零地址：HL 当场移除该名字、不留新 agent（SIGLA-1394 spike）。 */
export const AGENT_REMOVAL_ADDRESS = "0x0000000000000000000000000000000000000000";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTypedData(value: unknown): HlUserSignedTypedData | null {
  if (!isRecord(value)) return null;
  const domain = value["domain"];
  const message = value["message"];
  const primaryType = value["primaryType"];
  if (
    !isRecord(domain) ||
    !isRecord(value["types"]) ||
    !isRecord(message) ||
    domain["name"] !== HL_USER_SIGNED_DOMAIN ||
    typeof domain["version"] !== "string" ||
    typeof domain["chainId"] !== "number" ||
    typeof domain["verifyingContract"] !== "string" ||
    typeof primaryType !== "string" ||
    !primaryType.startsWith(PRIMARY_PREFIX) ||
    typeof message["hyperliquidChain"] !== "string"
  )
    return null;
  return value as unknown as HlUserSignedTypedData;
}

function text(message: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = message[key];
  return typeof value === "string" ? value : null;
}

function summarize(action: HlUserSignedTypedData): PhoneSignActionSummary | null {
  const m = action.message;
  switch (action.primaryType.slice(PRIMARY_PREFIX.length)) {
    case "ApproveAgent": {
      const address = text(m, "agentAddress");
      const raw = text(m, "agentName");
      if (address === null || raw === null) return null;
      const suffix = VALID_UNTIL.exec(raw);
      return {
        type: "approveAgent",
        agentAddress: address,
        agentName: suffix?.[1] ?? raw,
        validUntil: suffix?.[2] === undefined ? null : Number(suffix[2]),
      };
    }
    case "ApproveBuilderFee": {
      const rate = text(m, "maxFeeRate");
      const builder = text(m, "builder");
      return rate === null || builder === null
        ? null
        : { type: "approveBuilderFee", maxFeeRate: rate, builder };
    }
    case "Withdraw": {
      const destination = text(m, "destination");
      const amount = text(m, "amount");
      return destination === null || amount === null
        ? null
        : { type: "withdraw", destination, amount };
    }
    case "SendToEvmWithData": {
      const destination = text(m, "destinationRecipient");
      const amount = text(m, "amount");
      return destination === null || amount === null
        ? null
        : { type: "withdraw", destination, amount };
    }
    case "UsdSend":
    case "SpotSend":
    case "SendAsset":
    case "UsdClassTransfer": {
      const amount = text(m, "amount");
      if (amount === null) return null;
      return {
        type: "send",
        destination: text(m, "destination"),
        amount,
        token: text(m, "token"),
        toPerp: typeof m["toPerp"] === "boolean" ? m["toPerp"] : null,
      };
    }
    default:
      return null;
  }
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const isGrant = (value: unknown): value is BotDelegationGrant =>
  BOT_DELEGATION_GRANTS.some((item) => item === value);
const SAFE_MS = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function decodeBotDelegation(payload: unknown): PhoneSignPayloadDecode {
  const authorization = isRecord(payload) ? payload["authorization"] : undefined;
  if (!isRecord(authorization) || !isRecord(authorization["request"]))
    return { ok: false, reason: "malformed" };
  const request = authorization["request"];
  const grant = request["kind"];
  const master = request["master"];
  const agentAddress = request["agentAddress"];
  const rawName = request["agentName"];
  const validUntil = request["validUntil"];
  if (
    typeof authorization["attestation"] !== "string" ||
    typeof request["requestId"] !== "string" ||
    !isGrant(grant) ||
    typeof master !== "string" ||
    !ADDRESS.test(master) ||
    typeof agentAddress !== "string" ||
    !ADDRESS.test(agentAddress) ||
    typeof rawName !== "string" ||
    !SAFE_MS(validUntil)
  )
    return { ok: false, reason: "malformed" };
  return {
    ok: true,
    actions: [],
    summary: [
      {
        type: "botDelegation",
        grant,
        master,
        agentAddress,
        agentName: VALID_UNTIL.exec(rawName)?.[1] ?? rawName,
        validUntil,
      },
    ],
  };
}

export function decodePhoneSignPayload(
  kind: SignRequestKind,
  payload: unknown,
): PhoneSignPayloadDecode {
  if (kind === "botDelegation") return decodeBotDelegation(payload);
  const list = isRecord(payload) ? payload["actions"] : undefined;
  if (!Array.isArray(list)) return { ok: false, reason: "malformed" };
  const raw: readonly unknown[] = list;
  if (raw.length === 0 || raw.length > MAX_PHONE_SIGN_ACTIONS)
    return { ok: false, reason: "malformed" };
  const actions = raw.map(readTypedData);
  if (actions.some((item) => item === null)) return { ok: false, reason: "malformed" };
  const typed = actions as HlUserSignedTypedData[];
  const first = typed[0] as HlUserSignedTypedData;
  if (
    typed.some(
      (item) =>
        item.domain.chainId !== first.domain.chainId ||
        item.message["hyperliquidChain"] !== first.message["hyperliquidChain"],
    )
  )
    return { ok: false, reason: "malformed" };
  const summary = typed.map(summarize);
  if (summary.some((item) => item === null)) return { ok: false, reason: "malformed" };
  const sequence = typed.map((item) => item.primaryType.slice(PRIMARY_PREFIX.length));
  const allowed = SHAPES[kind].some(
    (shape) => shape.length === sequence.length && shape.every((name, i) => sequence[i] === name),
  );
  if (!allowed) return { ok: false, reason: "kind-mismatch" };
  if (kind === "revokeDevice") {
    const names = new Set(summary.map((item) => item?.type === "approveAgent" && item.agentName));
    if (names.size !== summary.length) return { ok: false, reason: "kind-mismatch" };
  }
  // 撤销只准指向零地址：指向别的地址就是授权一把新 agent，标题「撤销」会替内容撒谎。
  if (
    kind === "revokeAgent" &&
    summary.some(
      (item) =>
        item?.type !== "approveAgent" ||
        item.agentAddress.toLowerCase() !== AGENT_REMOVAL_ADDRESS ||
        item.agentName === "",
    )
  )
    return { ok: false, reason: "kind-mismatch" };
  return { ok: true, actions: typed, summary: summary as PhoneSignActionSummary[] };
}
