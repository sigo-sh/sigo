import { describe, expect, it, vi } from "vitest";

import type { UserSessionRecord } from "../../domain/userSession";
import type { UserApi, UserLoginSigner } from "../ports";
import {
  ADDRESS_A,
  ADDRESS_B,
  apiOf,
  deferred,
  NOW,
  ORIGIN,
  REFRESH,
  SESSION_A,
  setup,
  storeOf,
  waitStatus,
} from "./testing/userSessionControllerHarness";

describe("会话恢复（重启 / 切回）", () => {
  it("暂缓首次登录：挑战迟到也不再弹签名，主动重试仍可建立会话", async () => {
    const challenge = deferred<Awaited<ReturnType<UserApi["createLoginChallenge"]>>>();
    const api = apiOf();
    vi.mocked(api.createLoginChallenge).mockReturnValueOnce(challenge.promise);
    const { controller, signer, store } = setup({ api });
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    const cancellation = new AbortController();
    const pending = controller.login(cancellation.signal);
    cancellation.abort();
    expect(controller.snapshot().status).toBe("signed-out");
    await controller.login();
    expect(controller.snapshot().status).toBe("ready");

    challenge.resolve({
      challengeId: "late-challenge",
      requestId: "late-request",
      message: "Sigla sign-in",
      expiresAt: new Date(NOW + 300_000).toISOString(),
    });
    await pending;
    expect(signer.signLoginMessage).toHaveBeenCalledTimes(1);
    expect(store.write).toHaveBeenCalledTimes(1);
    expect(controller.snapshot().sessionPresent).toBe(true);
  });
  it("有未失效会话 ⇒ 建立会话即 ready，不在这里读资料（资料归 React Query）", async () => {
    const { controller, store, api } = setup();
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");
    expect(api.getOwnProfile).not.toHaveBeenCalled();
    expect(controller.snapshot()).toMatchObject({
      sessionPresent: true,
      userId: "user-a",
      walletAddress: ADDRESS_A,
      apiOrigin: ORIGIN,
    });
  });

  it("明确过期 ⇒ signed-out / expired，并按**过期这条记录**的身份通知清缓存", async () => {
    const cleared: string[] = [];
    const { controller, store, api } = setup({
      onSessionCleared: (identity) => {
        cleared.push(`${identity.apiOrigin}|${identity.walletAddress}|${identity.userId}`);
      },
    });
    vi.mocked(store.read).mockResolvedValue({
      ...SESSION_A,
      sessionExpiresAt: new Date(NOW - 1).toISOString(),
    });
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");
    expect(controller.snapshot().signedOutReason).toBe("expired");
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(
      { apiOrigin: ORIGIN, walletAddress: ADDRESS_A },
      REFRESH,
    );
    expect(cleared).toEqual([`${ORIGIN}|${ADDRESS_A}|user-a`]);
    expect(api.getOwnProfile).not.toHaveBeenCalled();
  });

  it("读回记录属于别的 origin ⇒ 不发布、不发 /me；按坏记录条件删除后 signed-out", async () => {
    const cleared = vi.fn();
    const { controller, store, api } = setup({ onSessionCleared: cleared });
    vi.mocked(store.read).mockResolvedValue({
      ...SESSION_A,
      apiOrigin: "https://api.sigla.pro",
    });
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    expect(controller.snapshot()).toMatchObject({
      sessionPresent: false,
      signedOutReason: null,
      userId: null,
    });
    expect(api.getOwnProfile).not.toHaveBeenCalled();
    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(
      { apiOrigin: ORIGIN, walletAddress: ADDRESS_A },
      REFRESH,
    );
    expect(cleared).not.toHaveBeenCalled();
  });

  it("安全存储读失败 ⇒ session-error；显式重试可恢复（同地址不换钱包）", async () => {
    const { controller, store } = setup();
    vi.mocked(store.read)
      .mockRejectedValueOnce(new Error("keychain locked"))
      .mockResolvedValueOnce(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "session-error");

    await controller.retrySession();

    await waitStatus(controller, "ready");
    expect(controller.snapshot().sessionPresent).toBe(true);
  });

  it("API 环境由不可用变可用 ⇒ 同地址重复 bind 也能恢复，不依赖换钱包", async () => {
    const { controller, store, setOrigin } = setup({ resolveApiOrigin: () => null });
    vi.mocked(store.read).mockResolvedValue(SESSION_A);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "unavailable");

    setOrigin(ORIGIN);
    controller.bindWallet(ADDRESS_A);

    await waitStatus(controller, "ready");
  });

  it("同地址但 API 环境变化 ⇒ 不复用旧环境会话，按新环境重新恢复", async () => {
    const { controller, store, setOrigin } = setup();
    vi.mocked(store.read).mockResolvedValueOnce(SESSION_A).mockResolvedValueOnce(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "ready");

    setOrigin("https://api.sigla.pro");
    controller.bindWallet(ADDRESS_A);

    await waitStatus(controller, "signed-out");
    expect(controller.snapshot().apiOrigin).toBe("https://api.sigla.pro");
    expect(store.read).toHaveBeenLastCalledWith({
      apiOrigin: "https://api.sigla.pro",
      walletAddress: ADDRESS_A,
    });
  });

  it("钱包 epoch：A→B→A 也算真实切换（地址相等但 epoch 变）", async () => {
    const { controller } = setup();
    controller.bindWallet(ADDRESS_A);
    const first = controller.snapshot().walletEpoch;
    controller.bindWallet(ADDRESS_B);
    controller.bindWallet(ADDRESS_A);
    expect(controller.snapshot().walletEpoch).toBeGreaterThan(first + 1);
  });
});

describe("登录身份守卫", () => {
  it("挑战返回前切钱包 ⇒ 不弹原生确认", async () => {
    const challenge = deferred<Awaited<ReturnType<UserApi["createLoginChallenge"]>>>();
    const api = apiOf({ createLoginChallenge: vi.fn(() => challenge.promise) });
    const { controller, store, signer } = setup({ api });
    vi.mocked(store.read).mockResolvedValue(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");
    const login = controller.login();
    await vi.waitFor(() => expect(api.createLoginChallenge).toHaveBeenCalledOnce());

    controller.bindWallet(ADDRESS_B);
    challenge.resolve({
      challengeId: "challenge-1",
      message: "sign this",
      expiresAt: new Date(NOW + 300_000).toISOString(),
    });
    await login;

    expect(signer.signLoginMessage).not.toHaveBeenCalled();
  });

  it("登录成功后 revision 自增、会话落存储", async () => {
    const { controller, store, api } = setup();
    vi.mocked(store.read).mockResolvedValue(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");
    const before = controller.snapshot().revision;

    await controller.login();

    expect(controller.snapshot().status).toBe("ready");
    expect(controller.snapshot().revision).toBeGreaterThan(before);
    expect(store.write).toHaveBeenCalledWith(
      { apiOrigin: ORIGIN, walletAddress: ADDRESS_A },
      expect.objectContaining({ refreshToken: REFRESH }),
    );
    expect(api.createSession).toHaveBeenCalledOnce();
  });

  it("用户取消原生确认 ⇒ 安静回到未登录（无错误提示），不兑换", async () => {
    const cancellation = new Error("user canceled");
    const signer: UserLoginSigner = {
      signLoginMessage: vi.fn(async () => {
        throw cancellation;
      }),
      isCancellation: (error) => error === cancellation,
    };
    const { controller, store, api } = setup({ signer });
    vi.mocked(store.read).mockResolvedValue(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    await controller.login();

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      error: null,
      sessionPresent: false,
      signedOutReason: null,
    });
    expect(api.createSession).not.toHaveBeenCalled();
    expect(store.write).not.toHaveBeenCalled();
  });

  it("真实签名失败 ⇒ signed-out + signer 错误（不被静默成取消）", async () => {
    const signer: UserLoginSigner = {
      signLoginMessage: vi.fn(async () => {
        throw new Error("biometry locked");
      }),
      isCancellation: () => false,
    };
    const { controller, store } = setup({ signer });
    vi.mocked(store.read).mockResolvedValue(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");

    await controller.login();

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      error: "signer",
      sessionPresent: false,
    });

    // quiet（建号即登录后台尝试，ADR-0362 决定 4）：同样失败只回 signed-out，不留 error
    await controller.login(undefined, { quiet: true });

    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      error: null,
      sessionPresent: false,
    });
  });

  it("登录 write 阻塞时 A→B→A ⇒ 旧 token 只做条件删除，新流程不被污染", async () => {
    const write = deferred<void>();
    const store = storeOf({ write: vi.fn(() => write.promise) });
    const { controller } = setup({ store });
    vi.mocked(store.read).mockResolvedValue(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");
    const login = controller.login();
    await vi.waitFor(() => expect(store.write).toHaveBeenCalledOnce());

    controller.bindWallet(ADDRESS_B);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_A));

    write.resolve();
    await login;

    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(
      { apiOrigin: ORIGIN, walletAddress: ADDRESS_A },
      REFRESH,
    );
    expect(controller.snapshot().sessionPresent).toBe(false);
  });

  it("过期登录的写入未清理前，新的 restore 读不到它（发布同临界区）", async () => {
    let stored: UserSessionRecord | null = null;
    const writeGate = deferred<void>();
    const write = vi.fn(async (_target: unknown, session: UserSessionRecord) => {
      await writeGate.promise;
      stored = session;
    });
    const readTargets: string[] = [];
    const read = vi.fn(async (target: { walletAddress: string }) => {
      readTargets.push(target.walletAddress);
      return stored;
    });
    const store = storeOf({
      read,
      write,
      removeIfTokenMatches: vi.fn(async (_target, accessToken: string) => {
        if (stored?.refreshToken !== accessToken) return false;
        stored = null;
        return true;
      }),
    });
    const { controller } = setup({ store });
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");
    const login = controller.login();
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());

    controller.bindWallet(ADDRESS_B);
    controller.bindWallet(ADDRESS_A);
    await Promise.resolve();
    // 登录仍持有该身份的发布临界区：新 restore 不能先读到未清理的旧 token。
    expect(readTargets.filter((address) => address === ADDRESS_A)).toHaveLength(1);

    writeGate.resolve();
    await login;
    await waitStatus(controller, "signed-out");
    expect(stored).toBeNull();
  });

  it("钱包移除与在途 write：移除先完成，旧 write 回来后只清自己那条", async () => {
    const write = deferred<void>();
    const store = storeOf({
      write: vi.fn(() => write.promise),
      removeAllForWallet: vi.fn(async () => []),
    });
    const { controller } = setup({ store });
    vi.mocked(store.read).mockResolvedValue(null);
    controller.bindWallet(ADDRESS_A);
    await waitStatus(controller, "signed-out");
    const login = controller.login();
    await vi.waitFor(() => expect(store.write).toHaveBeenCalledOnce());

    await controller.forgetWallet(ADDRESS_A);
    expect(controller.snapshot().status).toBe("idle");

    write.resolve();
    await login;

    expect(store.removeIfTokenMatches).toHaveBeenCalledWith(
      { apiOrigin: ORIGIN, walletAddress: ADDRESS_A },
      REFRESH,
    );
    expect(controller.snapshot().status).toBe("idle");
  });
});
