// mobile 壳向 `@sigla/bot` 注入的平台差异（SIGLA-1814）：bot origin、users 会话凭据读取与 401 收口、
// RN 前后台信号、UUID、加密本地副本（SIGLA-1899）。装配根 `MobileRuntimeProvider` 把它绑到 `botRuntimeSlot`。
import { AppState } from "react-native";
import { randomUUID } from "expo-crypto";

import type { BotRuntime } from "@sigla/bot";
import type { ConnectorsRuntime } from "@sigla/connectors";
import { STRIPPED_REPLICA_VERSION, withoutConnectorContent } from "@sigla/connectors/shell";
import type { ExecutionTargetRuntime } from "@sigla/execution-target";
import type { ModelAccessRuntime } from "@sigla/model-access";
import type { RoutinesRuntime } from "@sigla/routines";
import type { SkillsRuntime } from "@sigla/skills";
import type { TradeExecutionRuntime } from "@sigla/trade-execution";

import { siglaBotOrigin, siglaExecutionOrigin } from "../api/siglaOrigins";
import { readUserSessionCredential, settleRejectedUserSession } from "../users/userSessionAccess";
import { mobileEncryptedStore } from "./mobileThreadReplica";

export const mobileBotRuntime: BotRuntime = {
  botOrigin: siglaBotOrigin,
  readOwnerCredential: readUserSessionCredential,
  settleRejectedSession: settleRejectedUserSession,
  visibility: {
    isVisible: () => AppState.currentState === "active",
    subscribe: (listener) => {
      const subscription = AppState.addEventListener("change", (next) =>
        listener(next === "active"),
      );
      return () => subscription.remove();
    },
  },
  randomId: randomUUID,
  // 加密本地副本（ADR-0230）：kv-store 密文 + Keychain 随机钥，卸载重装即失效
  threadReplica: mobileEncryptedStore.threadReplica,
  // 副本写入前去不可训练 connector 的内容（ADR-0299 §4，SIGLA-2398）：规则归 connectors，核心只认端口（SIG-234）
  replicaContentFilter: {
    strip: withoutConnectorContent,
    strippedVersion: STRIPPED_REPLICA_VERSION,
  },
  // 首页快照（ADR-0240）：与线程副本同库同钥，一起清
  homeSnapshot: mobileEncryptedStore.homeSnapshot,
};

/** 云电脑 / 桌面节点 hook 的所有者会话读取口（`@sigla/execution-target`）：与 bot 同一份会话，同 strategy 一样只带凭据读取与 401 收口。 */
export const mobileExecutionTargetRuntime: ExecutionTargetRuntime = {
  botOrigin: siglaBotOrigin,
  readOwnerCredential: readUserSessionCredential,
  settleRejectedSession: settleRejectedUserSession,
};

/** 模型凭证 hook 的所有者会话读取口（`@sigla/model-access`）：同上，与 bot 同一份会话。 */
export const mobileModelAccessRuntime: ModelAccessRuntime = {
  botOrigin: siglaBotOrigin,
  readOwnerCredential: readUserSessionCredential,
  settleRejectedSession: settleRejectedUserSession,
};

/** 连接管理 hook 的所有者会话读取口（`@sigla/connectors`）：与 bot 同一份会话与前后台信号。 */
export const mobileConnectorsRuntime: ConnectorsRuntime = {
  botOrigin: siglaBotOrigin,
  readOwnerCredential: readUserSessionCredential,
  settleRejectedSession: settleRejectedUserSession,
  visibility: mobileBotRuntime.visibility,
};

/** Skill 管理 hook 的所有者会话读取口（`@sigla/skills`）：同上，与 bot 同一份会话。 */
export const mobileSkillsRuntime: SkillsRuntime = {
  botOrigin: siglaBotOrigin,
  readOwnerCredential: readUserSessionCredential,
  settleRejectedSession: settleRejectedUserSession,
};

/** Routine 管理 hook 的所有者会话读取口（`@sigla/routines`）：同上，与 bot 同一份会话。 */
export const mobileRoutinesRuntime: RoutinesRuntime = {
  botOrigin: siglaBotOrigin,
  readOwnerCredential: readUserSessionCredential,
  settleRejectedSession: settleRejectedUserSession,
};

/** 交易执行环境 hook 的所有者会话读取口（`@sigla/trade-execution`）：委托 / 交易策略 / 交易审批结算直连 apps/execution，会话与 bot 同一份。 */
export const mobileTradeExecutionRuntime: TradeExecutionRuntime = {
  executionOrigin: siglaExecutionOrigin,
  readOwnerCredential: readUserSessionCredential,
  settleRejectedSession: settleRejectedUserSession,
};
