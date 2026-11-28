import {
  ACCOUNT_LINK_PATH,
  ACCOUNT_LINK_STATUS_PATH,
  accountLinkStatusSchema,
  LOCAL_ENVIRONMENT_PATH,
  localEnvironmentSchema,
  type AccountLinkStatus,
  type LocalEnvironment,
} from "@sigo/environment/contract";
import type { z } from "zod";

import type { OwnerSession } from "./companion-client.ts";

// 主进程要的环境信息与挂账号都经本机主人 API 问 Companion（ADR-0014）：主进程不读写环境状态目录，
// 挂账号与本机页面、`sigo login` 是同一个实现，挂上后由 Companion 自己重连中继（不经宿主消息）。
// 不依赖 Electron，单测直接对一个真实 Companion 跑。

/** 挂账号最多等这么久（Companion 再等账号服务最多 10 秒）。 */
const LINK_TIMEOUT_MS = 20_000;

export class CompanionRefused extends Error {
  constructor(path: string, status: number) {
    super(`Companion ${path} ${status}`);
    this.name = "CompanionRefused";
  }
}

async function post<T>(
  session: OwnerSession,
  path: string,
  json: unknown,
  schema: z.ZodType<T>,
  signal: AbortSignal,
): Promise<T> {
  const response = await session.fetch({
    method: "POST",
    path,
    contentType: "application/json",
    body: new TextEncoder().encode(JSON.stringify(json)),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new CompanionRefused(path, response.status);
  }
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) throw new CompanionRefused(path, response.status);
  return parsed.data;
}

/** 这台电脑的环境（经本机主人会话访问状态目录上在服务的 Companion）。 */
export class CompanionEnvironment {
  readonly #session: OwnerSession;
  #local: Promise<LocalEnvironment> | undefined;

  constructor(session: OwnerSession) {
    this.#session = session;
  }

  /** 环境 id 与名字：一个状态目录上不变，拿到一次就缓存；失败不缓存，下次重问。 */
  local(): Promise<LocalEnvironment> {
    this.#local ??= post(
      this.#session,
      LOCAL_ENVIRONMENT_PATH,
      {},
      localEnvironmentSchema,
      AbortSignal.timeout(LINK_TIMEOUT_MS),
    ).catch((error: unknown) => {
      this.#local = undefined;
      throw error;
    });
    return this.#local;
  }

  /** 这台电脑此刻挂着的账号（`linked`）与最近一轮挂账号的结果。 */
  linkStatus(signal: AbortSignal): Promise<AccountLinkStatus> {
    return post(this.#session, ACCOUNT_LINK_STATUS_PATH, {}, accountLinkStatusSchema, signal);
  }

  /** 用桌面账号会话把这台电脑挂到账号；回复时这一轮已结束，挂上了 Companion 已在重连中继。 */
  link(service: URL, bearer: string): Promise<AccountLinkStatus> {
    return post(
      this.#session,
      ACCOUNT_LINK_PATH,
      { service: service.origin, bearer },
      accountLinkStatusSchema,
      AbortSignal.timeout(LINK_TIMEOUT_MS),
    );
  }
}
