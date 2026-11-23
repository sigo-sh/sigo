import { UserRejectedRequestError } from "viem";
import { describe, expect, it, vi } from "vitest";

import type { InitiatedSignRequest } from "../../domain/pairing/computerPairing.types";
import {
  createPhoneSignRequester,
  PhoneSignRequestExpiredError,
  PhoneSignUnsupportedError,
  type SignRequestStatusFrame,
} from "./phoneSignRequester";

const T0 = 1_800_000_000_000;
const DEVICE_AGENT = "0x" + "aa".repeat(20);
const SIG = { r: "0x" + "1".repeat(64), s: "0x" + "2".repeat(64), v: 27 } as const;
const WITHDRAW = { primaryType: "HyperliquidTransaction:Withdraw", message: {} };

function harness() {
  let now = T0;
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  let onFrame: ((frame: SignRequestStatusFrame) => void) | null = null;
  let remote: InitiatedSignRequest = {
    requestId: "r-1",
    kind: "withdraw",
    status: "pending",
    expiresAt: T0 + 120_000,
  };
  const api = {
    createSignRequest: vi.fn(() => Promise.resolve(remote)),
    readSignRequest: vi.fn(() => Promise.resolve(remote)),
  };
  let token: string | null = "token";
  const requester = createPhoneSignRequester({
    api,
    withAccess: (run) =>
      token === null ? Promise.reject(new PhoneSignRequestExpiredError()) : run(token),
    deviceAgentAddress: () => DEVICE_AGENT,
    watch: (listener) => {
      onFrame = listener;
      return () => {
        onFrame = null;
      };
    },
    now: () => now,
    setTimer: (run, delayMs) => {
      const timer = { at: now + delayMs, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    api,
    requester,
    flush,
    setRemote(next: Partial<InitiatedSignRequest>) {
      remote = { ...remote, ...next };
    },
    push: (frame: SignRequestStatusFrame) => onFrame?.(frame),
    hasSocket: () => onFrame !== null,
    signOut() {
      token = null;
    },
    rotate(next: string) {
      token = next;
    },
    async advance(ms: number) {
      now += ms;
      for (const timer of timers.filter((item) => item.live && item.at <= now)) {
        timer.live = false;
        timer.run();
      }
      await flush();
      await flush();
    },
  };
}

describe("手机待签请求（电脑侧，ADR-0207 §2）", () => {
  it("按内容定种类发请求，发布等待态；手机签完推帧 → 取回签名（hex）", async () => {
    const h = harness();
    const result = h.requester.request([WITHDRAW]);
    await h.flush();
    expect(h.api.createSignRequest).toHaveBeenCalledWith("token", "withdraw", {
      actions: [WITHDRAW],
    });
    expect(h.requester.getSnapshot()).toEqual({
      requestId: "r-1",
      kind: "withdraw",
      expiresAt: T0 + 120_000,
      status: "waiting",
      summary: [],
      computers: [],
    });
    h.setRemote({ status: "signed", signatures: [SIG] });
    h.push({ requestId: "r-1", status: "signed" });
    await expect(result).resolves.toEqual({
      requestId: "r-1",
      signatures: [`0x${"1".repeat(64)}${"2".repeat(64)}1b`],
    });
    // 终态快照留着给弹窗展示结局，直到用户关掉
    expect(h.requester.getSnapshot()).toMatchObject({ requestId: "r-1", status: "approved" });
    expect(h.hasSocket()).toBe(false);
    h.requester.cancel();
    expect(h.requester.getSnapshot()).toBeNull();
  });

  it("快照带解码后的明细（summary）与被撤销电脑的名字", async () => {
    const h = harness();
    const message = {
      hyperliquidChain: "Mainnet",
      destination: "0x" + "bb".repeat(20),
      amount: "500",
    };
    const withdraw = {
      domain: {
        name: "HyperliquidSignTransaction",
        version: "1",
        chainId: 421614,
        verifyingContract: "0x" + "00".repeat(20),
      },
      types: {},
      primaryType: "HyperliquidTransaction:Withdraw",
      message,
    };
    const computers = [{ agentName: "sigla-p4n8wd", label: "Chrome", client: "web" as const }];
    void h.requester.request([withdraw], undefined, computers);
    await h.flush();
    expect(h.requester.getSnapshot()).toMatchObject({
      summary: [{ type: "withdraw", destination: message.destination, amount: "500" }],
      computers,
    });
  });

  it("实时通道没推到也能靠轮询拿到结局", async () => {
    const h = harness();
    const result = h.requester.request([WITHDRAW]);
    await h.flush();
    h.setRemote({ status: "signed", signatures: [SIG] });
    await h.advance(3_000);
    await expect(result).resolves.toMatchObject({ requestId: "r-1" });
  });

  it("手机拒绝 → 4001；本机取消 → 4001", async () => {
    const h = harness();
    const rejected = h.requester.request([WITHDRAW]);
    await h.flush();
    h.setRemote({ status: "rejected" });
    h.push({ requestId: "r-1", status: "rejected" });
    await expect(rejected).rejects.toBeInstanceOf(UserRejectedRequestError);
    expect(h.requester.getSnapshot()).toMatchObject({ status: "rejected" });

    h.setRemote({ status: "pending" });
    const cancelled = h.requester.request([WITHDRAW]);
    await h.flush();
    h.requester.cancel();
    await expect(cancelled).rejects.toBeInstanceOf(UserRejectedRequestError);
    expect(h.requester.getSnapshot()).toBeNull();
  });

  it("建单在途时取消 → 4001，不发布等待态", async () => {
    const h = harness();
    const result = h.requester.request([WITHDRAW]);
    h.requester.cancel();
    await expect(result).rejects.toBeInstanceOf(UserRejectedRequestError);
    expect(h.requester.getSnapshot()).toBeNull();
  });

  it("过期后再读一次仍未签 → 已过期", async () => {
    const h = harness();
    const result = h.requester.request([WITHDRAW]);
    const assertion = expect(result).rejects.toBeInstanceOf(PhoneSignRequestExpiredError);
    await h.flush();
    await h.advance(125_000);
    await assertion;
    expect(h.requester.getSnapshot()).toMatchObject({ status: "expired" });
  });

  it("等手机签名期间 access 轮换：轮询用当场现取的新 token（ADR-0249）", async () => {
    const h = harness();
    const result = h.requester.request([WITHDRAW]);
    await h.flush();
    h.rotate("token-2");
    h.setRemote({ status: "signed", signatures: [SIG] });
    await h.advance(3_000);
    await expect(result).resolves.toMatchObject({ requestId: "r-1" });
    expect(h.api.readSignRequest).toHaveBeenLastCalledWith("token-2", "r-1");
  });

  it("手机不支持的 action / 没有设备会话 → 不发请求", async () => {
    const h = harness();
    await expect(
      h.requester.request([{ primaryType: "HyperliquidTransaction:CDeposit", message: {} }]),
    ).rejects.toBeInstanceOf(PhoneSignUnsupportedError);
    h.signOut();
    await expect(h.requester.request([WITHDRAW])).rejects.toBeInstanceOf(
      PhoneSignRequestExpiredError,
    );
    expect(h.api.createSignRequest).not.toHaveBeenCalled();
  });

  it("bot 委托授权（SIGLA-1830）：原文作 payload 送达，快照带预览行；手机批准即结束（不取签名）", async () => {
    const h = harness();
    h.setRemote({ kind: "botDelegation" });
    const authorization = {
      request: {
        kind: "activate",
        master: "0x" + "cc".repeat(20),
        agentAddress: "0x" + "dd".repeat(20),
        agentName: "sigla-bot valid_until 1807776000000",
        validUntil: 1_807_776_000_000,
        requestId: "req-1",
      },
      attestation: "0x" + "ab".repeat(65),
      attester: "0x" + "ee".repeat(20),
    };
    const result = h.requester.requestBotDelegation(authorization);
    await h.flush();
    expect(h.api.createSignRequest).toHaveBeenCalledWith("token", "botDelegation", {
      authorization,
    });
    expect(h.requester.getSnapshot()).toMatchObject({
      kind: "botDelegation",
      status: "waiting",
      summary: [{ type: "botDelegation", grant: "activate", agentName: "sigla-bot" }],
    });
    h.setRemote({ status: "signed", signatures: [SIG] });
    h.push({ requestId: "r-1", status: "signed" });
    await expect(result).resolves.toBeUndefined();
    expect(h.requester.getSnapshot()).toMatchObject({ status: "approved" });
  });

  it("bot 委托授权原文形状不对 ⇒ 不发请求", async () => {
    const h = harness();
    await expect(h.requester.requestBotDelegation({ request: {} })).rejects.toBeInstanceOf(
      PhoneSignUnsupportedError,
    );
    expect(h.api.createSignRequest).not.toHaveBeenCalled();
  });

  it("deliver：显式种类、只送达不等结局（退出时的撤销设备）", async () => {
    const h = harness();
    const revoke = {
      primaryType: "HyperliquidTransaction:ApproveAgent",
      message: { agentAddress: "0x" + "dd".repeat(20) },
    };
    await h.requester.deliver([revoke], "revokeDevice");
    expect(h.api.createSignRequest).toHaveBeenCalledWith("token", "revokeDevice", {
      actions: [revoke],
    });
    expect(h.requester.getSnapshot()).toBeNull();
  });
});
