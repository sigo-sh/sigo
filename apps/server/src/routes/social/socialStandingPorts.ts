/**
 * 社交身份（SIG-30）的壳装配：USER_DB 用户行 / 卡片 / 用户名取得时刻、SOCIAL_DB 设置行、运营人员目录
 * （`operatorPersona.ts` 的 60 秒边缘缓存）、HL `userFills` 读端，装成 `@sigla/social/server` 的 `createSocialStanding`。
 * 路由按请求上下文装（`socialStanding(c)`），扇出分片 DO 按 `this.env` 装（`socialStandingFromEnv`）——同一组 adapter。
 * 绑定缺失只在真用到那个端口时才 503（扇出只问运营判定，不需要 SOCIAL_DB）。
 */
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import {
  createD1SocialSettingsRepository,
  createHlTradingHistory,
  createSocialStanding,
  type SocialStandingPorts,
  type SocialStandingService,
} from "@sigla/social/server";
import { createD1UserRepository } from "@sigla/users/server";

import type { Env, ServerEnv } from "../../bindings";
import { avatarUrlResolver } from "../users/avatarStorage";
import { followCountSource } from "../users/followCounts";
import { resolvePersonaOperatorId } from "./operatorPersona";

function required<T>(binding: T | undefined): T {
  if (binding === undefined) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return binding;
}

function socialStandingPorts(env: Env, nowMs: number): SocialStandingPorts {
  return {
    users: {
      async identityOf(userId) {
        const repository = createD1UserRepository(
          required(env.USER_DB).withSession("first-primary"),
          avatarUrlResolver(env),
          followCountSource(env),
        );
        // findUser 只认未注销用户；注销 = 无用户行。
        const [user, [card], usernameAcquiredAt] = await Promise.all([
          repository.findUser(userId),
          repository.findUserCards([userId]),
          repository.findUsernameAcquiredAt(userId),
        ]);
        if (user === null) return null;
        return {
          createdAt: user.createdAt,
          walletAddress: user.walletAddress,
          username: user.username,
          usernameAcquiredAt,
          badge: card?.badge ?? "none",
        };
      },
    },
    settings: {
      load: (userId) =>
        createD1SocialSettingsRepository(required(env.SOCIAL_DB).withSession("first-primary")).load(
          userId,
        ),
    },
    operators: {
      activeOperatorIdOf: (userId) => resolvePersonaOperatorId(env.USER_DB, userId, nowMs),
    },
    trading:
      env.HYPERLIQUID_API_URL === undefined
        ? null
        : createHlTradingHistory(env.HYPERLIQUID_API_URL),
    nowMs,
  };
}

/** 扇出分片 DO 等无请求上下文的地方：按 env 装。 */
export function socialStandingFromEnv(env: Env, nowMs: number): SocialStandingService {
  return createSocialStanding(socialStandingPorts(env, nowMs));
}

/** 路由用：时间取 `c.get("nowMs")`。 */
export function socialStanding(c: Context<ServerEnv>): SocialStandingService {
  return socialStandingFromEnv(c.env, c.get("nowMs"));
}
