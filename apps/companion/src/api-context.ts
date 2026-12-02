import type { IncomingMessage, ServerResponse } from "node:http";

import type { Access } from "@sigo/access/server";
import type { CompanionStatus } from "@sigo/environment/contract";
import type { CoreChoice, CoreLog } from "@sigo/environment/server";
import type { InboxMarks, InboxSource, Notifications } from "@sigo/notifications/server";
import type { TerminalTarget } from "@sigo/terminals/server";

import type { AccountLinker } from "./account-link.ts";
import type { Onboarding } from "./onboarding.ts";
import type { OwnerAccessOptions } from "./owner-access.ts";
import type { TerminalImagePastes } from "./terminal-image-paste.ts";
import type { WorkbenchAccess, WorkbenchOptions } from "./workbench.ts";

// Companion API 的装配参数、已认证的调用方，以及路由表的形状（ADR-0014）。
// 路由表一行是一个路径：每类调用方各自的处理函数；没有某类调用方的处理函数时，那类调用方按 `otherCaller` 处理。

/** 本机环境的运行状态（SIGO-165）：core 选择、连接日志、Companion 状态与首次启动引导，只对本机主人开放。 */
export interface LocalRuntime {
  core: CoreChoice;
  coreLog: CoreLog;
  companion: CompanionStatus;
  onboarding: Onboarding;
}

export interface ApiOptions extends WorkbenchOptions {
  access: Access;
  imagePastes?: TerminalImagePastes;
  origin: URL;
  notifications: Notifications;
  /** 套上 Inbox 标记的 Agent 投影：Inbox 列表与 Inbox 流都读它。 */
  inbox: InboxSource;
  /** 环境侧的 Inbox 标记（已读、稍后提醒、静音）。 */
  marks: InboxMarks;
  /** 换 core 时中止这条请求里打开着的 core 流（观察、接管、文档）；返回取消关注。 */
  watchCore: (controller: AbortController) => () => void;
  /** 接力上报：本机主人（桌面）最后聚焦的终端与电脑离开状态，只有本机主人能报。 */
  handoff: {
    focus(target: TerminalTarget | null, since: number): void;
    presence(away: boolean, at: number): void;
  };
  /** 本机主人把这台电脑挂到账号（本机页面走设备码，桌面带上自己的账号会话）。 */
  accountLink: AccountLinker;
  localRuntime: LocalRuntime;
  /** 本机主人「添加手机」：签 AddDeviceTicket（`/api/access/tickets/issue`）。 */
  issueTicket: OwnerAccessOptions["issueTicket"];
}

/** 本机主人：本机浏览器或桌面主进程凭本机凭据换来的会话，全部权限，接管时各端显示「这台电脑」。 */
export interface OwnerCaller {
  kind: "owner";
  session: string;
  active: () => boolean;
}

/**
 * 传输层已认证的调用方（ADR-0014）：处理函数据此决定 holder 与权限，不感知传输。
 * - `owner`：本机主人；
 * - `device`：经中继隧道转入的受信设备，会话与证明照旧由 Access 核对（会话可能还没有，例如接入前）。
 */
export type ApiCaller = OwnerCaller | { kind: "device" };

/** 一条请求在路由里的上下文。 */
interface RouteContext {
  request: IncomingMessage;
  response: ServerResponse;
  options: ApiOptions;
  /** 请求路径（与路由表的键相同）。 */
  path: string;
}

export interface OwnerContext extends RouteContext {
  caller: OwnerCaller;
  /** 本机主人的工作台访问（接管范围、holder、生命周期）。 */
  access: WorkbenchAccess;
}

export interface DeviceContext extends RouteContext {
  /** 请求带的 AccessSession token；接入前没有。 */
  session: string | undefined;
  /** 写回 AccessSession cookie（`maxAge` 为 0 时清掉）。 */
  setSession: (token: string, maxAge: number) => void;
}

export type OwnerHandler = (context: OwnerContext) => Promise<void>;
export type DeviceHandler = (context: DeviceContext) => Promise<void>;

/**
 * 路由表的一行。某类调用方没有处理函数时：
 * - `refuse`（默认）：403 `owner_only` / `device_only`；
 * - `unknown`：当作没有这个接口，交给工作台接口（回 404 `not_found`）。
 */
export interface ApiRoute {
  owner?: OwnerHandler;
  device?: DeviceHandler;
  otherCaller?: "refuse" | "unknown";
}

/** 本机主人的工作台访问：不要设备证明，接管显示「这台电脑」，会话失效（Companion 停止）或换 core 时结束流。 */
export function ownerAccess(
  caller: OwnerCaller,
  options: Pick<ApiOptions, "watchCore">,
): WorkbenchAccess {
  return {
    // 每次兑换是一个会话：不同标签页、不同窗口各自接管，互相看到对方是「这台电脑」。
    controlScopeId: `owner:${caller.session}`,
    holder: () => ({ kind: "computer" }),
    active: caller.active,
    mayControl: caller.active,
    authorize: () => undefined,
    watch: options.watchCore,
  };
}
