import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type UserSessionSnapshot } from "@sigla/users";
import { UserApiError, UserSessionOperationError } from "@sigla/users/shell";

import {
  readUserSessionCredential,
  settleRejectedUserSession,
  userSessionMetadataOf,
  type UserSessionMetadata,
} from "./userSessionAccess";

const mocks = vi.hoisted(() => ({
  snapshot: {} as UserSessionSnapshot,
}));

vi.mock("./mobileUserSession", () => ({
  mobileUserSession: {
    snapshot: () => mocks.snapshot,
    readAccessToken: vi.fn(),
    refreshAfterRejection: vi.fn(),
  },
}));

const { mobileUserSession } = await import("./mobileUserSession");

const ORIGIN = "https://api.testnet.sigla.pro";
const WALLET = "0x1111111111111111111111111111111111111111";
const USER = "f8b15865-0000-4000-8000-000000000001";
const TOKEN = "A".repeat(43);
const NOW = Date.parse("2026-10-24T08:00:00.000Z");

function snapshotOf(overrides: Partial<UserSessionSnapshot> = {}): UserSessionSnapshot {
  return {
    status: "ready",
    walletAddress: WALLET,
    apiOrigin: ORIGIN,
    userId: USER,
    sessionPresent: true,
    signedOutReason: null,
    signOutNotice: "none",
    signingOut: false,
    error: null,
    loginAvailable: true,
    revision: 7,
    walletEpoch: 1,
    ...overrides,
  };
}

function metadataOf(overrides: Partial<UserSessionSnapshot> = {}): UserSessionMetadata {
  const metadata = userSessionMetadataOf(snapshotOf(overrides));
  if (metadata === null) throw new Error("expected ready snapshot");
  return metadata;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.snapshot = snapshotOf();
  vi.mocked(mobileUserSession.readAccessToken).mockReset().mockResolvedValue(TOKEN);
  vi.mocked(mobileUserSession.refreshAfterRejection).mockReset().mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("会话元数据投影（不含 token）", () => {
  it("ready ⇒ flow scope（身份 + revision + walletEpoch），无 accessToken 字段", () => {
    const metadata = metadataOf();
    expect(metadata).toMatchObject({
      apiOrigin: ORIGIN,
      walletAddress: WALLET,
      userId: USER,
      revision: 7,
      walletEpoch: 1,
      sessionPresent: true,
      status: "ready",
    });
    expect(Object.keys(metadata)).not.toContain("accessToken");
  });

  it("未建立会话 / 非 ready ⇒ null", () => {
    expect(userSessionMetadataOf(snapshotOf({ sessionPresent: false }))).toBeNull();
    expect(
      userSessionMetadataOf(snapshotOf({ status: "restoring", sessionPresent: false })),
    ).toBeNull();
  });
});

describe("即时凭据读取（access 只在 controller 内存，scope 两侧核对）", () => {
  it("同 scope ⇒ controller 给的 access token", async () => {
    await expect(readUserSessionCredential(metadataOf())).resolves.toEqual({
      kind: "ok",
      accessToken: TOKEN,
    });
    expect(mobileUserSession.readAccessToken).toHaveBeenCalledOnce();
  });

  it("调用前实时 scope 已变（同钱包新 revision / 已退出）⇒ stale，不取凭据", async () => {
    const metadata = metadataOf();
    mocks.snapshot = snapshotOf({ revision: 9 });
    await expect(readUserSessionCredential(metadata)).resolves.toEqual({ kind: "stale" });

    mocks.snapshot = snapshotOf({ status: "signed-out", sessionPresent: false, userId: null });
    await expect(readUserSessionCredential(metadata)).resolves.toEqual({ kind: "stale" });
    expect(mobileUserSession.readAccessToken).not.toHaveBeenCalled();
  });

  it("取凭据在途（如静默刷新）时同钱包重新登录 ⇒ 即便拿到新 token 也 stale", async () => {
    const metadata = metadataOf();
    let release: (value: string) => void = () => undefined;
    vi.mocked(mobileUserSession.readAccessToken).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    const reading = readUserSessionCredential(metadata);
    mocks.snapshot = snapshotOf({ revision: 9 });
    release("B".repeat(43));

    await expect(reading).resolves.toEqual({ kind: "stale" });
  });

  it("会话已失效（refresh 被拒 / 没有会话）⇒ missing；被新身份取代 ⇒ stale", async () => {
    vi.mocked(mobileUserSession.readAccessToken).mockRejectedValueOnce(
      new UserApiError("unauthorized", { status: 401 }),
    );
    await expect(readUserSessionCredential(metadataOf())).resolves.toEqual({ kind: "missing" });

    vi.mocked(mobileUserSession.readAccessToken).mockRejectedValueOnce(
      new UserSessionOperationError("not-authenticated"),
    );
    await expect(readUserSessionCredential(metadataOf())).resolves.toEqual({ kind: "missing" });

    vi.mocked(mobileUserSession.readAccessToken).mockRejectedValueOnce(
      new UserSessionOperationError("superseded"),
    );
    await expect(readUserSessionCredential(metadataOf())).resolves.toEqual({ kind: "stale" });
  });

  it("刷新时临时失败（离线）⇒ 原样抛出，不当成会话失效", async () => {
    vi.mocked(mobileUserSession.readAccessToken).mockRejectedValueOnce(new UserApiError("network"));
    await expect(readUserSessionCredential(metadataOf())).rejects.toMatchObject({
      kind: "network",
    });
  });
});

describe("401 收口：先刷新一次，不能清掉新会话", () => {
  it("仍是发起时那条会话、刷新成功 ⇒ stale（会话仍在，下次取用即新 access）", async () => {
    await expect(settleRejectedUserSession(metadataOf())).resolves.toBe("stale");
    expect(mobileUserSession.refreshAfterRejection).toHaveBeenCalledOnce();
  });

  it("刷新也被拒 ⇒ 会话已结束（cleared）", async () => {
    vi.mocked(mobileUserSession.refreshAfterRejection).mockResolvedValueOnce(false);
    await expect(settleRejectedUserSession(metadataOf())).resolves.toBe("cleared");
  });

  it("刷新临时失败 ⇒ stale，不清会话", async () => {
    vi.mocked(mobileUserSession.refreshAfterRejection).mockRejectedValueOnce(
      new UserApiError("network"),
    );
    await expect(settleRejectedUserSession(metadataOf())).resolves.toBe("stale");
  });

  it("A→B→A / 同钱包重新登录后 revision 已变 ⇒ stale，不刷新也不动新会话", async () => {
    const metadata = metadataOf();
    mocks.snapshot = snapshotOf({ revision: 9 });
    await expect(settleRejectedUserSession(metadata)).resolves.toBe("stale");
    expect(mobileUserSession.refreshAfterRejection).not.toHaveBeenCalled();
  });

  it("身份轴任一不符（origin / 钱包 / user / epoch）⇒ stale", async () => {
    const metadata = metadataOf();
    for (const snapshot of [
      snapshotOf({ apiOrigin: "https://api.sigla.pro" }),
      snapshotOf({ walletAddress: "0x2222222222222222222222222222222222222222" }),
      snapshotOf({ userId: "another-user" }),
      snapshotOf({ walletEpoch: 2 }),
    ]) {
      mocks.snapshot = snapshot;
      await expect(settleRejectedUserSession(metadata)).resolves.toBe("stale");
    }
    expect(mobileUserSession.refreshAfterRejection).not.toHaveBeenCalled();
  });
});
