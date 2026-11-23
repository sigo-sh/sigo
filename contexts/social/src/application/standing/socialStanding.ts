import type { UserId } from "../../domain/social.types";
import {
  hasAcceptedCommunityTerms,
  isSocialSuspended,
  type SocialSettings,
} from "../../domain/socialSettings";
import type { HlTradingFact, SocialStanding } from "../../domain/standing/socialStanding";
import { readSocialSettings, type SocialSettingsStore } from "../settings/socialSettings";

/** users 侧的身份事实（social → users Conformist）；无用户（不存在 / 已注销）= null。 */
export interface SocialStandingIdentity {
  readonly createdAt: string;
  readonly walletAddress: string;
  /** 当前用户名；没设 = null。 */
  readonly username: string | null;
  readonly usernameAcquiredAt: string | null;
  readonly badge: string;
}

/** HL 成交读端：该地址有没有过成交；读失败抛错。 */
export interface HlTradingPort {
  hasTraded(address: string): Promise<boolean>;
}

export interface SocialStandingPorts {
  readonly users: { identityOf(userId: UserId): Promise<SocialStandingIdentity | null> };
  readonly settings: Pick<SocialSettingsStore, "load">;
  /** 在职运营人员目录：按绑定的运营账号查 active 运营人员 ID；未绑定 / 停用 = null。 */
  readonly operators: { activeOperatorIdOf(userId: UserId): Promise<string | null> };
  /** HL 成交读端；null = HL 未配置。 */
  readonly trading: HlTradingPort | null;
  /** 判撤权到期的时刻。 */
  readonly nowMs: number;
}

/** 账户年龄（私信请求门槛等只要这两项的读端）。 */
export interface SocialAccountAge {
  readonly registeredAtMs: number | null;
  readonly usernameAcquiredAt: string | null;
}

/** 用户名事实：已设 / 未设 / 无用户（不存在或已注销）。 */
export type UsernameState = "named" | "unnamed" | "missing";

export interface SocialStandingService {
  /** 社交身份（不碰 HL）。 */
  standingOf(userId: UserId): Promise<SocialStanding>;
  /** 用户名事实（只读 users 侧身份，与 standingOf / tradingOf 同一次合并读，不碰 SOCIAL_DB）。 */
  usernameStateOf(userId: UserId): Promise<UsernameState>;
  /** 账户年龄事实（只读 users 侧身份，不碰 SOCIAL_DB）：注册时刻 / 当前用户名取得时刻；无用户 = 两者 null。 */
  accountAgeOf(userId: UserId): Promise<SocialAccountAge>;
  /** 是否已同意当前版本社区规则（只读 SOCIAL_DB 设置行，不碰 USER_DB）。 */
  termsAcceptedOf(userId: UserId): Promise<boolean>;
  /** 该用户的 HL 成交事实：无用户 / 无钱包 ⇒ `"never"`；HL 未配置或读失败 ⇒ `"unknown"`。 */
  tradingOf(userId: UserId): Promise<HlTradingFact>;
  /** 已知钱包地址的 HL 成交事实（运营台查人：含已注销用户，身份已在手）。 */
  tradingAt(walletAddress: string): Promise<HlTradingFact>;
  /** 在职运营人员 ID（权限判据，与官方账号分开）。 */
  operatorIdOf(userId: UserId): Promise<string | null>;
}

/** 社交身份用例（SIG-30）：撤权 / 规则同意 / 官方账号 / 运营判定 / HL 成交收成唯一判据。 */
export function createSocialStanding(ports: SocialStandingPorts): SocialStandingService {
  async function tradingAt(walletAddress: string): Promise<HlTradingFact> {
    if (walletAddress === "") return "never";
    if (ports.trading === null) return "unknown";
    try {
      return (await ports.trading.hasTraded(walletAddress)) ? "traded" : "never";
    } catch (error) {
      // 未知不是无：调用方按场景决定（放权 fail closed，运营台显示未知）。
      console.error("[social-standing] hl userFills failed", error);
      return "unknown";
    }
  }

  // 同一实例（壳按请求装一次）内按 userId 合并身份读：standingOf + tradingOf 并发时只读一遍 USER_DB。
  // 不跨实例缓存——每个请求都现查。
  const identities = new Map<UserId, Promise<SocialStandingIdentity | null>>();
  function identityOf(userId: UserId): Promise<SocialStandingIdentity | null> {
    let pending = identities.get(userId);
    if (pending === undefined) {
      pending = ports.users.identityOf(userId);
      identities.set(userId, pending);
    }
    return pending;
  }

  return {
    async standingOf(userId) {
      const [identity, settings] = await Promise.all([
        identityOf(userId),
        readSocialSettings(ports.settings, userId),
      ]);
      return standingFrom(userId, identity, settings, ports.nowMs);
    },
    async usernameStateOf(userId) {
      const identity = await identityOf(userId);
      if (identity === null) return "missing";
      return identity.username === null ? "unnamed" : "named";
    },
    async accountAgeOf(userId) {
      const identity = await identityOf(userId);
      return {
        registeredAtMs: identity === null ? null : Date.parse(identity.createdAt),
        usernameAcquiredAt: identity?.usernameAcquiredAt ?? null,
      };
    },
    async termsAcceptedOf(userId) {
      return hasAcceptedCommunityTerms(await readSocialSettings(ports.settings, userId));
    },
    async tradingOf(userId) {
      const identity = await identityOf(userId);
      return identity === null ? "never" : tradingAt(identity.walletAddress);
    },
    tradingAt,
    operatorIdOf: (userId) => ports.operators.activeOperatorIdOf(userId),
  };
}

function standingFrom(
  userId: UserId,
  identity: SocialStandingIdentity | null,
  settings: SocialSettings,
  nowMs: number,
): SocialStanding {
  return {
    userId,
    registeredAtMs: identity === null ? null : Date.parse(identity.createdAt),
    usernameAcquiredAt: identity?.usernameAcquiredAt ?? null,
    suspended: isSocialSuspended(settings, nowMs),
    suspendedUntil: settings.socialSuspendedUntil,
    termsAccepted: hasAcceptedCommunityTerms(settings),
    officialAccount: identity?.badge === "official",
  };
}
