import { readWebHandoff } from "@sigo/accounts/contract";
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { redirect, type ParsedLocation } from "@tanstack/react-router";
import { z } from "zod";

import {
  AccountSessionExpired,
  readAccountEnvironments,
  readAccountSession,
  readDeviceReview,
  redeemHandoff,
} from "./account-api.ts";
import { selectedService } from "./service-choice.ts";

// 账号路径的路由数据与认证守卫：会话与「我的电脑」由路由 loader 预取，组件用 useSuspenseQuery 读同一份缓存。
// 未登录访问受保护页面时去 /login 并带上原地址；第三方登录的落点固定是服务配置的 Web 首页（服务不接受跳转地址），
// 所以原地址在点登录按钮时记进本标签页的 sessionStorage，交接回来后由守卫取出跳回去。

/** 登录页顶部的一次性提示（经 history state 带到 `/login`）：第三方登录没完成，或刚删除了账号。 */
export type AccountNotice = "sign-in-failed" | "account-deleted";

/** history state 是外部输入（刷新后由浏览器读回），只认这两个值。 */
export function readAccountNotice(value: unknown): AccountNotice | undefined {
  return value === "sign-in-failed" || value === "account-deleted" ? value : undefined;
}

/**
 * 账号会话：读一次后常驻缓存，不过期也不回收。工作台里没有会话的订阅者，按默认 5 分钟回收的话，
 * 之后每次导航守卫都要阻塞重取，一次取失败就把整页换成错误态（侧栏、Inbox、终端流全部卸载）。
 * 会话变化都有显式入口：退出、删号与服务判定失效时置空，登录交接和账号错误态重试时移除重读。
 */
export function accountSessionQuery(service: URL) {
  return queryOptions({
    queryKey: ["account", service.origin],
    queryFn: ({ signal }) => readAccountSession(service, signal),
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

/** 状态刷新间隔：Companion 心跳 10 秒上报一次延迟。 */
const STATUS_REFRESH_MS = 10_000;

/** 账号的电脑配额与已挂的环境（「我的电脑」）。 */
export function accountEnvironmentsQuery(service: URL) {
  return queryOptions({
    queryKey: ["account-environments", service.origin],
    queryFn: ({ signal }) => readAccountEnvironments(service, signal),
    retry: false,
    refetchInterval: STATUS_REFRESH_MS,
  });
}

/**
 * `sigo login` 短码的当前状态；短码过期或无效时为 null（React Query 不接受 undefined 作数据）。
 * 读取即认领短码；结果只读一次，不随窗口聚焦重读。
 */
export function deviceReviewQuery(service: URL, userCode: string) {
  return queryOptions({
    queryKey: ["device-review", service.origin, userCode],
    queryFn: async ({ signal }) => (await readDeviceReview(service, userCode, signal)) ?? null,
    retry: false,
    staleTime: Infinity,
  });
}

/**
 * 应用内地址（`/` 开头的 path + search）：不能是 `//host` 或 `/\host` 这类协议相对地址，也不回到登录页本身。
 * 地址栏和 sessionStorage 读回的值都是外部输入，经它校验后才用于跳转。
 */
export const returnPathSchema = z
  .string()
  .max(2048)
  .regex(/^\/(?![/\\])[^\s\\]*$/)
  .refine((path) => !/^\/login(?:[/?#]|$)/.test(path));

const RETURN_KEY = "sigo-sign-in-return:";

/** 点登录按钮时记下登录后要回到的地址；存储不可用时登录后回「我的电脑」。 */
export function saveReturnPath(service: URL, path: string | undefined) {
  try {
    if (path) sessionStorage.setItem(RETURN_KEY + service.origin, path);
    else sessionStorage.removeItem(RETURN_KEY + service.origin);
  } catch {
    // 存储被禁用：登录仍能完成，只是回到「我的电脑」。
  }
}

/**
 * 登录后可以回去的地址：应用内地址，且指向同一台服务（地址里的 `service` 缺省时按官方服务算）。
 * 在服务 A 登录不能借 `redirect` 跳到服务 B 的页面；不合格时返回 undefined，调用方回「我的电脑」。
 */
export function returnPathFor(service: URL, path: unknown): string | undefined {
  const parsed = returnPathSchema.safeParse(path);
  if (!parsed.success) return undefined;
  const target = new URL(parsed.data, "http://app.invalid").searchParams.get("service");
  const targetService = selectedService(target === null ? {} : { service: target });
  return targetService?.origin === service.origin ? parsed.data : undefined;
}

/** 同一个交接结果（按地址片段）只取一次存储；守卫重跑或并发时拿到同一个地址，不会第二次读到空而回首页。 */
const takenReturnPaths = new Map<string, string | undefined>();

/** 取出并清掉登录前记下的地址；没有或不合格时返回 undefined。 */
function takeReturnPath(service: URL, handoffKey: string): string | undefined {
  const key = RETURN_KEY + service.origin;
  const cacheKey = `${service.origin}${handoffKey}`;
  if (takenReturnPaths.has(cacheKey)) return takenReturnPaths.get(cacheKey);
  let saved: string | null = null;
  try {
    saved = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
  } catch {
    // 存储不可用：登录后回「我的电脑」。
  }
  const path = returnPathFor(service, saved);
  takenReturnPaths.set(cacheKey, path);
  return path;
}

/** 原地址：只有 `service` 的首页不必带回（登录后默认就去那里）。 */
function returnPathOf(location: ParsedLocation): string | undefined {
  const path = location.pathname + location.searchStr;
  if (location.pathname === "/" && Object.keys(location.search).every((key) => key === "service"))
    return undefined;
  const parsed = returnPathSchema.safeParse(path);
  return parsed.success ? parsed.data : undefined;
}

/**
 * 认证守卫（受保护路由的 `beforeLoad`）：
 * - 地址片段带登录交接结果时先兑换，成功后回到登录前记下的地址（片段里的一次性 token 不留在地址栏），失败回登录页并提示；
 * - 未登录时去 `/login`，`redirect` 带上原地址。
 * 没有可用服务时不拦，由页面提示从服务链接进入。
 */
export async function requireAccount({
  queryClient,
  service,
  location,
}: {
  queryClient: QueryClient;
  service: URL | undefined;
  location: ParsedLocation;
}): Promise<void> {
  if (!service) return;
  const session = accountSessionQuery(service);
  const handoff = readWebHandoff(location.hash);
  if (handoff) {
    const failed = await redeemHandoff(service, handoff);
    const back = takeReturnPath(service, location.hash);
    if (failed)
      throw redirect({
        to: "/login",
        search: { redirect: back },
        state: { accountNotice: "sign-in-failed" },
        replace: true,
      });
    queryClient.removeQueries({ queryKey: session.queryKey });
    throw back
      ? redirect({ href: back, replace: true })
      : redirect({ to: "/", search: {}, replace: true });
  }
  if (!(await queryClient.ensureQueryData(session))) throw toSignIn(location);
}

function toSignIn(location: ParsedLocation) {
  return redirect({ to: "/login", search: { redirect: returnPathOf(location) }, replace: true });
}

/**
 * 账号路由的 loader 包一层：服务说会话已失效（AccountSessionExpired，本地 token 已清）时，
 * 把缓存里的会话也置空再去登录页，守卫下次不会再信任旧会话；其他错误原样抛给错误态。
 */
export async function withAccountSession<T>(
  {
    queryClient,
    service,
    location,
  }: { queryClient: QueryClient; service: URL; location: ParsedLocation },
  load: () => Promise<T>,
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (!(error instanceof AccountSessionExpired)) throw error;
    queryClient.setQueryData(accountSessionQuery(service).queryKey, null);
    throw toSignIn(location);
  }
}
