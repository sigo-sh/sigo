import { join } from "node:path";

import type { BrowserContext, Page } from "@playwright/test";

import { issueLocalOwnerToken, readLocalCredential } from "../../contexts/access/src/server.ts";
import { runCompanion, skipLocalOnboarding } from "./companion-fixture.ts";
import { seedTerminalKeyboardCalibration } from "./terminal-keyboard-fixture.ts";

// 本机工作台上的环境（ADR-0014）：`sigo start` 起的真实 Companion，不挂账号、不连中继。
// 浏览器以本机主人身份进入：像 `sigo open` 一样读状态目录里的本机凭据签一次性 token，
// 在 `/api/local/session` 换成 HttpOnly cookie 放进页面所在的 BrowserContext，然后直接打开工作台地址。
// 观察、接管、Spaces、Inbox、命令面板、窗格、布局这类以浏览器为主的场景默认用它；
// 账号、中继、受信设备的场景用 `linked-environment.ts`。

/**
 * 本地呈现路径（ADR-0028）过渡期由页面开关打开：设 `SIGO_TEST_LOCAL_PRESENTATION=on` 时，本机工作台用例的页面
 * 一律打开开关，同一份 spec 在新路径上复跑（SIGO-288）。开关随 Host 删除（SIGO-295）一起去掉。
 */
export const localPresentation = process.env.SIGO_TEST_LOCAL_PRESENTATION === "on";

/** 在页面的每次导航前打开本地呈现开关（`local-channel.ts` 的 LOCAL_PRESENTATION_SWITCH）。 */
export async function openLocalPresentation(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("sigo:local-presentation", "on"));
}

/** 本地呈现路径上本页经数据通道发出的接管（测试构建的埋点 `sigoLocalTakes`），按发出顺序。 */
export async function localTakes(
  page: Page,
): Promise<{ address: string; cols: number; rows: number }[]> {
  return page.evaluate(() => {
    const takes: unknown = Reflect.get(globalThis, "sigoLocalTakes");
    return Array.isArray(takes) ? structuredClone(takes) : [];
  });
}

export interface LocalEnvironmentOptions {
  /** 测试根目录：Companion 状态放在 `<root>/state`，HOME 指到这里。 */
  root: string;
  /** Companion 的 HC_SOCKET。 */
  coreSocket: string;
  /** 额外的 core socket（SIGO_CORE_SOCKETS）。 */
  coreSockets?: string[];
  /** 透传给 Companion 的额外环境变量。 */
  env?: NodeJS.ProcessEnv;
  /**
   * 首次启动：不预置「引导已走完」，打开本机页面先出现首次启动引导（DeskCoreMissing）。默认跳过，
   * 只验工作台的用例直接进工作台；引导本身由 local-environment.spec 验。
   */
  firstLaunch?: boolean;
  /** 校准流程用例从真实初始偏好开始。 */
  uncalibratedKeyboard?: boolean;
}

export interface LocalEnvironment {
  /** Companion 与 CLI 共用的环境变量（含状态目录）。 */
  env: NodeJS.ProcessEnv;
  companion: ReturnType<typeof runCompanion>;
  /** 本机监听（本机工作台页面与同源 `/api`）。 */
  origin: string;
  environmentId: string;
  /** 这台电脑的工作台地址 `/computers/<环境 id>`（绝对地址）。 */
  href: string;
  /** 让页面所在的 BrowserContext 以本机主人身份登录（打开 href 前调用；一个 context 一个接管范围）。 */
  signIn(page: Page): Promise<void>;
  /** Node 侧的本机主人：兑换一个新会话，返回带 cookie 与 Origin 直接打本机监听的 POST。 */
  owner(): Promise<LocalOwnerFetch>;
  dispose(): Promise<void>;
}

/**
 * 给 BrowserContext 兑换一个本机主人 cookie。每次兑换是一个新会话，也就是一个独立的接管范围：
 * 两个「设备」各用自己的 BrowserContext。`stateDirectory` 是 Companion 的 `SIGO_STATE_DIR`。
 */
export async function signInLocalOwner(
  context: BrowserContext,
  stateDirectory: string,
  origin: string,
) {
  const credential = readLocalCredential(stateDirectory);
  if (!credential) throw new Error(`没有本机凭据：${stateDirectory}`);
  const response = await context.request.post(new URL("/api/local/session", origin).href, {
    headers: { Origin: origin },
    data: { token: issueLocalOwnerToken(credential) },
  });
  if (response.status() !== 200) throw new Error(`本机 token 兑换失败：${response.status()}`);
}

/** Node 侧本机主人的请求：`POST <path>`，JSON 请求体（默认 `{}`），回 Web `Response`（流体原样）。 */
export type LocalOwnerFetch = (
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) => Promise<Response>;

/**
 * Node 侧的本机主人客户端：像 `sigo open` 一样读本机凭据签一次性 token，换成 cookie 后直接打本机监听
 * （与契约测试 loopback 传输同一写法）。每次调用兑换一个新会话。
 */
export async function localOwnerFetch(
  stateDirectory: string,
  origin: string,
): Promise<LocalOwnerFetch> {
  const credential = readLocalCredential(stateDirectory);
  if (!credential) throw new Error(`没有本机凭据：${stateDirectory}`);
  const redeemed = await fetch(new URL("/api/local/session", origin), {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ token: issueLocalOwnerToken(credential) }),
  });
  if (redeemed.status !== 200) throw new Error(`本机 token 兑换失败：${redeemed.status}`);
  const cookie = redeemed.headers.getSetCookie()[0]?.split(";")[0];
  if (!cookie) throw new Error("兑换没有下发 cookie。");
  return (path, body = {}, signal) =>
    fetch(new URL(path, origin), {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
      ...(signal && { signal }),
    });
}

/** 本机页面 SPA 壳里标记的本机环境 id（`<meta name="sigo-local-environment">`）。 */
export async function readLocalEnvironmentId(origin: string) {
  const html = await (await fetch(new URL("/", origin))).text();
  const id = /<meta name="sigo-local-environment" content="([^"]+)"/.exec(html)?.[1];
  if (!id) throw new Error("本机页面没有标记环境 id。");
  return id;
}

export async function startLocalEnvironment(
  options: LocalEnvironmentOptions,
): Promise<LocalEnvironment> {
  const { root } = options;
  const stateDirectory = join(root, "state");
  if (!options.firstLaunch) skipLocalOnboarding(stateDirectory);
  // 与 linked-environment 同一份环境（继承测试进程的 SHELL、LANG 等，新建终端的登录 shell 要用），
  // 只把 HOME、状态目录和 core 指到本次根目录；不挂账号、不连中继。
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...options.env,
    HOME: root,
    SIGO_STATE_DIR: stateDirectory,
    HC_SOCKET: options.coreSocket,
    SIGO_CORE_SOCKETS: JSON.stringify(options.coreSockets ?? []),
    SIGO_PORT: "0",
  };
  delete env.SIGO_RELAY_ORIGIN;
  const companion = runCompanion(env);
  try {
    const origin = await companion.origin;
    const environmentId = await readLocalEnvironmentId(origin);
    return {
      env,
      companion,
      origin,
      environmentId,
      href: new URL(`/computers/${environmentId}`, origin).href,
      async signIn(page) {
        if (!options.uncalibratedKeyboard) await seedTerminalKeyboardCalibration(page, origin);
        if (localPresentation) await openLocalPresentation(page);
        await signInLocalOwner(page.context(), stateDirectory, origin);
      },
      owner: () => localOwnerFetch(stateDirectory, origin),
      dispose: () => companion.stop(),
    };
  } catch (error) {
    await companion.stop();
    throw error;
  }
}
