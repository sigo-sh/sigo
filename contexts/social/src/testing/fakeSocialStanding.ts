// 社交身份的内存摆设（SIG-30）：内存 users / settings / operators / HL 成交，可注入 HL 抛错与 HL 未配置。
// 跑的是真 `createSocialStanding`，只把四个端口换成内存实现。
import {
  createSocialStanding,
  type SocialStandingIdentity,
  type SocialStandingService,
} from "../application/standing/socialStanding";
import type { UserId } from "../domain/social.types";
import type { SocialSettings } from "../domain/socialSettings";

export interface FakeSocialStandingOptions {
  /** `"unconfigured"` = HL 未配置（trading 端口为 null）；`"throws"` = 每次读都抛错。默认 `"ok"`。 */
  readonly hl?: "ok" | "throws" | "unconfigured";
  readonly nowMs?: number;
}

export interface FakeSocialStanding {
  readonly standing: SocialStandingService;
  readonly users: Map<UserId, SocialStandingIdentity>;
  readonly settings: Map<UserId, SocialSettings>;
  readonly operators: Map<UserId, string>;
  /** 有过成交的钱包地址。 */
  readonly tradedAddresses: Set<string>;
  /** HL 读端被调用的次数（含抛错的那次）。 */
  hlCalls(): number;
}

export function createFakeSocialStanding(
  options: FakeSocialStandingOptions = {},
): FakeSocialStanding {
  const users = new Map<UserId, SocialStandingIdentity>();
  const settings = new Map<UserId, SocialSettings>();
  const operators = new Map<UserId, string>();
  const tradedAddresses = new Set<string>();
  let calls = 0;
  const hl = options.hl ?? "ok";
  const standing = createSocialStanding({
    users: { identityOf: (userId) => Promise.resolve(users.get(userId) ?? null) },
    settings: { load: (userId) => Promise.resolve(settings.get(userId) ?? null) },
    operators: { activeOperatorIdOf: (userId) => Promise.resolve(operators.get(userId) ?? null) },
    trading:
      hl === "unconfigured"
        ? null
        : {
            hasTraded(address) {
              calls += 1;
              if (hl === "throws") return Promise.reject(new Error("hl userFills 502"));
              return Promise.resolve(tradedAddresses.has(address));
            },
          },
    nowMs: options.nowMs ?? Date.now(),
  });
  return { standing, users, settings, operators, tradedAddresses, hlCalls: () => calls };
}
