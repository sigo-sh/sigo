import { describe, expect, it, vi } from "vitest";

import type {
  IssuedPairing,
  PairingWebFrame,
  RedeemedPairing,
} from "../../domain/pairing/computerPairing.types";
import { pairingIdFromWebSecret } from "../../domain/pairing/pairingCredentials";
import { UserApiError } from "../../domain/userApiError";
import {
  createComputerPairing,
  type ComputerPairingDeps,
  type PairingSocketListener,
} from "./computerPairing";

const T0 = 1_800_000_000_000;
const KEY = { address: "0x" + "aa".repeat(20) };
const SITE = "https://testnet.sigla.pro";
/** server 定的到期比本机起算晚一点（时钟差 + 网络往返）。 */
const SERVER_SKEW_MS = 3_000;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function harness(overrides: Partial<ComputerPairingDeps<typeof KEY>> = {}) {
  let now = T0;
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  const sockets: { pairing: IssuedPairing; listener: PairingSocketListener; closed: boolean }[] =
    [];
  const redeemed: RedeemedPairing = {
    accessToken: "t".repeat(43),
    accessTokenExpiresAt: T0 + 3_600_000,
    refreshToken: "r".repeat(43),
    sessionExpiresAt: T0 + 30 * 86_400_000,
    sessionId: "session-1",
    userId: "user-1",
    client: "web",
    agentName: "sigla-abcdef",
    walletAddress: "0x" + "bb".repeat(20),
    actions: [
      { action: { type: "approveAgent" }, nonce: 1, signature: { r: "0x", s: "0x", v: 27 } },
    ],
  };
  const api = {
    registerPairing: vi.fn(
      (
        _pairingId: string,
        _input: {
          readonly webSecret: string;
          readonly client: "web" | "desktop";
          readonly agentAddress: string;
          readonly agentName: string;
        },
      ): Promise<{ readonly expiresAt: number }> =>
        Promise.resolve({ expiresAt: now + 120_000 + SERVER_SKEW_MS }),
    ),
    cancelPairing: vi.fn((_pairingId: string, _webSecret: string) => Promise.resolve()),
    redeemPairing: vi.fn(() => Promise.resolve(redeemed)),
  };
  const complete = vi.fn((redeemed: RedeemedPairing) =>
    Promise.resolve({
      tradingEnabled: redeemed.actions.some((item) => item.action["type"] === "approveAgent"),
    }),
  );
  let visible = true;
  const pairing = createComputerPairing({
    api,
    client: "web",
    pairingLinkOrigin: SITE,
    watch: (issued, listener) => {
      const socket = { pairing: issued, listener, closed: false };
      sockets.push(socket);
      return () => {
        socket.closed = true;
      };
    },
    createAgentKey: () => Promise.resolve(KEY),
    randomIndex: () => 0,
    complete,
    canAutoRefresh: () => visible,
    now: () => now,
    setTimer: (run, delayMs) => {
      const timer = { at: now + delayMs, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    ...overrides,
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** 第 n 次登记（含重试）交给 server 的编号与密钥。 */
  const registered = (index: number) => {
    const call = api.registerPairing.mock.calls[index];
    return { pairingId: call?.[0], webSecret: call?.[1].webSecret };
  };
  const pairUrl = () => {
    const snapshot = pairing.getSnapshot();
    return snapshot.status === "showing" ? snapshot.pairUrl : null;
  };
  return {
    pairing,
    api,
    complete,
    sockets,
    flush,
    registered,
    pairUrl,
    now: () => now,
    frame: (frame: Omit<PairingWebFrame, "expiresAt">) =>
      sockets.at(-1)?.listener.onFrame({ expiresAt: T0 + 120_000, ...frame }),
    setVisible(next: boolean) {
      visible = next;
    },
    async advance(ms: number) {
      now += ms;
      for (const timer of timers.filter((item) => item.live && item.at <= now)) {
        timer.live = false;
        timer.run();
      }
      await flush();
    },
  };
}

describe("电脑扫码登录面（ADR-0207 §3 修订 2026-11-06，ADR-0208 §1 §5）", () => {
  it("start() 当帧出码进入 showing：编号由密钥推出，链接用注入的站点，本机先按 2 分钟起算", () => {
    const h = harness();
    h.pairing.start();
    const snapshot = h.pairing.getSnapshot();
    expect(snapshot).toMatchObject({
      status: "showing",
      expiresAt: T0 + 120_000,
      cancelledOnPhone: false,
    });
    const pairingId = h.pairUrl()?.replace(`${SITE}/pair/`, "");
    expect(pairingId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // 同步阶段还没有任何网络请求。
    expect(h.api.registerPairing).not.toHaveBeenCalled();
    return h.flush().then(() => {
      const { pairingId: sent, webSecret } = h.registered(0);
      expect(sent).toBe(pairingId);
      expect(pairingIdFromWebSecret(webSecret ?? "")).toBe(pairingId);
    });
  });

  it("后台依次：生成设备 agent → 登记（地址 + sigla-<6 位> 名）→ 连实时通道；server 的到期为准", async () => {
    const h = harness();
    h.pairing.start();
    const url = h.pairUrl();
    await h.flush();
    expect(h.api.registerPairing).toHaveBeenCalledWith(expect.any(String), {
      webSecret: expect.any(String),
      client: "web",
      agentAddress: KEY.address,
      agentName: "sigla-aaaaaa",
    });
    expect(h.sockets).toHaveLength(1);
    expect(h.pairing.getSnapshot()).toEqual({
      status: "showing",
      pairUrl: url,
      expiresAt: T0 + 120_000 + SERVER_SKEW_MS,
      cancelledOnPhone: false,
    });
    // 本机 2 分钟到点不换码，按 server 到期才换。
    await h.advance(120_000);
    expect(h.pairUrl()).toBe(url);
    await h.advance(SERVER_SKEW_MS);
    expect(h.pairUrl()).not.toBe(url);
  });

  it("本机时钟与 server 差得离谱（server 到期已过 / 远在 2 分钟之后）：不校正，按本机 2 分钟换码", async () => {
    for (const serverExpiresAt of [T0 - 60_000, T0 + 600_000]) {
      const h = harness();
      h.api.registerPairing.mockResolvedValueOnce({ expiresAt: serverExpiresAt });
      h.pairing.start();
      const url = h.pairUrl();
      await h.flush();
      expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing", expiresAt: T0 + 120_000 });
      expect(h.api.registerPairing).toHaveBeenCalledTimes(1);
      await h.advance(119_000);
      expect(h.pairUrl()).toBe(url);
      await h.advance(1_000);
      expect(h.pairUrl()).not.toBe(url);
    }
  });

  it("登记遇网络错误 / 5xx：后台重试同一个码，期间照常显示，成功后连通道", async () => {
    const h = harness();
    h.api.registerPairing
      .mockRejectedValueOnce(new UserApiError("network"))
      .mockRejectedValueOnce(new UserApiError("unavailable", { status: 503 }));
    h.pairing.start();
    const url = h.pairUrl();
    await h.flush();
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing", pairUrl: url });
    await h.advance(500);
    await h.advance(1_500);
    expect(h.api.registerPairing).toHaveBeenCalledTimes(3);
    expect(h.registered(2)).toEqual(h.registered(0));
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing", pairUrl: url });
    expect(h.sockets).toHaveLength(1);
  });

  it("可恢复失败重试用尽 ⇒ error；限流 / 4xx（编号被占）⇒ 当场 error 不重试", async () => {
    const exhausted = harness();
    exhausted.api.registerPairing.mockRejectedValue(new UserApiError("server", { status: 500 }));
    exhausted.pairing.start();
    await exhausted.flush();
    await exhausted.advance(500);
    await exhausted.advance(1_500);
    expect(exhausted.api.registerPairing).toHaveBeenCalledTimes(3);
    expect(exhausted.pairing.getSnapshot()).toEqual({ status: "error" });

    for (const error of [
      new UserApiError("rate-limited", { status: 429 }),
      new UserApiError("validation", { status: 409, serverCode: "PAIRING_ID_TAKEN" }),
    ]) {
      const h = harness();
      h.api.registerPairing.mockRejectedValueOnce(error);
      h.pairing.start();
      await h.flush();
      expect(h.pairing.getSnapshot()).toEqual({ status: "error" });
      await h.advance(5_000);
      expect(h.api.registerPairing).toHaveBeenCalledTimes(1);
      expect(h.sockets).toHaveLength(0);
    }
  });

  it("扫码 → scanned（不带任何账户信息）；签完 → 兑换、交壳完成 → 已登录（已入金）", async () => {
    const h = harness();
    h.pairing.start();
    await h.flush();
    h.frame({ status: "scanned" });
    expect(h.pairing.getSnapshot()).toEqual({ status: "scanned" });
    h.frame({ status: "signed" });
    expect(h.pairing.getSnapshot()).toEqual({ status: "scanned" });
    await h.flush();
    expect(h.complete).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "session-1" }),
      KEY,
    );
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "done", funded: true });
  });

  it("未入金 / HL 拒了中继的授权：交壳报告未开交易 → 已登录（未入金态）", async () => {
    const h = harness();
    h.complete.mockResolvedValueOnce({ tradingEnabled: false });
    h.pairing.start();
    await h.flush();
    h.frame({ status: "signed" });
    await h.flush();
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "done", funded: false });
  });

  it("弹窗开着且可见：到期当帧换新码（旧码不再通知作废）；标签页隐藏时停在已过期", async () => {
    const h = harness();
    h.pairing.start();
    await h.flush();
    const first = h.pairUrl();
    await h.advance(120_000 + SERVER_SKEW_MS);
    expect(h.pairUrl()).not.toBe(first);
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing" });
    expect(h.sockets[0]?.closed).toBe(true);
    expect(h.api.registerPairing).toHaveBeenCalledTimes(2);

    h.setVisible(false);
    await h.advance(120_000 + SERVER_SKEW_MS);
    expect(h.pairing.getSnapshot()).toEqual({ status: "expired" });
    expect(h.api.registerPairing).toHaveBeenCalledTimes(2);
  });

  it("手机取消 → 当帧换新码并带「已在手机上取消」提示；再次到期换码时提示消失", async () => {
    const h = harness();
    h.pairing.start();
    await h.flush();
    const first = h.pairUrl();
    h.frame({ status: "scanned" });
    h.frame({ status: "voided", reason: "declined" });
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing", cancelledOnPhone: true });
    expect(h.pairUrl()).not.toBe(first);
    await h.flush();
    expect(h.api.registerPairing).toHaveBeenCalledTimes(2);
    // 手机那边已经作废了，不再替它取消。
    expect(h.api.cancelPairing).not.toHaveBeenCalled();

    await h.advance(120_000 + SERVER_SKEW_MS);
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing", cancelledOnPhone: false });
  });

  it("Web 自己取消（不是我扫的）→ 作废当前配对并当帧换新码，不带手机取消提示", async () => {
    const h = harness();
    h.pairing.start();
    await h.flush();
    const first = h.pairUrl();
    h.frame({ status: "scanned" });
    h.pairing.cancel();
    const { pairingId, webSecret } = h.registered(0);
    expect(h.api.cancelPairing).toHaveBeenLastCalledWith(pairingId, webSecret);
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing", cancelledOnPhone: false });
    expect(h.pairUrl()).not.toBe(first);
  });

  it("换码时旧码登记还在途：晚到的结果被丢弃（不改到期、不连通道），并通知 server 作废旧码", async () => {
    const slow = deferred<{ readonly expiresAt: number }>();
    const h = harness();
    h.api.registerPairing.mockReturnValueOnce(slow.promise);
    h.pairing.start();
    await h.flush();
    const old = h.registered(0);
    h.pairing.cancel();
    // 旧码还没登记成功：此时不通知作废。
    expect(h.api.cancelPairing).not.toHaveBeenCalled();
    await h.flush();
    const snapshot = h.pairing.getSnapshot();
    expect(h.sockets).toHaveLength(1);

    slow.resolve({ expiresAt: T0 + 999_999 });
    await h.flush();
    expect(h.api.cancelPairing).toHaveBeenCalledWith(old.pairingId, old.webSecret);
    expect(h.pairing.getSnapshot()).toEqual(snapshot);
    expect(h.sockets).toHaveLength(1);
  });

  it("旧码登记在途时失败：晚到的错误被丢弃，不把新码打成 error", async () => {
    const slow = deferred<{ readonly expiresAt: number }>();
    const h = harness();
    h.api.registerPairing.mockReturnValueOnce(slow.promise);
    h.pairing.start();
    await h.flush();
    h.pairing.start();
    await h.flush();
    slow.reject(new UserApiError("validation", { status: 400 }));
    await h.flush();
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing" });
  });

  it("兑换在途时取消 / 关窗不作废（会话已在 server 签发），照常完成", async () => {
    const h = harness();
    h.pairing.start();
    await h.flush();
    h.frame({ status: "signed" });
    h.pairing.cancel();
    await h.flush();
    expect(h.api.cancelPairing).not.toHaveBeenCalled();
    expect(h.api.registerPairing).toHaveBeenCalledTimes(1);
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "done" });
  });

  it("生成设备 agent 失败 → error；socket 断开重连 3 次仍断 → error", async () => {
    const failing = harness({ createAgentKey: () => Promise.reject(new Error("idb")) });
    failing.pairing.start();
    await failing.flush();
    expect(failing.pairing.getSnapshot()).toEqual({ status: "error" });
    expect(failing.api.registerPairing).not.toHaveBeenCalled();

    const h = harness();
    h.pairing.start();
    await h.flush();
    for (let i = 0; i < 3; i += 1) {
      h.sockets.at(-1)?.listener.onClose();
      await h.advance(1_000);
    }
    expect(h.sockets).toHaveLength(4);
    h.sockets.at(-1)?.listener.onClose();
    expect(h.pairing.getSnapshot()).toEqual({ status: "error" });
  });

  it("兑换后交壳失败（如 key 落盘失败）→ error，不报登录成功", async () => {
    const h = harness({ complete: () => Promise.reject(new Error("idb")) });
    h.pairing.start();
    await h.flush();
    h.frame({ status: "signed" });
    await h.flush();
    expect(h.pairing.getSnapshot()).toEqual({ status: "error" });
  });

  it("关弹窗：作废在途配对；旧码晚到的帧不再改状态", async () => {
    const h = harness();
    h.pairing.start();
    await h.flush();
    const socket = h.sockets[0];
    h.pairing.dispose();
    expect(socket?.closed).toBe(true);
    expect(h.api.cancelPairing).toHaveBeenCalledTimes(1);
    socket?.listener.onFrame({ status: "scanned", expiresAt: T0 });
    expect(h.pairing.getSnapshot()).toMatchObject({ status: "showing" });
  });
});
