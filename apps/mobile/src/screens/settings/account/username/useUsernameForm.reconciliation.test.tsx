// 设名 / 改名表单的「未知写响应」核对（SIGLA-1632）：/me 回读、401、同名重试与旧回包。
// 基本状态机与占用查询见 `useUsernameForm.test.tsx`。
import { act, useEffect } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CurrentUsernameRead,
  UsernameFormPorts,
  UsernameSubmitResult,
} from "./username.types";
import { useUsernameForm, type UsernameFormBinding } from "./useUsernameForm";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

interface FormOptions {
  currentUsername: string | null;
  identityScope: string;
  identityCurrent?: boolean;
  ports: UsernameFormPorts;
  onDone?: (username: string) => void;
}

let binding: UsernameFormBinding | undefined;

function Probe(options: FormOptions) {
  const form = useUsernameForm({ ...options, identityCurrent: options.identityCurrent ?? true });
  useEffect(() => {
    binding = form;
  });
  return null;
}

function need(): UsernameFormBinding {
  if (binding === undefined) throw new Error("missing username form binding");
  return binding;
}

function render(options: FormOptions) {
  binding = undefined;
  const renderer = createRoot({});
  act(() => renderer.render(<Probe {...options} />));
  return renderer;
}

/** 等异步续段（提交 / 核对里没有可见计时器，只靠微任务推进）。 */
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makePorts(overrides: Partial<UsernameFormPorts> = {}): UsernameFormPorts {
  return {
    checkAvailability: vi.fn<UsernameFormPorts["checkAvailability"]>(() =>
      Promise.resolve({ status: "answered", available: true }),
    ),
    submit: vi.fn<UsernameFormPorts["submit"]>((username) =>
      Promise.resolve({ status: "saved", username }),
    ),
    readCurrentUsername: vi.fn<UsernameFormPorts["readCurrentUsername"]>(() =>
      Promise.resolve({ status: "read", username: null }),
    ),
    ...overrides,
  };
}

beforeEach(() => {
  binding = undefined;
});

describe("useUsernameForm 响应丢失核对", () => {
  it("未知结果先回读 /me：一致即视为已保存并回调 onDone", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValue({ status: "unconfirmed" });
    const read = deferred<CurrentUsernameRead>();
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockReturnValue(read.promise);
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
      onDone,
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toMatchObject({ kind: "verifying", candidate: "alice" });
    expect(need().pending).toBe(true);
    expect(readCurrentUsername).toHaveBeenCalledTimes(1);

    await act(async () => {
      read.resolve({ status: "read", username: "alice" });
      await read.promise;
    });
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");
    expect(need().submission).toEqual({ kind: "saved", username: "alice" });

    act(() => renderer.unmount());
  });

  it("查到旧名不算「确定没保存」：保持未确认与输入，再核对读到新名才回调成功", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValue({ status: "unconfirmed" });
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockResolvedValueOnce({ status: "read", username: "alice" })
      .mockResolvedValue({ status: "read", username: "alice2" });
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: "alice",
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
      onDone,
    });

    act(() => need().setDraft("alice2"));
    act(() => need().submit());
    await flush();
    // 一次 GET 读到旧名不能证明服务端稍后不会落库 ⇒ 停在未确认、保留输入、不回调成功。
    expect(need().submission).toEqual({ kind: "unconfirmed", candidate: "alice2" });
    expect(need().draft).toBe("alice2");
    expect(onDone).not.toHaveBeenCalled();

    // 用户主动再核对：这次读到新名才确认；全程没有重发写请求、没有自动换候选名。
    act(() => need().retryVerification());
    await flush();
    expect(readCurrentUsername).toHaveBeenCalledTimes(2);
    expect(need().draft).toBe("alice2");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice2");

    act(() => renderer.unmount());
  });

  it("核对本身失败不等于未保存：停在未知态，用户可再次核对", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValue({ status: "unconfirmed" });
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockResolvedValueOnce({ status: "failed" })
      .mockResolvedValueOnce({ status: "read", username: "alice" });
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
      onDone,
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "unconfirmed", candidate: "alice" });
    expect(onDone).not.toHaveBeenCalled();

    act(() => need().retryVerification());
    await flush();
    expect(readCurrentUsername).toHaveBeenCalledTimes(2);
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");

    act(() => renderer.unmount());
  });

  it("核对 401 走重新登录态，不永远停在 Check again", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValue({ status: "unconfirmed" });
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockResolvedValue({ status: "sessionExpired" });
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
      onDone,
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "rejected", reason: "sessionExpired" });
    expect(onDone).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("未确认时编辑草稿不清告警；同名重试只发原候选", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValueOnce({ status: "unconfirmed" })
      .mockReturnValue(new Promise<UsernameSubmitResult>(() => undefined));
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockResolvedValue({ status: "read", username: null });
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
      onDone,
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "unconfirmed", candidate: "alice" });

    // 改草稿：告警必须留着，主按钮也不能把新名字发出去。
    act(() => need().setDraft("bob"));
    expect(need().submission).toEqual({ kind: "unconfirmed", candidate: "alice" });
    expect(need().canSubmit).toBe(false);

    // 显式同名重试：发的是原候选 alice，不是草稿里的 bob。
    act(() => need().retrySubmission());
    expect(submit).toHaveBeenLastCalledWith("alice");
    expect(submit).toHaveBeenCalledTimes(2);
    expect(need().submission).toMatchObject({ kind: "saving", candidate: "alice" });
    expect(need().draft).toBe("bob");

    act(() => renderer.unmount());
  });

  it("同名重试同一帧双击只发一次；旧回包仍只按原候选收口", async () => {
    const retry = deferred<UsernameSubmitResult>();
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValueOnce({ status: "unconfirmed" })
      .mockReturnValue(retry.promise);
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockResolvedValueOnce({ status: "read", username: null });
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
      onDone,
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "unconfirmed", candidate: "alice" });

    act(() => need().retrySubmission());
    act(() => need().retrySubmission());
    expect(submit).toHaveBeenCalledTimes(2);

    await act(async () => {
      retry.resolve({ status: "saved", username: "alice" });
      await retry.promise;
    });
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");

    act(() => renderer.unmount());
  });

  it("同 scope 失效再恢复后，旧核对 401 不落到新会话", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValue({ status: "unconfirmed" });
    const read = deferred<CurrentUsernameRead>();
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockReturnValue(read.promise);
    const onDone = vi.fn<(username: string) => void>();
    const base: FormOptions = {
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
      onDone,
    };
    const renderer = render(base);

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toMatchObject({ kind: "verifying", candidate: "alice" });

    act(() => renderer.render(<Probe {...base} identityCurrent={false} />));
    await act(async () => {
      read.resolve({ status: "sessionExpired" });
      await read.promise;
    });
    act(() => renderer.render(<Probe {...base} identityCurrent={true} />));

    expect(need().submission).not.toEqual({ kind: "rejected", reason: "sessionExpired" });
    expect(onDone).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });
});

describe("useUsernameForm 身份恢复时的在途核对", () => {
  it("旧核对未返回时恢复：verifying 复位 idle，旧 401 晚到不落到新会话", async () => {
    const read = deferred<CurrentUsernameRead>();
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValueOnce({ status: "unconfirmed" })
      .mockResolvedValue({ status: "saved", username: "alice" });
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockReturnValue(read.promise);
    const onDone = vi.fn<(username: string) => void>();
    const base: FormOptions = {
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
      onDone,
    };
    const renderer = render(base);

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toMatchObject({ kind: "verifying", candidate: "alice" });

    // 失效再恢复：旧核对还挂着，但界面复位为 idle，新会话可以继续提交。
    act(() => renderer.render(<Probe {...base} identityCurrent={false} />));
    act(() => renderer.render(<Probe {...base} identityCurrent={true} />));
    expect(need().submission).toEqual({ kind: "idle" });
    expect(need().pending).toBe(false);
    expect(need().canSubmit).toBe(true);

    // 旧核对这时才返回 401：不得把新会话打成重新登录、也不触发 onDone。
    await act(async () => {
      read.resolve({ status: "sessionExpired" });
      await read.promise;
    });
    expect(need().submission).toEqual({ kind: "idle" });
    expect(onDone).not.toHaveBeenCalled();

    // 新会话重新提交走自己的轮次。
    act(() => need().submit());
    expect(submit).toHaveBeenCalledTimes(2);
    await flush();
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");

    act(() => renderer.unmount());
  });

  it("未确认的写入风险不因身份恢复被清掉，也不自动重发", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValue({ status: "unconfirmed" });
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockResolvedValue({ status: "read", username: null });
    const base: FormOptions = {
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit, readCurrentUsername }),
    };
    const renderer = render(base);

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "unconfirmed", candidate: "alice" });

    act(() => renderer.render(<Probe {...base} identityCurrent={false} />));
    act(() => renderer.render(<Probe {...base} identityCurrent={true} />));
    expect(need().submission).toEqual({ kind: "unconfirmed", candidate: "alice" });
    expect(submit).toHaveBeenCalledTimes(1);

    act(() => renderer.unmount());
  });
});
