// 设名 / 改名表单的身份有效期（SIGLA-1632）：失效期间不发写、同 scope 恢复后的旧回包丢弃、
// 在途 transient 状态复位、新会话可继续提交。输入 / 占用 / 提交见同名测试文件。
import { act, useEffect } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  UsernameAvailabilityResult,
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
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

describe("useUsernameForm 身份有效期（写路径）", () => {
  it("身份失效期间不发写、也不发同名重试", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValueOnce({ status: "unconfirmed" })
      .mockResolvedValue({ status: "saved", username: "alice" });
    const readCurrentUsername = vi
      .fn<UsernameFormPorts["readCurrentUsername"]>()
      .mockResolvedValue({ status: "read", username: null });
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
    expect(need().submission).toEqual({ kind: "unconfirmed", candidate: "alice" });

    act(() => renderer.render(<Probe {...base} identityCurrent={false} />));
    expect(need().canSubmit).toBe(false);
    act(() => need().submit());
    act(() => need().retrySubmission());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("同 scope 失效再恢复后，旧 saved 回包不触发 onDone、不落 saved", async () => {
    const pending = deferred<UsernameSubmitResult>();
    const submit = vi.fn<UsernameFormPorts["submit"]>().mockReturnValue(pending.promise);
    const onDone = vi.fn<(username: string) => void>();
    const base: FormOptions = {
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
      onDone,
    };
    const renderer = render(base);

    act(() => need().setDraft("Alice"));
    act(() => need().submit());

    // 失效期间结算：丢弃。
    act(() => renderer.render(<Probe {...base} identityCurrent={false} />));
    await act(async () => {
      pending.resolve({ status: "saved", username: "alice" });
      await pending.promise;
    });
    expect(onDone).not.toHaveBeenCalled();

    // 同 scope 恢复：旧 epoch 已作废，仍不得「复活」成 saved；在途态复位、新会话可继续操作。
    act(() => renderer.render(<Probe {...base} identityCurrent={true} />));
    expect(need().submission).toEqual({ kind: "idle" });
    expect(need().pending).toBe(false);
    expect(need().canSubmit).toBe(true);
    expect(onDone).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("旧写未返回时恢复：新会话可再次提交，旧 finally 晚到不影响新请求", async () => {
    const first = deferred<UsernameSubmitResult>();
    const second = deferred<UsernameSubmitResult>();
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValue(second.promise);
    const onDone = vi.fn<(username: string) => void>();
    const base: FormOptions = {
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
      onDone,
    };
    const renderer = render(base);

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    expect(need().submission).toMatchObject({ kind: "saving", candidate: "alice" });

    // 失效再恢复：旧在途写仍挂着，但界面不再是 loading，新会话可以再提交。
    act(() => renderer.render(<Probe {...base} identityCurrent={false} />));
    act(() => renderer.render(<Probe {...base} identityCurrent={true} />));
    expect(need().submission).toEqual({ kind: "idle" });
    expect(need().pending).toBe(false);
    expect(need().canSubmit).toBe(true);

    act(() => need().submit());
    expect(submit).toHaveBeenCalledTimes(2);
    expect(need().submission).toMatchObject({ kind: "saving", candidate: "alice" });

    // 旧请求这时才结算：不得触发 onDone，也不得解锁 / 改写新请求的 pending。
    await act(async () => {
      first.resolve({ status: "saved", username: "alice" });
      await first.promise;
    });
    expect(onDone).not.toHaveBeenCalled();
    expect(need().submission).toMatchObject({ kind: "saving", candidate: "alice" });
    expect(need().pending).toBe(true);

    await act(async () => {
      second.resolve({ status: "saved", username: "alice" });
      await second.promise;
    });
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");

    act(() => renderer.unmount());
  });

  it("同 scope 失效再恢复后，旧冲突 / 失败回包也不落到新会话", async () => {
    const pending = deferred<UsernameSubmitResult>();
    const submit = vi.fn<UsernameFormPorts["submit"]>().mockReturnValue(pending.promise);
    const base: FormOptions = {
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
    };
    const renderer = render(base);

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    act(() => renderer.render(<Probe {...base} identityCurrent={false} />));
    await act(async () => {
      pending.resolve({ status: "unavailable" });
      await pending.promise;
    });
    act(() => renderer.render(<Probe {...base} identityCurrent={true} />));

    expect(need().submission).toEqual({ kind: "idle" });
    expect(need().availability).toEqual({ kind: "idle" });
    expect(need().canSubmit).toBe(true);

    act(() => renderer.unmount());
  });

  it("旧占用查询未返回时恢复：checking 复位 idle，同名重查不被旧锁挡住、旧回包不清新锁", async () => {
    const first = deferred<UsernameAvailabilityResult>();
    const second = deferred<UsernameAvailabilityResult>();
    const checkAvailability = vi
      .fn<UsernameFormPorts["checkAvailability"]>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValue(second.promise);
    const base: FormOptions = {
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ checkAvailability }),
    };
    const renderer = render(base);

    act(() => need().setDraft("alice"));
    act(() => need().checkAvailability());
    expect(need().availability).toMatchObject({ kind: "checking", candidate: "alice" });

    act(() => renderer.render(<Probe {...base} identityCurrent={false} />));
    act(() => renderer.render(<Probe {...base} identityCurrent={true} />));
    expect(need().availability).toEqual({ kind: "idle" });

    // 同一个名字重查：旧 epoch 的在途锁不挡新会话（checking 中仍防重）。
    act(() => need().checkAvailability());
    act(() => need().checkAvailability());
    expect(checkAvailability).toHaveBeenCalledTimes(2);
    expect(need().availability).toMatchObject({ kind: "checking", candidate: "alice" });

    // 旧请求结算：既不改写结果，也不清新请求的 checking 锁。
    await act(async () => {
      first.resolve({ status: "answered", available: true });
      await first.promise;
    });
    expect(need().availability).toMatchObject({ kind: "checking", candidate: "alice" });

    await act(async () => {
      second.resolve({ status: "answered", available: false });
      await second.promise;
    });
    expect(need().availability).toEqual({ kind: "unavailable", candidate: "alice" });

    act(() => renderer.unmount());
  });

  it("大小写归一后保存成功：草稿换成服务端名，dirty=false", async () => {
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: "alice",
      identityScope: "wallet-a#session-1",
      ports: makePorts({
        submit: vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({
          status: "saved",
          username: "alice2",
        }),
      }),
      onDone,
    });

    act(() => need().setDraft("ALICE2"));
    act(() => need().submit());
    await flush();
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice2");
    expect(need().draft).toBe("alice2");
    expect(need().dirty).toBe(false);

    act(() => renderer.unmount());
  });

  it("保存成功后 dirty=false，草稿回到服务端确认名（父级 props 未刷新也不误判未保存）", async () => {
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({
        submit: vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({
          status: "saved",
          username: "alice",
        }),
      }),
      onDone,
    });

    act(() => need().setDraft("Alice"));
    expect(need().dirty).toBe(true);
    act(() => need().submit());
    await flush();
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");
    expect(need().draft).toBe("alice");
    expect(need().dirty).toBe(false);

    act(() => renderer.unmount());
  });
});
