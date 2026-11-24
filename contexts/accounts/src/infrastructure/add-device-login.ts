import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

import {
  ADD_DEVICE_LOGIN_LIFETIME_MS,
  ADD_DEVICE_LOGIN_PATH,
  addDeviceLoginTokenSchema,
} from "../contract.ts";

// 「添加手机」的一次性账号登录交接：桌面凭自己的会话签一张凭据放进二维码，手机兑换后得到同一账号的
// 一条新会话。凭据只存 SHA-256 摘要，消费走 better-auth 的原子 consumeVerificationValue（并发兑换只有一个成功）。
// 和 one-time-token 插件不同：那里兑换的是签发方自己的会话，手机若拿到桌面那条会话，在手机上退出会把桌面也登出。

const tokenBodySchema = z.object({ token: addDeviceLoginTokenSchema });
const IDENTIFIER_PREFIX = "add-device-login:";

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function identifier(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return IDENTIFIER_PREFIX + base64url(new Uint8Array(digest));
}

/** better-auth 插件：`issue`（要会话）、`redeem`（凭凭据）、`cancel`（要会话）。 */
export function addDeviceLogin(): BetterAuthPlugin {
  return {
    id: "herdbeat-add-device-login",
    endpoints: {
      issueAddDeviceLogin: createAuthEndpoint(
        `${ADD_DEVICE_LOGIN_PATH}/issue`,
        { method: "POST", use: [sessionMiddleware] },
        async (ctx) => {
          const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
          const expiresAt = Date.now() + ADD_DEVICE_LOGIN_LIFETIME_MS;
          await ctx.context.internalAdapter.createVerificationValue({
            identifier: await identifier(token),
            value: ctx.context.session.user.id,
            expiresAt: new Date(expiresAt),
          });
          return ctx.json({ token, expiresAt });
        },
      ),
      redeemAddDeviceLogin: createAuthEndpoint(
        `${ADD_DEVICE_LOGIN_PATH}/redeem`,
        { method: "POST", body: tokenBodySchema },
        async (ctx) => {
          // 过期的行同样被删掉并返回 null：凭据不会在过期后被重放。
          const consumed = await ctx.context.internalAdapter.consumeVerificationValue(
            await identifier(ctx.body.token),
          );
          const user = consumed && (await ctx.context.internalAdapter.findUserById(consumed.value));
          if (!user) throw ctx.error("UNAUTHORIZED", { message: "Invalid add-device login." });
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ user: { id: user.id, name: user.name, email: user.email } });
        },
      ),
      cancelAddDeviceLogin: createAuthEndpoint(
        `${ADD_DEVICE_LOGIN_PATH}/cancel`,
        { method: "POST", body: tokenBodySchema, use: [sessionMiddleware] },
        async (ctx) => {
          const key = await identifier(ctx.body.token);
          const found = await ctx.context.internalAdapter.findVerificationValue(key);
          // 只能作废自己账号签出的凭据；不存在或已用过也算作废成功。
          if (found?.value === ctx.context.session.user.id)
            await ctx.context.internalAdapter.consumeVerificationValue(key);
          return ctx.json({ cancelled: true });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
