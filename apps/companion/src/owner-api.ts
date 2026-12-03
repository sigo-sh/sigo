import { OWNER_ACCESS_PATHS } from "@sigo/access/contract";
import {
  ACCOUNT_LINK_PATH,
  ACCOUNT_LINK_STATUS_PATH,
  accountLinkRequestSchema,
  COMPANION_STATUS_PATH,
  CORE_LOG_PATH,
  CORE_POWER_PATH,
  CORE_SELECT_PATH,
  CORE_STATE_PATH,
  corePowerEventSchema,
  coreSelectRequestSchema,
  LOCAL_ENVIRONMENT_PATH,
  ONBOARDING_COMPLETE_PATH,
  ONBOARDING_PATH,
} from "@sigo/environment/contract";
import { environmentName } from "@sigo/environment/server";
import { readRelayOrigin } from "@sigo/relay/contract";
import { HANDOFF_PATHS, handoffFocusSchema, handoffPresenceSchema } from "@sigo/terminals/contract";

import type { ApiRoute, OwnerContext, OwnerHandler } from "./api-context.ts";
import { readJson, reject, send } from "./http-io.ts";
import { handleOwnerAccess } from "./owner-access.ts";

// 只对本机主人开放的接口（ADR-0014）：挂账号与环境身份、本机运行状态（core 选择、连接日志、Companion 状态、
// 首次启动引导）、接力上报，以及 `/api/access/*` 的设备管理与「添加手机」。受信设备调这些一律 403 `owner_only`，
// 接力上报除外：受信设备没有这组接口（404），与契约测试一致。

/** 不读请求体、直接回 200 的读接口。 */
function read(reply: (context: OwnerContext) => object | Promise<object>): OwnerHandler {
  return async (context) => {
    context.request.resume();
    return send(context.response, 200, await reply(context));
  };
}

const linkAccount: OwnerHandler = async ({ request, response, options }) => {
  const parsed = accountLinkRequestSchema.safeParse(await readJson(request));
  const service = parsed.success ? readRelayOrigin(parsed.data.service) : undefined;
  if (!parsed.success || !service) return reject(response, 400, "invalid_request");
  const { bearer } = parsed.data;
  return send(
    response,
    200,
    bearer
      ? await options.accountLink.link(service, bearer)
      : await options.accountLink.start(service),
  );
};

const selectCore: OwnerHandler = async ({ request, response, options }) => {
  const parsed = coreSelectRequestSchema.safeParse(await readJson(request));
  if (!parsed.success) return reject(response, 400, "invalid_request");
  try {
    return send(response, 200, {
      outcome: await options.localRuntime.core.select(parsed.data.socket),
    });
  } catch (error: unknown) {
    // 相对路径等非法 socket：按非法请求拒绝；其余（写状态目录失败）照常上抛成 500。
    if (error instanceof TypeError) return reject(response, 400, "invalid_request");
    throw error;
  }
};

// 接力（ADR-0007、ADR-0014）：桌面窗口报最后聚焦的终端，桌面主进程报锁屏 / 空闲；时间来自同一台电脑的时钟。
const reportFocus: OwnerHandler = async ({ request, response, options }) => {
  const focus = handoffFocusSchema.safeParse(await readJson(request));
  if (!focus.success) return reject(response, 400, "invalid_request");
  options.handoff.focus(focus.data.terminal, focus.data.since);
  return send(response, 200, { reported: true });
};

const reportPresence: OwnerHandler = async ({ request, response, options }) => {
  const presence = handoffPresenceSchema.safeParse(await readJson(request));
  if (!presence.success) return reject(response, 400, "invalid_request");
  options.handoff.presence(presence.data.away, presence.data.at);
  return send(response, 200, { reported: true });
};

/** 桌面主进程上报的系统睡眠/唤醒事件（SIGO-257）：睡眠不计连续失败，唤醒立即复核本机 core 会话。 */
const reportCorePower: OwnerHandler = async ({ request, response, options }) => {
  const parsed = corePowerEventSchema.safeParse(await readJson(request));
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const state = await options.coreSessions.notifyPower(parsed.data.event, parsed.data.at);
  return send(response, 200, { ok: true, state });
};

/** 设备管理与「添加手机」（`/api/access/*`）：语义在 owner-access.ts。 */
const ownerAccessApi: OwnerHandler = async ({ request, response, options, path }) => {
  const reply = await handleOwnerAccess(path, await readJson(request), options);
  if (!reply) return reject(response, 404, "not_found");
  return send(response, reply.status, reply.body);
};

/** 本机主人接口的路由。 */
export const OWNER_ROUTES: Readonly<Record<string, ApiRoute>> = {
  [LOCAL_ENVIRONMENT_PATH]: {
    owner: read(({ options }) => ({ id: options.environmentId, name: environmentName() })),
  },
  [ACCOUNT_LINK_PATH]: { owner: linkAccount },
  [ACCOUNT_LINK_STATUS_PATH]: { owner: read(({ options }) => options.accountLink.status()) },
  [CORE_STATE_PATH]: { owner: read(({ options }) => options.localRuntime.core.state()) },
  [CORE_SELECT_PATH]: { owner: selectCore },
  [CORE_LOG_PATH]: {
    owner: read(({ options }) => ({ entries: options.localRuntime.coreLog.entries() })),
  },
  [CORE_POWER_PATH]: { owner: reportCorePower },
  [COMPANION_STATUS_PATH]: { owner: read(({ options }) => options.localRuntime.companion) },
  [ONBOARDING_PATH]: { owner: read(({ options }) => options.localRuntime.onboarding.state()) },
  [ONBOARDING_COMPLETE_PATH]: {
    owner: read(({ options }) => options.localRuntime.onboarding.complete()),
  },
  [HANDOFF_PATHS.focus]: { owner: reportFocus, otherCaller: "unknown" },
  [HANDOFF_PATHS.presence]: { owner: reportPresence, otherCaller: "unknown" },
  ...Object.fromEntries(
    Object.values(OWNER_ACCESS_PATHS).map((path) => [path, { owner: ownerAccessApi }]),
  ),
};
