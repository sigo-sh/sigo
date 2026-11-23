import { describe, expect, it } from "vitest";

import type { UserSessionSnapshot } from "@sigla/users";

import type { DeviceSessionRecord } from "../auth/paired-phone/deviceSessionStore";
import { resolveBotOwnerSession } from "./useBotOwnerSession";

const snapshot = (over: Partial<UserSessionSnapshot>): UserSessionSnapshot => ({
  status: "idle",
  walletAddress: null,
  apiOrigin: null,
  userId: null,
  sessionPresent: false,
  signedOutReason: null,
  signOutNotice: "none",
  signingOut: false,
  error: null,
  loginAvailable: false,
  revision: 0,
  walletEpoch: 0,
  ...over,
});

const record = { walletAddress: "0xabc" } as DeviceSessionRecord;

describe("resolveBotOwnerSession", () => {
  it("🔴 回归：idle + 设备会话存储已就绪且无记录 = 访客（null），不是无限恢复中", () => {
    expect(resolveBotOwnerSession(snapshot({}), { status: "ready", record: null })).toBeNull();
  });
  it("idle + 存储还在加载 = 恢复中", () => {
    expect(resolveBotOwnerSession(snapshot({}), { status: "loading" })).toBeUndefined();
  });
  it("idle + 已有设备会话（控制器尚未绑定）= 恢复中", () => {
    expect(resolveBotOwnerSession(snapshot({}), { status: "ready", record })).toBeUndefined();
  });
  it("restoring = 恢复中", () => {
    expect(
      resolveBotOwnerSession(snapshot({ status: "restoring" }), { status: "ready", record }),
    ).toBeUndefined();
  });
  it("ready 且身份齐全 = 元数据（不含 token）", () => {
    const session = resolveBotOwnerSession(
      snapshot({
        status: "ready",
        sessionPresent: true,
        apiOrigin: "http://localhost:8790",
        walletAddress: "0xabc",
        userId: "u1",
      }),
      { status: "ready", record },
    );
    expect(session).toMatchObject({ userId: "u1", walletAddress: "0xabc", sessionPresent: true });
  });
  it("unavailable（无 API origin）= 无会话", () => {
    expect(
      resolveBotOwnerSession(snapshot({ status: "unavailable" }), {
        status: "ready",
        record: null,
      }),
    ).toBeNull();
  });
});
