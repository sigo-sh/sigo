import { describe, expect, it, vi } from "vitest";

import {
  createDeviceSessionStore,
  type DeviceSessionPersistence,
  type DeviceSessionRecord,
} from "../paired-phone/deviceSessionStore";
import {
  createDevSiweLogin,
  withDevUserSessionLogin,
  type DevUserLogin,
} from "./devUserSessionLogin";

const NOW = 1_800_000_000_000;
const DAY_MS = 86_400_000;
const ORIGIN = "http://localhost:8787";
const KEY = "sigla.deviceSession.testnet";
const WALLET = "0x" + "ab".repeat(20);

const record = (patch: Partial<DeviceSessionRecord> = {}): DeviceSessionRecord => ({
  version: 2,
  apiOrigin: ORIGIN,
  network: "testnet",
  sessionId: "session-1",
  refreshToken: "t".repeat(43),
  userId: "user-1",
  client: "web",
  walletAddress: WALLET,
  agentName: "",
  agentAddress: "",
  expiresAt: NOW + 20 * DAY_MS,
  ...patch,
});

function memory(initial?: unknown) {
  const values = new Map<string, unknown>();
  if (initial !== undefined) values.set(KEY, initial);
  const persistence = {
    read: vi.fn((key: string) => Promise.resolve(values.get(key))),
    write: vi.fn((key: string, value: DeviceSessionRecord) => {
      values.set(key, value);
      return Promise.resolve();
    }),
    remove: vi.fn((key: string) => {
      values.delete(key);
      return Promise.resolve();
    }),
  } satisfies DeviceSessionPersistence;
  return { values, persistence };
}

const loggedIn = {
  sessionId: "challenge-1",
  refreshToken: "n".repeat(43),
  userId: "user-2",
  walletAddress: WALLET,
  expiresAt: NOW + 30 * DAY_MS,
};

function wrap(inner: DeviceSessionPersistence, login: DevUserLogin) {
  return withDevUserSessionLogin(inner, {
    walletAddress: WALLET,
    login,
    network: () => "testnet",
    apiOrigin: ORIGIN,
    now: () => NOW,
  });
}

describe("DEV_AUTO_AUTH 建立 users 会话（SIGLA-1840）", () => {
  it("已有同钱包、未近到期的会话：原样复用，不再走 SIWE", async () => {
    const { persistence } = memory(record());
    const login = vi.fn<DevUserLogin>();
    await expect(wrap(persistence, login).read(KEY)).resolves.toEqual(record());
    expect(login).not.toHaveBeenCalled();
  });

  it("没有会话：SIWE 登录后落盘并返回设备会话记录", async () => {
    const { persistence, values } = memory();
    const login = vi.fn<DevUserLogin>().mockResolvedValue(loggedIn);
    const expected = record({
      sessionId: "challenge-1",
      refreshToken: loggedIn.refreshToken,
      userId: loggedIn.userId,
      expiresAt: loggedIn.expiresAt,
    });
    await expect(wrap(persistence, login).read(KEY)).resolves.toEqual(expected);
    expect(login).toHaveBeenCalledWith(WALLET);
    expect(values.get(KEY)).toEqual(expected);
  });

  it.each([
    ["别的钱包", record({ walletAddress: "0x" + "cd".repeat(20) })],
    ["别的 API 环境", record({ apiOrigin: "https://api.testnet.sigla.pro" })],
    ["进入续期窗口（会弹「在手机上续期」）", record({ expiresAt: NOW + 6 * DAY_MS })],
    ["只存 access token 的旧形态", { ...record(), version: 1, refreshToken: undefined }],
  ])("已存会话属于%s：重新登录", async (_, stored) => {
    const { persistence } = memory(stored);
    const login = vi.fn<DevUserLogin>().mockResolvedValue(loggedIn);
    await expect(wrap(persistence, login).read(KEY)).resolves.toMatchObject({
      refreshToken: loggedIn.refreshToken,
    });
  });

  it("本地 server 不可达：不抛，退回已存值，存储照常就绪为未登录", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { persistence } = memory();
    const login = vi.fn<DevUserLogin>().mockRejectedValue(new TypeError("Failed to fetch"));
    const sessions = createDeviceSessionStore({
      persistence: wrap(persistence, login),
      network: "testnet",
      apiOrigin: ORIGIN,
      now: () => NOW,
    });
    try {
      await sessions.load();
      expect(sessions.getState()).toEqual({ status: "ready", record: null });
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it("登录完成前存储停在 loading（Bot 页不闪登录框），完成后直接就绪为已登录", async () => {
    const { persistence } = memory();
    let finish: (value: typeof loggedIn) => void = () => undefined;
    const login = vi.fn<DevUserLogin>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const sessions = createDeviceSessionStore({
      persistence: wrap(persistence, login),
      network: "testnet",
      apiOrigin: ORIGIN,
      now: () => NOW,
    });
    const loading = sessions.load();
    await vi.waitFor(() => expect(login).toHaveBeenCalled());
    expect(sessions.getState()).toEqual({ status: "loading" });
    finish(loggedIn);
    await loading;
    expect(sessions.current()?.refreshToken).toBe(loggedIn.refreshToken);
  });

  it("SIWE 三步：challenge 原文交签名，签名换会话", async () => {
    const api = {
      createLoginChallenge: vi.fn().mockResolvedValue({
        challengeId: "challenge-1",
        message: "localhost wants you to sign in",
        expiresAt: new Date(NOW + 60_000).toISOString(),
      }),
      createSession: vi.fn().mockResolvedValue({
        accessToken: "a".repeat(43),
        accessTokenExpiresAt: new Date(NOW + 3_600_000).toISOString(),
        refreshToken: loggedIn.refreshToken,
        sessionExpiresAt: new Date(loggedIn.expiresAt).toISOString(),
        user: { userId: loggedIn.userId, walletAddress: WALLET },
      }),
    };
    const signMessage = vi.fn().mockResolvedValue("0xsig");
    await expect(createDevSiweLogin({ api: () => api, signMessage })(WALLET)).resolves.toEqual(
      loggedIn,
    );
    expect(api.createLoginChallenge).toHaveBeenCalledWith(WALLET);
    expect(signMessage).toHaveBeenCalledWith("localhost wants you to sign in");
    expect(api.createSession).toHaveBeenCalledWith("challenge-1", "0xsig");
  });

  it("写入 / 删除原样透传（登出清掉后本次页面不再自动登录）", async () => {
    const { persistence } = memory();
    const login = vi.fn<DevUserLogin>().mockResolvedValue(loggedIn);
    const sessions = createDeviceSessionStore({
      persistence: wrap(persistence, login),
      network: "testnet",
      apiOrigin: ORIGIN,
      now: () => NOW,
    });
    await sessions.load();
    await sessions.clear();
    await sessions.load();
    expect(persistence.remove).toHaveBeenCalledWith(KEY);
    expect(sessions.current()).toBeNull();
    expect(login).toHaveBeenCalledOnce();
  });
});
