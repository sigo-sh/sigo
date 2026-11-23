import { describe, expect, it, vi } from "vitest";

import { UserApiError, UserSessionOperationError } from "@sigla/users/shell";

import { createDeviceAccess, type DeviceAccessSession } from "./deviceAccess";

function fakeSession(initial: "restoring" | "ready" | "signed-out") {
  let status = initial;
  let access = "a1";
  const listeners = new Set<() => void>();
  const session = {
    snapshot: () => ({ status }) as ReturnType<DeviceAccessSession["snapshot"]>,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    readAccessToken: vi.fn(() =>
      status === "ready"
        ? Promise.resolve(access)
        : Promise.reject(new UserSessionOperationError("not-authenticated")),
    ),
    refreshAfterRejection: vi.fn(() => {
      access = "a2";
      return Promise.resolve(true);
    }),
  } satisfies DeviceAccessSession;
  return {
    session,
    settle(next: typeof status) {
      status = next;
      for (const listener of listeners) listener();
    },
  };
}

const unauthorized = () => new UserApiError("unauthorized", { status: 401 });

describe("设备会话 access 现取（ADR-0249）", () => {
  it("controller 还在用 refresh 恢复：等它落定再取，不当成没登录", async () => {
    const f = fakeSession("restoring");
    const pending = createDeviceAccess(f.session).token();
    await Promise.resolve();
    expect(f.session.readAccessToken).not.toHaveBeenCalled();
    f.settle("ready");
    await expect(pending).resolves.toBe("a1");
  });

  it("没有会话 ⇒ token 为 null，withAccess 抛调用方给的错误、不发请求", async () => {
    const f = fakeSession("signed-out");
    const access = createDeviceAccess(f.session, () => new Error("no session"));
    await expect(access.token()).resolves.toBeNull();
    const run = vi.fn();
    await expect(access.withAccess(run)).rejects.toThrow("no session");
    expect(run).not.toHaveBeenCalled();
  });

  it("请求被拒（401）：刷新一次，用新 access 重试一次", async () => {
    const f = fakeSession("ready");
    const run = vi.fn((token: string) =>
      token === "a1" ? Promise.reject(unauthorized()) : Promise.resolve(`ok:${token}`),
    );
    await expect(createDeviceAccess(f.session).withAccess(run)).resolves.toBe("ok:a2");
    expect(f.session.refreshAfterRejection).toHaveBeenCalledOnce();
  });

  it("刷新也被拒（会话已失效）：把原 401 交回调用方，不再重试", async () => {
    const f = fakeSession("ready");
    f.session.refreshAfterRejection.mockResolvedValueOnce(false);
    const run = vi.fn(() => Promise.reject(unauthorized()));
    await expect(createDeviceAccess(f.session).withAccess(run)).rejects.toMatchObject({
      kind: "unauthorized",
    });
    expect(run).toHaveBeenCalledOnce();
  });
});
