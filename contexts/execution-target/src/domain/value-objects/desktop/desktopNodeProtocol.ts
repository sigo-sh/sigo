import type { z } from "zod";

import {
  DesktopNodeDownFrameSchema,
  DesktopNodeUpFrameSchema,
  type DESKTOP_APPROVER_PAIRING_OUTCOMES,
  type DesktopApprovalContentSchema,
  type DesktopNodeMirrorSchema,
  type DesktopTelemetrySignalSchema,
} from "../../../contract/desktopNodeFrames";

export {
  DESKTOP_APPROVER_PAIRING_OUTCOMES,
  DESKTOP_COPY_CHUNK_BYTES,
  DESKTOP_COPY_CHUNK_MAX_CHARS,
  DesktopApprovalContentSchema,
  DesktopNodeDownFrameSchema,
  DesktopNodeMirrorSchema,
  DesktopNodeUpFrameSchema,
} from "../../../contract/desktopNodeFrames";

// 节点线协议（规格 `docs/bot/desktop-node.md` §2 / §4 / §5.4.1 / §9，ADR-0262 §3 / §6，SIGLA-2219 §4）：所有者 DO ↔ 桌面执行器
// 的 `/ws?node=` 连接上收发的 JSON 文本帧。帧形状住契约门 `contract/desktopNodeFrames.ts`（SIG-228）；两端（apps/bot 与执行器、
// `FakeDesktopNode`）都只经这里编解码。
//
// - 未知 `type` 一律拒收（解码回 null），不猜；
// - 已知帧上的多余字段丢弃（zod 默认 strip）——`telemetry` 只留白名单字段，零内容（§9）；
// - 心跳不走这里：执行器发文本 `"ping"`，DO 以 `setWebSocketAutoResponse` 回 `"pong"`，不唤醒、不计费（SIGLA-2219 §4.2）。
//
// 只依赖 zod：经 `/server` 门进 apps/bot，经 `/testing` 门进替身。

export const DESKTOP_NODE_PING = "ping";
export const DESKTOP_NODE_PONG = "pong";

/**
 * 节点连接的关闭码（4000–4999 应用段，数值与 bot 聊天连接的 `BOT_WS_CLOSE` 码表一致，bot 侧有对拍测试）：
 * - `4003`（`accessRevoked`）：运维急停 `desktop.enabled = false` 或平台暂停；解除后应重连；
 * - `4005 nodeRemoved`：这台电脑被移除，或父会话已失效；**不自动重连**，main 删节点密钥与本机授权；
 * - `4006 nodeDisabled`：远程关了「允许 Bot 使用这台电脑」；**不自动重连**，main 关本机开关；
 * - `4007 nodeReplaced`：同一 `nodeId` 有新连接进来，旧连接让位（新的胜出）；不重连，免得两条连接互顶；
 * - `4008 appOutdated`：App 版本低于 `minAppVersion`；不重连，提示升级（换 ticket 也会回 `426`）。
 */
export const DESKTOP_NODE_CLOSE = {
  accessRevoked: 4003,
  nodeRemoved: 4005,
  nodeDisabled: 4006,
  nodeReplaced: 4007,
  appOutdated: 4008,
} as const;

const NO_RECONNECT = new Set<number>([
  DESKTOP_NODE_CLOSE.nodeRemoved,
  DESKTOP_NODE_CLOSE.nodeDisabled,
  DESKTOP_NODE_CLOSE.nodeReplaced,
  DESKTOP_NODE_CLOSE.appOutdated,
]);

/** 断开后执行器要不要退避重连（§2「关闭码」）：4005 / 4006 / 4007 / 4008 不重连，其余（发版、网络、睡眠、4003）重连。 */
export function desktopNodeShouldReconnect(code: number): boolean {
  return !NO_RECONNECT.has(code);
}

export type DesktopApproverPairingOutcome = (typeof DESKTOP_APPROVER_PAIRING_OUTCOMES)[number];
export type DesktopNodeMirror = z.infer<typeof DesktopNodeMirrorSchema>;
export type DesktopApprovalContent = z.infer<typeof DesktopApprovalContentSchema>;
export type DesktopNodeDownFrame = z.infer<typeof DesktopNodeDownFrameSchema>;
export type DesktopTelemetrySignal = z.infer<typeof DesktopTelemetrySignalSchema>;
export type DesktopNodeUpFrame = z.infer<typeof DesktopNodeUpFrameSchema>;

/** 节点 → DO 的帧：非 JSON / 未知 `type` / 字段不合 → null（拒收）；多余字段已丢弃。 */
export function decodeDesktopNodeUpFrame(text: string): DesktopNodeUpFrame | null {
  return decodeWith(DesktopNodeUpFrameSchema, text);
}

/** DO → 节点的帧（执行器与替身用）：同上。 */
export function decodeDesktopNodeDownFrame(text: string): DesktopNodeDownFrame | null {
  return decodeWith(DesktopNodeDownFrameSchema, text);
}

export function encodeDesktopNodeFrame(frame: DesktopNodeUpFrame | DesktopNodeDownFrame): string {
  return JSON.stringify(frame);
}

function decodeWith<T>(schema: z.ZodType<T>, text: string): T | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// —— 换 ticket 的签名（ADR-0262 §1）——

/** 签名时间窗：`ts` 与 DO 时钟相差 ≤ 60 s。 */
export const DESKTOP_NODE_TICKET_SKEW_MS = 60_000;

/** 节点密钥签的规范字节：域分隔前缀 + `nodeId` / `ts` / `nonce` 按行，执行器与 DO 逐字节一致。 */
export function desktopNodeTicketMessage(input: {
  readonly nodeId: string;
  readonly ts: number;
  readonly nonce: string;
}): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    `sigla-desktop-node-ticket/v1\n${input.nodeId}\n${String(input.ts)}\n${input.nonce}`,
  );
}
