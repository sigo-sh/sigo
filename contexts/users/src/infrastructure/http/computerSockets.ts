import type { SessionChannelListener } from "../../application/device-sessions/computerSessionWatch";
import type { PairingSocketListener } from "../../application/pairing/computerPairing";
import type { SignRequestStatusFrame } from "../../application/sign-requests/phoneSignRequester";
import {
  SESSION_ENDED_CLOSE_CODE,
  SESSION_ENDED_FRAME_TYPE,
} from "../../domain/device-sessions/deviceSession";
import type { IssuedPairing } from "../../domain/pairing/computerPairing.types";
import { BEARER_SOCKET_PROTOCOL, PAIRING_SOCKET_PROTOCOL, type ComputerApi } from "./computerApi";
import { decodePairingWebFrame } from "./computerWire";

/**
 * 电脑侧两条只下行的实时通道（ADR-0207）：配对状态、待签请求结局。凭据走 `Sec-WebSocket-Protocol`
 *（浏览器带不了 Authorization，进 URL 又会落日志）。解不出的帧直接丢，不信服务端以外的任何东西。
 */

type SocketCtor = new (url: string, protocols: string[]) => WebSocket;

function defaultSocket(): SocketCtor {
  return globalThis.WebSocket;
}

export function watchPairingSocket(
  api: Pick<ComputerApi, "pairingSocketUrl">,
  pairing: IssuedPairing,
  listener: PairingSocketListener,
  Socket: SocketCtor = defaultSocket(),
): () => void {
  let closedByUs = false;
  const socket = new Socket(api.pairingSocketUrl(pairing.pairingId), [
    PAIRING_SOCKET_PROTOCOL,
    pairing.webSecret,
  ]);
  socket.onmessage = (event: MessageEvent) => {
    try {
      listener.onFrame(decodePairingWebFrame(JSON.parse(String(event.data))));
    } catch {
      // 非法帧丢弃。
    }
  };
  socket.onclose = () => {
    if (!closedByUs) listener.onClose();
  };
  return () => {
    closedByUs = true;
    socket.close(1000, "closed");
  };
}

const STATUSES = new Set(["pending", "signed", "rejected", "expired", "voided"]);

function statusFrame(value: unknown): SignRequestStatusFrame | null {
  if (typeof value !== "object" || value === null) return null;
  const body = value as Record<string, unknown>;
  const { requestId, status } = body;
  if (body["type"] !== "signRequest.status" || typeof requestId !== "string") return null;
  if (typeof status !== "string" || !STATUSES.has(status)) return null;
  return { requestId, status: status as SignRequestStatusFrame["status"] };
}

/** 待签结局通道：断了就算了——请求方另有轮询兜底。 */
export function watchSignRequestSocket(
  api: Pick<ComputerApi, "signRequestSocketUrl">,
  token: string,
  onFrame: (frame: SignRequestStatusFrame) => void,
  Socket: SocketCtor = defaultSocket(),
): () => void {
  const socket = new Socket(api.signRequestSocketUrl(), [BEARER_SOCKET_PROTOCOL, token]);
  socket.onmessage = (event: MessageEvent) => {
    try {
      const frame = statusFrame(JSON.parse(String(event.data)));
      if (frame) onFrame(frame);
    } catch {
      // 非法帧丢弃。
    }
  };
  return () => socket.close(1000, "closed");
}

/**
 * 本机会话盯梢通道：与待签结局同一个 inbox 通道，只认「会话已结束」帧与 4401 关闭码；其余断开交给
 * `createComputerSessionWatch` 现查后重连。
 */
export function watchComputerSessionSocket(
  api: Pick<ComputerApi, "signRequestSocketUrl">,
  token: string,
  listener: SessionChannelListener,
  Socket: SocketCtor = defaultSocket(),
): () => void {
  let closedByUs = false;
  const socket = new Socket(api.signRequestSocketUrl(), [BEARER_SOCKET_PROTOCOL, token]);
  socket.onmessage = (event: MessageEvent) => {
    try {
      const frame: unknown = JSON.parse(String(event.data));
      if (
        typeof frame === "object" &&
        frame !== null &&
        (frame as { type?: unknown }).type === SESSION_ENDED_FRAME_TYPE
      )
        listener.onEnded();
    } catch {
      // 非法帧丢弃。
    }
  };
  socket.onclose = (event: CloseEvent) => {
    if (closedByUs) return;
    if (event.code === SESSION_ENDED_CLOSE_CODE) listener.onEnded();
    else listener.onClose();
  };
  return () => {
    closedByUs = true;
    socket.close(1000, "closed");
  };
}
