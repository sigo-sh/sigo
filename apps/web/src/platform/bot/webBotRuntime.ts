// web 壳向 `@sigla/bot` 注入的平台差异（SIGLA-1815）：bot origin、users 会话凭据读取与 401 收口、
// 浏览器前后台信号、UUID、线程本地副本。装配根（`AppRoot`）把它绑到 `botRuntimeSlot`。
import type { BotRuntime } from "@sigla/bot";
import type { ConnectorsRuntime } from "@sigla/connectors";
import { STRIPPED_REPLICA_VERSION, withoutConnectorContent } from "@sigla/connectors/shell";
import type { ExecutionTargetRuntime } from "@sigla/execution-target";
import type { ModelAccessRuntime } from "@sigla/model-access";
import type { RoutinesRuntime } from "@sigla/routines";
import type { Network } from "@sigla/shared-kernel";
import type { SkillsRuntime } from "@sigla/skills";
import type { TradeExecutionRuntime } from "@sigla/trade-execution";

import { platformRuntime } from "@/boot/platformRuntime";

import { botBaseUrl, executionBaseUrl } from "../shell/env";
import { readOwnerCredential, settleRejectedOwnerSession } from "../users/ownerSessionAccess";
import { createWebBotStore } from "./threadReplica";

// 本机唯一的加密副本存储：Bot 线程 + 私信会话 + 首页快照共库共钥（social runtime 也要同一个实例）
export const webBotStore = createWebBotStore();

const BOT_ORIGINS: Readonly<Record<Network, string>> = {
  testnet: "https://bot.testnet.sigla.pro",
  mainnet: "https://bot.sigla.pro",
};

/** 当前网络的 `apps/bot` origin；dev 构建取 `SIGLA_DEV_BACKEND` 成对注入的那个（SIGLA-1843）。 */
export function webBotOrigin(): string {
  return botBaseUrl ?? BOT_ORIGINS[platformRuntime.network.getCurrentNetwork()];
}

const EXECUTION_ORIGINS: Readonly<Record<Network, string>> = {
  testnet: "https://execution.testnet.sigla.pro",
  mainnet: "https://execution.sigla.pro",
};

/** 当前网络的 `apps/execution` origin；dev 构建取 `SIGLA_DEV_BACKEND` 成组注入的那个（SIG-89）。 */
export function webExecutionOrigin(): string {
  return executionBaseUrl ?? EXECUTION_ORIGINS[platformRuntime.network.getCurrentNetwork()];
}

export const webBotRuntime: BotRuntime = {
  botOrigin: webBotOrigin,
  // users 会话凭据的现读与 401 收口：与 strategy 共用一份（SIGLA-1978）
  readOwnerCredential,
  settleRejectedSession: settleRejectedOwnerSession,
  visibility: {
    isVisible: () => document.visibilityState === "visible",
    subscribe: (listener) => {
      const onChange = () => listener(document.visibilityState === "visible");
      document.addEventListener("visibilitychange", onChange);
      return () => document.removeEventListener("visibilitychange", onChange);
    },
  },
  randomId: () => crypto.randomUUID(),
  // 加密本地副本（ADR-0230，SIGLA-1898）：IndexedDB + AES-GCM 不可导出密钥；desktop 同一份
  threadReplica: webBotStore?.threadReplica ?? null,
  // 副本写入前去不可训练 connector 的内容（ADR-0299 §4，SIGLA-2398）：规则归 connectors，核心只认端口（SIG-234）
  replicaContentFilter: {
    strip: withoutConnectorContent,
    strippedVersion: STRIPPED_REPLICA_VERSION,
  },
  // 首页快照（ADR-0240）：与线程副本同库同钥，一起清
  homeSnapshot: webBotStore?.homeSnapshot ?? null,
};

/** 云电脑 / 桌面节点 hook 的所有者会话读取口（`@sigla/execution-target`）：与 bot 同一份会话，同 strategy 一样只带凭据读取与 401 收口。 */
export const webExecutionTargetRuntime: ExecutionTargetRuntime = {
  botOrigin: webBotOrigin,
  readOwnerCredential,
  settleRejectedSession: settleRejectedOwnerSession,
};

/** 模型凭证 hook 的所有者会话读取口（`@sigla/model-access`）：同上，与 bot 同一份会话。 */
export const webModelAccessRuntime: ModelAccessRuntime = {
  botOrigin: webBotOrigin,
  readOwnerCredential,
  settleRejectedSession: settleRejectedOwnerSession,
};

/** 连接管理 hook 的所有者会话读取口（`@sigla/connectors`）：与 bot 同一份会话与前后台信号。 */
export const webConnectorsRuntime: ConnectorsRuntime = {
  botOrigin: webBotOrigin,
  readOwnerCredential,
  settleRejectedSession: settleRejectedOwnerSession,
  visibility: webBotRuntime.visibility,
};

/** Skill 管理 hook 的所有者会话读取口（`@sigla/skills`）：同上，与 bot 同一份会话。 */
export const webSkillsRuntime: SkillsRuntime = {
  botOrigin: webBotOrigin,
  readOwnerCredential,
  settleRejectedSession: settleRejectedOwnerSession,
};

/** Routine 管理 hook 的所有者会话读取口（`@sigla/routines`）：同上，与 bot 同一份会话。 */
export const webRoutinesRuntime: RoutinesRuntime = {
  botOrigin: webBotOrigin,
  readOwnerCredential,
  settleRejectedSession: settleRejectedOwnerSession,
};

/** 交易执行环境 hook 的所有者会话读取口（`@sigla/trade-execution`）：委托 / 交易策略 / 交易审批结算直连 apps/execution，会话与 bot 同一份。 */
export const webTradeExecutionRuntime: TradeExecutionRuntime = {
  executionOrigin: webExecutionOrigin,
  readOwnerCredential,
  settleRejectedSession: settleRejectedOwnerSession,
};
