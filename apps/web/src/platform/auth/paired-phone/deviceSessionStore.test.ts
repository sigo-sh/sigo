import { describe, expect, it, vi } from "vitest";

import { createDeviceSessionStore, type DeviceSessionRecord } from "./deviceSessionStore";

const NOW = 1_800_000_000_000;
const ORIGIN = "https://api.testnet.sigla.pro";

const record = (patch: Partial<DeviceSessionRecord> = {}): DeviceSessionRecord => ({
  version: 2,
  apiOrigin: ORIGIN,
  network: "testnet",
  sessionId: "session-1",
  refreshToken: "r".repeat(43),
  userId: "user-1",
  client: "web",
  walletAddress: "0x" + "ab".repeat(20),
  agentName: "sigla-abcdef",
  agentAddress: "0x" + "cd".repeat(20),
  expiresAt: NOW + 86_400_000,
  ...patch,
});

function memory(initial?: unknown) {
  const values = new Map<string, unknown>();
  if (initial !== undefined) values.set("sigla.deviceSession.testnet", initial);
  return {
    values,
    persistence: {
      read: vi.fn((key: string) => Promise.resolve(values.get(key))),
      write: vi.fn((key: string, value: DeviceSessionRecord) => {
        values.set(key, value);
        return Promise.resolve();
      }),
      remove: vi.fn((key: string) => {
        values.delete(key);
        return Promise.resolve();
      }),
    },
  };
}

const store = (persistence: ReturnType<typeof memory>["persistence"]) =>
  createDeviceSessionStore({ persistence, network: "testnet", apiOrigin: ORIGIN, now: () => NOW });

describe("设备会话存储（ADR-0207 §6）", () => {
  it("退出的持久化删除晚到时，不会删掉随后扫码的新会话", async () => {
    const { persistence, values } = memory();
    const sessions = store(persistence);
    await sessions.save(record());
    let finishRemoval: () => void = () => undefined;
    persistence.remove.mockImplementationOnce(async (key) => {
      await new Promise<void>((resolve) => {
        finishRemoval = resolve;
      });
      values.delete(key);
    });
    const clearing = sessions.clear();
    await vi.waitFor(() => expect(sessions.current()).toBeNull());
    const saving = sessions.save(record({ refreshToken: "n".repeat(43), sessionId: "new" }));
    finishRemoval();
    await Promise.all([clearing, saving]);
    expect(values.get("sigla.deviceSession.testnet")).toMatchObject({ sessionId: "new" });
    expect(sessions.current()?.sessionId).toBe("new");
  });
  it("首帧 loading；读出有效会话后 ready（只读一次）", async () => {
    const { persistence } = memory(record());
    const sessions = store(persistence);
    expect(sessions.getState()).toEqual({ status: "loading" });
    await Promise.all([sessions.load(), sessions.load()]);
    expect(sessions.current()?.sessionId).toBe("session-1");
    expect(persistence.read).toHaveBeenCalledTimes(1);
  });

  it("过期 / 别的 API 环境 / 形状不对的记录丢弃并删掉", async () => {
    for (const stale of [
      record({ expiresAt: NOW - 1 }),
      record({ apiOrigin: "https://api.sigla.pro" }),
      { version: 2 },
      // 过渡形态（只存 access token 的 v1）读回即删，要求重新扫码（ADR-0249）。
      {
        version: 1,
        apiOrigin: ORIGIN,
        network: "testnet",
        sessionId: "session-1",
        accessToken: "t".repeat(43),
        client: "web",
        walletAddress: "0x" + "ab".repeat(20),
        agentName: "sigla-abcdef",
        agentAddress: "0x" + "cd".repeat(20),
        expiresAt: NOW + 86_400_000,
      },
    ]) {
      const { persistence, values } = memory(stale);
      const sessions = store(persistence);
      await sessions.load();
      expect(sessions.getState()).toEqual({ status: "ready", record: null });
      expect(values.size).toBe(0);
    }
  });

  it("续期更新到期时间与 agent 地址；清除先在内存里生效", async () => {
    const { persistence, values } = memory();
    const sessions = store(persistence);
    await sessions.load();
    await sessions.save(record());
    await sessions.update({
      expiresAt: NOW + 30 * 86_400_000,
      agentAddress: "0x" + "ee".repeat(20),
    });
    expect(values.get("sigla.deviceSession.testnet")).toMatchObject({
      agentAddress: "0x" + "ee".repeat(20),
      expiresAt: NOW + 30 * 86_400_000,
    });
    persistence.remove.mockRejectedValueOnce(new Error("idb"));
    await expect(sessions.clear()).rejects.toThrow("idb");
    expect(sessions.current()).toBeNull();
  });

  it("refresh 轮换写回与续期并发：后一次改动以在途的写入为底稿，不把新 refresh token 盖回旧的", async () => {
    const { persistence, values } = memory();
    const sessions = store(persistence);
    await sessions.load();
    await sessions.save(record());
    let finishFirst: () => void = () => undefined;
    persistence.write.mockImplementationOnce(async (key, value) => {
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      values.set(key, value);
    });
    const rotating = sessions.update({ refreshToken: "n".repeat(43) });
    const renewing = sessions.update({ expiresAt: NOW + 30 * 86_400_000 });
    await vi.waitFor(() => expect(persistence.write).toHaveBeenCalledTimes(2));
    finishFirst();
    await Promise.all([rotating, renewing]);
    expect(values.get("sigla.deviceSession.testnet")).toMatchObject({
      refreshToken: "n".repeat(43),
      expiresAt: NOW + 30 * 86_400_000,
    });
    expect(sessions.current()).toMatchObject({
      refreshToken: "n".repeat(43),
      expiresAt: NOW + 30 * 86_400_000,
    });
  });
});
