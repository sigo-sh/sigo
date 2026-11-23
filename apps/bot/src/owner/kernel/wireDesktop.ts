import {
  DESKTOP_AUDIT_STAGES,
  DesktopActionService,
  desktopActivityOf,
  DesktopNodeService,
} from "@sigla/execution-target/server";

import { readComputerArtifactLimits, readDesktopConfig } from "../../platform/botConfig";
import { serverRpc } from "../../platform/rpcClients";
import { recordPushOutcome } from "../pushes";
import type { OwnerKernel } from "./OwnerKernel";

/** 桌面节点（SIGLA-2245，ADR-0262）与桌面动作（SIGLA-2246）的用例：开库后起（要 `db`）。 */
export function wireDesktopServices(k: OwnerKernel): void {
  const { env, db } = k;
  k.desktopNodes = new DesktopNodeService({
    nodes: db.desktopNodes,
    approvers: db.desktopApprovers,
    connections: k.desktopNodeChannel,
    config: () => readDesktopConfig(env.BOT_CONFIG),
    verifySession: (sessionId) =>
      serverRpc(env).verifySessionReference?.(k.ownerId(), sessionId) ??
      Promise.reject(new Error("Session service unavailable")),
    now: () => new Date(),
    onActionFrame: (nodeId, frame, nodeName) => {
      k.desktopActions.handleFrame(nodeId, frame, nodeName);
    },
    onRemoved: (nodeId, name) => k.desktopActions.nodeRemoved(nodeId, name),
    onBackgroundKilled: (nodeId, reason) => k.desktopActions.backgroundKilled(nodeId, reason),
    commands: (nodeId) => k.desktopActions.commandsOf(nodeId),
    // 留痕（SIGLA-2260）：所有者级审计（`bot_id` 为空，删 bot 保留）+ 零内容遥测指标 + 详情页「最近活动」。
    audit: (event) => db.audit.append({ botId: null, approvalId: null, ...event }),
    telemetry: ({ appVersion, osVersion, signals }) => {
      k.metrics.desktopTelemetry(signals);
      console.log(
        JSON.stringify({
          event: "desktop_telemetry",
          user_id: k.ownerId(),
          app_version: appVersion,
          os_version: osVersion,
          signals: signals.map((point) => `${point.category}:${point.code}`),
        }),
      );
    },
    activity: (nodeId) =>
      desktopActivityOf(db.audit.listOwnerEventsForNode(nodeId, DESKTOP_AUDIT_STAGES, 20)),
  });
  k.desktopActions = new DesktopActionService({
    actions: db.desktopActions,
    commands: db.desktopCommands,
    onCommandFinished: (record, nodeName, outputAvailable) => {
      void k.computers.desktopCommandFinished(record, nodeName, outputAvailable).catch(() => {
        console.error(
          JSON.stringify({ event: "desktop_command_wake_failed", user_id: k.ownerId() }),
        );
      });
    },
    views: () => k.desktopNodes.view().nodes,
    config: () => readDesktopConfig(env.BOT_CONFIG),
    dispatch: (nodeId, frame) => k.desktopNodes.dispatch(nodeId, frame),
    onConfirmation: (frame) => k.threads.desktopConfirmation(frame),
    approverOfSession: (nodeId, sessionId) => k.desktopNodes.approverOfSession(nodeId, sessionId),
    pushApproval: async ({ nodeId, requestId, expiresAt }) => {
      const outcome = await k.pushes.desktopConfirmation({
        requestId,
        expiresAt,
        approverSessions: k.desktopNodes.approverSessions(nodeId),
      });
      recordPushOutcome(k.metrics, outcome, "desktop_confirmation", k.ownerId());
    },
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    copyToComputer: async ({ botId, fileName, bytes }) => {
      if (db.bots.get(botId) === null) return { ok: false, error: "internal" };
      const result = await k.computers.uploadToComputer(botId, fileName, bytes);
      if (result.ok) return { ok: true, path: result.path };
      if (result.error === "too_large")
        return {
          ok: false,
          error: "too_large",
          limitBytes: (await readComputerArtifactLimits(env.BOT_CONFIG)).maxBytes,
        };
      return { ok: false, error: result.error === "unavailable" ? "unavailable" : "internal" };
    },
  });
}
