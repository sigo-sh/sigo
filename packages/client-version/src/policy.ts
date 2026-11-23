import { isSemver, NATIVE_PLATFORMS, type NativePlatform } from "./appVersion";

/**
 * 最低版本线（ADR-0319 §6 / ADR-0357，`packages/client-version/policy.json`，CODEOWNERS = 大佬）。按 HL 网络分两行：mainnet / testnet 是两个
 * App（ADR-0303）、两条桌面渠道，发版节奏各自独立，一条线管不住两边。web 不存线（Worker 按发布序号算，见 `hono.ts`）。
 * `emergency.reason` 写了才允许把线抬过支持窗口（`checkPolicyWindow`）。
 */

export type ClientNetwork = "mainnet" | "testnet";
export const CLIENT_NETWORKS: readonly ClientNetwork[] = ["mainnet", "testnet"];

export type PlatformFloors = Readonly<Record<NativePlatform, string>>;

export interface ClientVersionPolicy {
  readonly mainnet: PlatformFloors;
  readonly testnet: PlatformFloors;
  readonly emergency?: { readonly reason: string };
}

export function isClientNetwork(value: unknown): value is ClientNetwork {
  return value === "mainnet" || value === "testnet";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFloors(raw: unknown, network: ClientNetwork): PlatformFloors {
  if (!isRecord(raw)) throw new Error(`policy.json：${network} 须是对象`);
  const extra = Object.keys(raw).filter((key) => !(NATIVE_PLATFORMS as string[]).includes(key));
  if (extra.length > 0) throw new Error(`policy.json：${network} 有未知平台 ${extra.join(", ")}`);
  const floors = {} as Record<NativePlatform, string>;
  for (const platform of NATIVE_PLATFORMS) {
    const value = raw[platform];
    if (typeof value !== "string" || !isSemver(value))
      throw new Error(
        `policy.json：${network}.${platform} 须是 x.y.z，收到 ${JSON.stringify(value)}`,
      );
    floors[platform] = value;
  }
  return floors;
}

/** 严格解析（文件是人改的，拼错字段宁可红）。 */
export function parseClientVersionPolicy(raw: unknown): ClientVersionPolicy {
  if (!isRecord(raw)) throw new Error("policy.json 须是对象");
  const extra = Object.keys(raw).filter(
    (key) => key !== "mainnet" && key !== "testnet" && key !== "emergency",
  );
  if (extra.length > 0) throw new Error(`policy.json 有未知字段 ${extra.join(", ")}`);
  const policy: { -readonly [K in keyof ClientVersionPolicy]: ClientVersionPolicy[K] } = {
    mainnet: parseFloors(raw["mainnet"], "mainnet"),
    testnet: parseFloors(raw["testnet"], "testnet"),
  };
  const emergency = raw["emergency"];
  if (emergency !== undefined) {
    if (
      !isRecord(emergency) ||
      typeof emergency["reason"] !== "string" ||
      emergency["reason"].trim() === ""
    )
      throw new Error("policy.json：emergency 须是 { reason: <非空说明> }");
    policy.emergency = { reason: emergency["reason"] };
  }
  return policy;
}
