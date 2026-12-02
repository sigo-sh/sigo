import type { TerminalHostClientPort } from "@sigo/terminal-host/client";
import { describe, expect, it, vi } from "vitest";

import { subscribeAcrossHostPorts, type HostPortSource } from "./host-port-subscription.ts";

// 桌面 Host 进程重启（P5）：主进程补发一条新端口，订阅在新端口上重新订阅（Host 先推整屏快照恢复画面），
// 对窗格透明；旧端口上的接管随之失效（报 lost，下次输入重新接管），没拿到结果的输入报没发出。

type Request = { kind: string; id: string; seq?: number };

class FakePort implements TerminalHostClientPort {
  readonly sent: Request[] = [];
  readonly #listeners = new Set<(event: Event) => void>();
  addEventListener(_type: "message", listener: (event: Event) => void) {
    this.#listeners.add(listener);
  }
  removeEventListener(_type: "message", listener: (event: Event) => void) {
    this.#listeners.delete(listener);
  }
  start() {}
  postMessage(message: unknown) {
    this.sent.push(message as Request);
  }
  emit(data: unknown) {
    for (const listener of this.#listeners) listener(Object.assign(new Event("message"), { data }));
  }
  get subscriptionId() {
    const subscribe = this.sent.find((request) => request.kind === "subscribe");
    if (!subscribe) throw new Error("没有订阅");
    return subscribe.id;
  }
}

function source(first: FakePort) {
  const listeners = new Set<(port: TerminalHostClientPort) => void>();
  const value: HostPortSource = {
    port: first,
    watch(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    value,
    listeners,
    replace: (port: FakePort) => listeners.forEach((listener) => listener(port)),
  };
}

const terminal = { coreId: "core", address: "w1:t1" };

function handlers() {
  return {
    frame: vi.fn(),
    end: vi.fn(),
    control: vi.fn(),
    written: vi.fn(),
    unsent: vi.fn(),
  };
}

describe("跨 Host 端口的订阅", () => {
  it("只信当前订阅通告的实际路由，换端口和结束时撤销同机资格", () => {
    const first = new FakePort();
    const ports = source(first);
    const subscription = subscribeAcrossHostPorts(ports.value, terminal, handlers());
    const oldRoute = { kind: "route", id: first.subscriptionId, direct: true };
    expect(subscription.isDirect?.()).toBe(false);
    first.emit(oldRoute);
    expect(subscription.isDirect?.()).toBe(true);

    const second = new FakePort();
    ports.replace(second);
    first.emit(oldRoute);
    second.emit(oldRoute);
    expect(subscription.isDirect?.()).toBe(false);
    const newRoute = { kind: "route", id: second.subscriptionId };
    second.emit({ ...newRoute, direct: false });
    expect(subscription.isDirect?.()).toBe(false);

    const third = new FakePort();
    ports.replace(third);
    third.emit({ ...newRoute, id: third.subscriptionId, direct: true });
    expect(subscription.isDirect?.()).toBe(true);
    third.emit({ kind: "end", id: third.subscriptionId, reason: "lost" });
    expect(subscription.isDirect?.()).toBe(false);
  });

  it("新端口到达后在新端口上重新订阅，旧订阅不再回调", () => {
    const first = new FakePort();
    const ports = source(first);
    const callbacks = handlers();
    const subscription = subscribeAcrossHostPorts(ports.value, terminal, callbacks);
    subscription.take({ cols: 80, rows: 24 });
    const oldId = first.subscriptionId;

    const second = new FakePort();
    ports.replace(second);
    expect(second.sent[0]).toMatchObject({ kind: "subscribe", ...terminal });

    // 旧端口上迟到的消息不再回调。
    first.emit({ kind: "control", id: oldId, state: "active", takeId: 0 });
    expect(callbacks.control).not.toHaveBeenCalledWith("active");
    subscription.take({ cols: 80, rows: 24 });
    second.emit({ kind: "control", id: second.subscriptionId, state: "active", takeId: 0 });
    expect(callbacks.control).toHaveBeenLastCalledWith("active");
  });

  it("换端口时报接管通道已断，没拿到结果的输入报没发出", () => {
    const first = new FakePort();
    const ports = source(first);
    const callbacks = handlers();
    const subscription = subscribeAcrossHostPorts(ports.value, terminal, callbacks);
    subscription.take({ cols: 80, rows: 24 });
    const a = subscription.input(new Uint8Array([0x61]));
    const b = subscription.input(new Uint8Array([0x62]));
    first.emit({ kind: "written", id: first.subscriptionId, seq: a, at: 1 });
    expect(callbacks.written).toHaveBeenCalledWith(a, 1);

    ports.replace(new FakePort());
    expect(callbacks.control).toHaveBeenCalledWith("lost");
    expect(callbacks.unsent).toHaveBeenCalledWith(b);
    expect(callbacks.unsent).not.toHaveBeenCalledWith(a);
    expect(callbacks.end).not.toHaveBeenCalled();
  });

  it("换端口后输入序号继续递增，新端口的结果按调用方拿到的序号报回", () => {
    const first = new FakePort();
    const ports = source(first);
    const callbacks = handlers();
    const subscription = subscribeAcrossHostPorts(ports.value, terminal, callbacks);
    subscription.input(new Uint8Array([0x61]));
    subscription.input(new Uint8Array([0x62]));
    const second = new FakePort();
    ports.replace(second);

    subscription.take({ cols: 80, rows: 24 });
    const c = subscription.input(new Uint8Array([0x63]));
    expect(c).toBe(2);
    const sent = second.sent.find((request) => request.kind === "input");
    expect(sent?.seq).toBe(0);
    second.emit({ kind: "written", id: second.subscriptionId, seq: 0, at: 5 });
    expect(callbacks.written).toHaveBeenCalledWith(c, 5);
  });

  it("隐藏中的窗格换端口后保持暂停，格子像素照旧告诉新 Host", () => {
    const first = new FakePort();
    const ports = source(first);
    const subscription = subscribeAcrossHostPorts(ports.value, terminal, handlers());
    subscription.cell(9, 18);
    subscription.pause();
    const second = new FakePort();
    ports.replace(second);
    expect(second.sent.map((request) => request.kind)).toEqual(["subscribe", "pause", "cell"]);
  });

  it("取消或订阅结束后不再跟随新端口", () => {
    const first = new FakePort();
    const ports = source(first);
    const subscription = subscribeAcrossHostPorts(ports.value, terminal, handlers());
    subscription();
    expect(ports.listeners.size).toBe(0);

    const other = new FakePort();
    const otherPorts = source(other);
    const callbacks = handlers();
    subscribeAcrossHostPorts(otherPorts.value, terminal, callbacks);
    other.emit({ kind: "end", id: other.subscriptionId, reason: "closed" });
    expect(callbacks.end).toHaveBeenCalledWith("closed");
    expect(otherPorts.listeners.size).toBe(0);
  });

  it("换到只支持基础搜索的端口时，旧端口在途页不重发", async () => {
    const first = new FakePort();
    const ports = source(first);
    const callbacks = { ...handlers(), history: vi.fn(), searchReady: vi.fn() };
    const subscription = subscribeAcrossHostPorts(ports.value, terminal, callbacks);
    const capability = { kind: "search-ready", version: 1, extensionSha256: "a".repeat(64) };
    const oldId = first.subscriptionId;
    first.emit({ ...capability, id: oldId, paging: true });
    const snapshot = crypto.randomUUID();
    const pending = subscription.search("needle", { page: { index: 1003, snapshot } });
    expect(first.sent.at(-1)).toMatchObject({ kind: "search", page: { index: 1003, snapshot } });

    const second = new FakePort();
    ports.replace(second);
    await expect(pending).resolves.toBeNull();
    first.emit({ kind: "search-display", id: oldId, revision: 4, frames: 0, resumeId: 0 });
    expect(subscription.searchAvailable?.()).toBe(false);
    second.emit({ ...capability, id: second.subscriptionId });
    expect(second.sent.map(({ kind }) => kind)).toEqual(["subscribe"]);
    const fresh = subscription.search("needle");
    const request = second.sent.at(-1);
    expect(request).toMatchObject({ kind: "search", query: "needle" });
    expect(request).not.toHaveProperty("page");
    const match = { start: { row: 0, col: 0 }, end: { row: 0, col: 5 }, rectangle: false };
    second.emit({
      kind: "matches",
      id: second.subscriptionId,
      seq: request?.seq,
      total: 1004,
      matches: Array.from({ length: 1000 }, () => match),
      range: { start: 0, end: 1000 },
    });
    await expect(fresh).resolves.toMatchObject({ total: 1004, range: { start: 0, end: 1000 } });
    expect(callbacks.unsent).not.toHaveBeenCalled();
    subscription();
  });
});
