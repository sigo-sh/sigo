import { describe, expect, it } from "vitest";

import { DESKTOP_NODE_UP_FRAME_TYPES } from "../../../contract/sockets";
import {
  decodeDesktopNodeDownFrame,
  decodeDesktopNodeUpFrame,
  DESKTOP_NODE_CLOSE,
  desktopNodeShouldReconnect,
  desktopNodeTicketMessage,
  DesktopNodeUpFrameSchema,
  encodeDesktopNodeFrame,
  type DesktopNodeDownFrame,
  type DesktopNodeUpFrame,
} from "./desktopNodeProtocol";

const MIRROR = { enabled: true, trusted: false, approvers: [], capabilities: { browser: true } };

describe("节点线协议编解码（SIGLA-2245，规格 §2 / §9）", () => {
  it("手机批准往返：approval_request（上）/ approval（下）/ 确认状态带 approverId（SIGLA-2253）", () => {
    const request: DesktopNodeUpFrame = {
      type: "approval_request",
      actionId: "a1",
      requestId: "q1",
      expiresAt: "2026-11-10T00:05:00.000Z",
      content: {
        botName: "Scout",
        category: "browser",
        fields: [{ kind: "url", value: "https://example.com/" }],
        tainted: true,
        background: false,
      },
    };
    expect(decodeDesktopNodeUpFrame(encodeDesktopNodeFrame(request))).toEqual(request);
    const status: DesktopNodeUpFrame = {
      type: "confirmation_status",
      actionId: "a1",
      state: "allowed",
      by: "phone",
      approverId: "ap1",
    };
    expect(decodeDesktopNodeUpFrame(encodeDesktopNodeFrame(status))).toEqual(status);
    const approval: DesktopNodeDownFrame = {
      type: "approval",
      actionId: "a1",
      requestId: "q1",
      approverId: "ap1",
      actionHash: "h1",
      decision: "allow_once",
      ts: 1_794_300_000_000,
      signature: "sig",
    };
    expect(decodeDesktopNodeDownFrame(encodeDesktopNodeFrame(approval))).toEqual(approval);
    // 手机上不能打开信任：decision 只认两种。
    expect(
      decodeDesktopNodeDownFrame(JSON.stringify({ ...approval, decision: "trust" })),
    ).toBeNull();
  });

  it("已知帧往返不变", () => {
    const up: DesktopNodeUpFrame = {
      type: "hello",
      appVersion: "1.0.0",
      mirror: MIRROR,
      inflight: [],
      background: [
        {
          commandId: "c1",
          botId: "b1",
          summary: "claude -p hi",
          startedAt: "2026-11-11T00:00:00Z",
        },
      ],
    };
    expect(decodeDesktopNodeUpFrame(encodeDesktopNodeFrame(up))).toEqual(up);
    const down: DesktopNodeDownFrame = {
      type: "dispatch",
      actionId: "a1",
      toolCallId: "t1",
      deadline: "2026-11-10T00:00:00.000Z",
      action: { category: "browser" },
    };
    expect(decodeDesktopNodeDownFrame(encodeDesktopNodeFrame(down))).toEqual(down);
  });

  it("dispatch 带 Run 与展示上下文（bot 名 / 污染），`run_finished` 往返不变（SIGLA-2248）", () => {
    const down: DesktopNodeDownFrame = {
      type: "dispatch",
      actionId: "a1",
      toolCallId: "t1",
      runId: "r1",
      deadline: "2026-11-10T00:00:00.000Z",
      context: { botName: "Scout", tainted: true },
      action: { category: "browser_read" },
    };
    expect(decodeDesktopNodeDownFrame(encodeDesktopNodeFrame(down))).toEqual(down);
    expect(
      decodeDesktopNodeDownFrame(JSON.stringify({ type: "run_finished", runId: "r1" })),
    ).toEqual({ type: "run_finished", runId: "r1" });
    // bot 名是展示字段：超长拒收，不裁剪成别的名字
    expect(
      decodeDesktopNodeDownFrame(
        JSON.stringify({ ...down, context: { botName: "x".repeat(201), tainted: false } }),
      ),
    ).toBeNull();
  });

  it("未知帧拒收：未知 type、非 JSON、缺必需字段、方向不对", () => {
    expect(
      decodeDesktopNodeUpFrame(JSON.stringify({ type: "shell_exec", command: "ls" })),
    ).toBeNull();
    expect(decodeDesktopNodeUpFrame("ping")).toBeNull();
    expect(decodeDesktopNodeUpFrame(JSON.stringify({ type: "mirror" }))).toBeNull();
    // DO → 节点的帧不能从节点那边进来
    expect(decodeDesktopNodeUpFrame(JSON.stringify({ type: "trust_off" }))).toBeNull();
    expect(decodeDesktopNodeDownFrame(JSON.stringify({ type: "hello" }))).toBeNull();
  });

  it("多余字段丢弃", () => {
    const frame = decodeDesktopNodeUpFrame(
      JSON.stringify({ type: "mirror", mirror: { ...MIRROR, secret: "x" }, extra: 1 }),
    );
    expect(frame).toEqual({
      type: "mirror",
      mirror: { enabled: true, trusted: false, approvers: [], capabilities: { browser: true } },
    });
  });

  it("telemetry 只留白名单字段：不带路径 / host / URL / 命令 / 节点名", () => {
    const frame = decodeDesktopNodeUpFrame(
      JSON.stringify({
        type: "telemetry",
        appVersion: "1.0.0",
        osVersion: "15.1",
        nodeName: "Alice's MacBook",
        signals: [
          {
            category: "block",
            code: "blocked_protected_path",
            capability: "files",
            path: "/Users/alice/Library",
            host: "binance.com",
            url: "https://binance.com/x",
            command: "cat ~/.ssh/id_rsa",
            count: 1,
          },
        ],
      }),
    );
    expect(frame).toEqual({
      type: "telemetry",
      appVersion: "1.0.0",
      osVersion: "15.1",
      signals: [
        { category: "block", code: "blocked_protected_path", capability: "files", count: 1 },
      ],
    });
  });

  it("4005 / 4006 / 4007 / 4008 不自动重连，其余断开（含 4003 急停、1006 网络）退避重连", () => {
    expect(desktopNodeShouldReconnect(DESKTOP_NODE_CLOSE.nodeRemoved)).toBe(false);
    expect(desktopNodeShouldReconnect(DESKTOP_NODE_CLOSE.nodeDisabled)).toBe(false);
    expect(desktopNodeShouldReconnect(DESKTOP_NODE_CLOSE.nodeReplaced)).toBe(false);
    expect(desktopNodeShouldReconnect(DESKTOP_NODE_CLOSE.appOutdated)).toBe(false);
    expect(desktopNodeShouldReconnect(DESKTOP_NODE_CLOSE.accessRevoked)).toBe(true);
    expect(desktopNodeShouldReconnect(1006)).toBe(true);
    expect(desktopNodeShouldReconnect(1001)).toBe(true);
  });

  it("换 ticket 的规范字节：域分隔 + nodeId / ts / nonce，逐字段变化即变", () => {
    const base = { nodeId: "n1", ts: 1_700_000_000_000, nonce: "abc" };
    const text = (input: typeof base) => new TextDecoder().decode(desktopNodeTicketMessage(input));
    expect(text(base)).toBe("sigla-desktop-node-ticket/v1\nn1\n1700000000000\nabc");
    expect(text({ ...base, nodeId: "n2" })).not.toBe(text(base));
    expect(text({ ...base, ts: base.ts + 1 })).not.toBe(text(base));
    expect(text({ ...base, nonce: "abd" })).not.toBe(text(base));
  });
});

describe("与 WS 契约对齐（ADR-0319 §1，SIG-76）", () => {
  it("上行帧的 type 判别值与 `desktopNodeSocket` 的客户端帧清单一致", () => {
    const types = DesktopNodeUpFrameSchema.options.map((option) => option.shape.type.value);
    expect([...types].sort()).toEqual([...DESKTOP_NODE_UP_FRAME_TYPES].sort());
  });
});
