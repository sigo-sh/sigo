import type { IncomingMessage, ServerResponse } from "node:http";

import { OWNER_ACCESS_PREFIX } from "@sigo/access/contract";
import { accessSessionCookie, type LocalOwnerAuth } from "@sigo/access/server";
import { TERMINAL_IMAGE_PASTE_PATH, TERMINAL_IMAGE_REQUEST_BYTES } from "@sigo/terminals/contract";
import { z } from "zod";

import {
  ownerAccess,
  type ApiCaller,
  type ApiOptions,
  type ApiRoute,
  type OwnerCaller,
} from "./api-context.ts";
import { DEVICE_ROUTES, deviceAccess } from "./device-api.ts";
import { readJson, reject, send, workbenchRequest, writeResponse } from "./http-io.ts";
import { INBOX_ROUTES } from "./inbox-api.ts";
import { OWNER_ROUTES } from "./owner-api.ts";
import { handleWorkbenchApi, MAX_WORKBENCH_BODY_BYTES } from "./workbench.ts";

export type { ApiCaller, ApiOptions, LocalRuntime } from "./api-context.ts";

// Companion API 入口（ADR-0014）：一张路由表「路径 → 调用方类型 → 处理函数」。传输层（本机监听、中继隧道）已认证
// 调用方；路由表里没有的路径都是工作台接口（终端目录、画面流、输入、接管、布局……），两类调用方共用一份实现，
// 只是访问方式（证明、holder、生命周期）不同。

/** 路由表：本机主人接口、受信设备接入与 Access、Inbox 与推送登记。 */
const API_ROUTES: Readonly<Record<string, ApiRoute>> = {
  ...OWNER_ROUTES,
  ...DEVICE_ROUTES,
  ...INBOX_ROUTES,
  [TERMINAL_IMAGE_PASTE_PATH]: {
    owner: async (context) => {
      if (!context.options.imagePastes) return reject(context.response, 404, "not_found");
      const body = await readJson(context.request, TERMINAL_IMAGE_REQUEST_BYTES);
      await context.options.imagePastes.handle(context, body);
    },
  },
};

/**
 * `/api/access/` 下路由表里没有的路径：受信设备照样 403 `owner_only`（整组都只属于本机主人），
 * 本机主人按未知接口交给工作台接口（404）。
 */
const OWNER_ACCESS_UNKNOWN: ApiRoute = {
  owner: ({ request, response, options, access }) => workbench(request, response, options, access),
};

function routeOf(path: string): ApiRoute | undefined {
  if (Object.hasOwn(API_ROUTES, path)) return API_ROUTES[path];
  return path.startsWith(OWNER_ACCESS_PREFIX) ? OWNER_ACCESS_UNKNOWN : undefined;
}

async function workbench(
  request: IncomingMessage,
  response: ServerResponse,
  options: ApiOptions,
  access: Parameters<typeof handleWorkbenchApi>[2],
): Promise<void> {
  return writeResponse(
    response,
    await handleWorkbenchApi(workbenchRequest(request, response), options, access),
  );
}

export async function handleApi(
  request: IncomingMessage,
  response: ServerResponse,
  caller: ApiCaller,
  options: ApiOptions,
): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return reject(response, 405, "method_not_allowed");
  }
  // 请求体上限与桌面协议、中继隧道一致：超过就 413，不交给任何接口（工作台 API 契约测试）。
  const path = request.url ?? "/";
  const limit =
    path === TERMINAL_IMAGE_PASTE_PATH && caller.kind === "owner"
      ? TERMINAL_IMAGE_REQUEST_BYTES
      : MAX_WORKBENCH_BODY_BYTES;
  if (Number(request.headers["content-length"]) > limit) {
    request.resume();
    return reject(response, 413, "payload_too_large");
  }
  const route = routeOf(path);
  if (caller.kind === "owner") return handleOwner(request, response, caller, options, path, route);
  return handleDevice(request, response, options, path, route);
}

async function handleOwner(
  request: IncomingMessage,
  response: ServerResponse,
  caller: OwnerCaller,
  options: ApiOptions,
  path: string,
  route: ApiRoute | undefined,
): Promise<void> {
  const access = ownerAccess(caller, options);
  if (route?.owner) return route.owner({ request, response, options, path, caller, access });
  if (route && route.otherCaller !== "unknown") {
    request.resume();
    return reject(response, 403, "device_only");
  }
  return workbench(request, response, options, access);
}

async function handleDevice(
  request: IncomingMessage,
  response: ServerResponse,
  options: ApiOptions,
  path: string,
  route: ApiRoute | undefined,
): Promise<void> {
  const cookie = accessSessionCookie(options.origin);
  const context = {
    request,
    response,
    options,
    path,
    session: cookie.read(request.headers.cookie),
    setSession(token: string, maxAge: number) {
      response.setHeader("Set-Cookie", cookie.set(token, maxAge));
    },
  };
  if (route?.device) return route.device(context);
  if (route && route.otherCaller !== "unknown") {
    request.resume();
    return reject(response, 403, "owner_only");
  }
  return workbench(request, response, options, deviceAccess(context));
}

const localSessionSchema = z.object({ token: z.string().max(200) });

/**
 * 本机认证端点 `POST /api/local/session {token}`：一次性 token 换本机主人 cookie。
 * token 无效、过期或已兑换过一律 403，不区分原因。Host / Origin 已由监听入口核对。
 */
export async function handleLocalSession(
  request: IncomingMessage,
  response: ServerResponse,
  localOwner: LocalOwnerAuth,
): Promise<void> {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return reject(response, 405, "method_not_allowed");
  }
  const parsed = localSessionSchema.safeParse(await readJson(request));
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const session = localOwner.redeem(parsed.data.token);
  if (!session) return reject(response, 403, "invalid_token");
  response.setHeader("Set-Cookie", localOwner.setCookie(session));
  return send(response, 200, { owner: true });
}
