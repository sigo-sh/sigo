// 线程连接器的旁路帧路由（SIGLA-2392）：所有者状态推送「连接草稿有结论」只认帧头，交给回调、不进线程 store。
import { describe, expect, it, vi } from "vitest";

import { connectionDraftFrameOf } from "@sigla/connectors/server";
import { decodeConnectionDraftFrame } from "@sigla/connectors/shell";

import { createBotThreadConnector, type BotThreadSocket } from "./BotThreadConnector";

function fakeSocket() {
  let onMessage: ((event: MessageEvent) => void) | null = null;
  const socket: BotThreadSocket = {
    addEventListener: (type: string, listener: (event: MessageEvent) => void) => {
      if (type === "message") onMessage = listener;
    },
    removeEventListener: () => undefined,
    readyState: 1,
    OPEN: 1,
    call: () => Promise.resolve(null),
  } as BotThreadSocket;
  return { socket, deliver: (data: string) => onMessage?.({ data } as MessageEvent) };
}

function connect(onConnectionDraft: (frame: { draftId: string }) => void) {
  const { socket, deliver } = fakeSocket();
  const onFrame = vi.fn();
  // 同 connectors 发布的旁路帧处理器：认帧 type、解得开才交给回调
  const sideFrame = {
    type: "sigla_connection_draft",
    handle: (raw: unknown) => {
      const frame = decodeConnectionDraftFrame(raw);
      if (frame !== null) onConnectionDraft(frame);
    },
  };
  createBotThreadConnector(socket, { sideFrames: () => [sideFrame], thread: {} }).handshake(null, {
    onFrame,
    onConnected: () => undefined,
  } as never);
  return { deliver, onFrame };
}

describe("BotThreadConnector：连接草稿推送", () => {
  it("草稿帧交给回调，不进线程帧", () => {
    const onDraft = vi.fn();
    const { deliver, onFrame } = connect(onDraft);
    deliver(JSON.stringify(connectionDraftFrameOf("d1")));
    expect(onDraft).toHaveBeenCalledWith({ type: "sigla_connection_draft", draftId: "d1" });
    expect(onFrame).not.toHaveBeenCalled();
  });

  it("坏形状吞掉；线程消息正文里碰巧有这个词不会被截走", () => {
    const onDraft = vi.fn();
    const { deliver } = connect(onDraft);
    deliver('{"type":"sigla_connection_draft","draftId":""}');
    deliver('{"type":"other","text":"sigla_connection_draft"}');
    expect(onDraft).not.toHaveBeenCalled();
  });
});
