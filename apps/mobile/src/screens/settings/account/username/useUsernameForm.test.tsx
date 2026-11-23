// 设名 / 改名表单状态机（SIGLA-1632）：输入校验、占用提示、提交判定、响应丢失核对、
// 乱序回包与卸载后的迟到回包。端口用测试回调注入，不触碰任何会话 / HTTP 实现。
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

describe("useUsernameForm 输入与可提交性", () => {
  it("保留用户输入，同时给出小写归一结果与格式原因（规则来自 users 域）", () => {
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts(),
    });

    act(() => need().setDraft("Al"));
    expect(need().draft).toBe("Al");
    expect(need().normalized).toBeNull();
    expect(need().validationIssue).toBe("tooShort");
    expect(need().canSubmit).toBe(false);

    act(() => need().setDraft("Alice"));
    expect(need().normalized).toBe("alice");
    expect(need().validationIssue).toBeNull();
    expect(need().dirty).toBe(true);
    expect(need().canSubmit).toBe(true);

    act(() => need().setDraft("alice_1"));
    expect(need().validationIssue).toBe("invalidCharacters");
    expect(need().canSubmit).toBe(false);

    act(() => renderer.unmount());
  });

  it("改名初值就是服务端当前名：挂载不 dirty；仅大小写不同算无变化、不查不提交", () => {
    const ports = makePorts();
    const renderer = render({
      currentUsername: "alice",
      identityScope: "wallet-a#session-1",
      ports,
    });

    expect(need().draft).toBe("alice");
    expect(need().dirty).toBe(false);
    expect(need().unchanged).toBe(true);
    expect(need().canSubmit).toBe(false);

    act(() => need().setDraft("ALICE"));
    expect(need().normalized).toBe("alice");
    expect(need().unchanged).toBe(true);
    expect(need().dirty).toBe(true);
    expect(need().canSubmit).toBe(false);

    // 当前名（含仅大小写不同）不查占用，也不显示 unavailable。
    act(() => need().checkAvailability());
    expect(ports.checkAvailability).not.toHaveBeenCalled();
    expect(need().availability).toEqual({ kind: "idle" });

    act(() => need().setDraft("alice2"));
    expect(need().canSubmit).toBe(true);

    act(() => renderer.unmount());
  });
});

describe("useUsernameForm 占用查询（提示，不是预订）", () => {
  it("乱序回包只认当前草稿：后发先至的旧结果不覆盖新候选", async () => {
    const first = deferred<UsernameAvailabilityResult>();
    const second = deferred<UsernameAvailabilityResult>();
    const checkAvailability = vi
      .fn<UsernameFormPorts["checkAvailability"]>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ checkAvailability }),
    });

    act(() => need().setDraft("alice"));
    act(() => need().checkAvailability());
    expect(need().availability).toMatchObject({ kind: "checking", candidate: "alice" });

    act(() => need().setDraft("alice2"));
    act(() => need().checkAvailability());
    await act(async () => {
      second.resolve({ status: "answered", available: false });
      await second.promise;
    });
    expect(need().availability).toEqual({ kind: "unavailable", candidate: "alice2" });
    expect(need().canSubmit).toBe(false);

    await act(async () => {
      first.resolve({ status: "answered", available: true });
      await first.promise;
    });
    expect(need().availability).toEqual({ kind: "unavailable", candidate: "alice2" });

    act(() => renderer.unmount());
  });

  it("查询失败只说明没读到，不禁止提交；改草稿清掉旧提示", async () => {
    const checkAvailability = vi
      .fn<UsernameFormPorts["checkAvailability"]>()
      .mockResolvedValue({ status: "failed" });
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ checkAvailability }),
    });

    act(() => need().setDraft("alice"));
    act(() => need().checkAvailability());
    await flush();
    expect(need().availability).toEqual({ kind: "checkFailed", candidate: "alice" });
    expect(need().canSubmit).toBe(true);

    act(() => need().setDraft("alice2"));
    expect(need().availability).toEqual({ kind: "idle" });

    act(() => renderer.unmount());
  });

  it("同一名字在途时防重；查到失败后可原地重查成功（网络恢复）", async () => {
    const first = deferred<UsernameAvailabilityResult>();
    const checkAvailability = vi
      .fn<UsernameFormPorts["checkAvailability"]>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ status: "answered", available: true });
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ checkAvailability }),
    });

    act(() => need().setDraft("alice"));
    act(() => need().checkAvailability());
    act(() => need().checkAvailability());
    // 同一个名字正在查：防重（只发一次）。
    expect(checkAvailability).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve({ status: "failed" });
      await first.promise;
    });
    expect(need().availability).toEqual({ kind: "checkFailed", candidate: "alice" });

    // 网络恢复后同一个名字必须能再查：失败态不拦重试（旧实现的 return 会卡死在这里）。
    act(() => need().checkAvailability());
    expect(need().availability).toMatchObject({ kind: "checking", candidate: "alice" });
    await flush();
    expect(need().availability).toEqual({ kind: "available", candidate: "alice" });
    expect(checkAvailability).toHaveBeenCalledTimes(2);

    act(() => renderer.unmount());
  });
});

describe("useUsernameForm 提交与失败边界", () => {
  it("提交在途禁重复提交，成功后把服务端归一的名字交给 onDone，且 saved 不再可提交", async () => {
    const pending = deferred<UsernameSubmitResult>();
    const submit = vi.fn<UsernameFormPorts["submit"]>().mockReturnValue(pending.promise);
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
      onDone,
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    expect(need().submission).toMatchObject({ kind: "saving", candidate: "alice" });
    expect(need().pending).toBe(true);
    expect(need().canSubmit).toBe(false);

    // 同一渲染帧内双击也不发第二笔写。
    act(() => need().submit());
    expect(submit).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve({ status: "saved", username: "alice" });
      await pending.promise;
    });
    expect(need().submission).toEqual({ kind: "saved", username: "alice" });
    expect(onDone).toHaveBeenCalledExactlyOnceWith("alice");
    expect(need().canSubmit).toBe(false);

    act(() => need().submit());
    expect(submit).toHaveBeenCalledTimes(1);

    act(() => renderer.unmount());
  });

  it("提交冲突清掉先前的可用提示（不能同时 Available 与冲突），保留输入", async () => {
    const ports = makePorts({
      checkAvailability: vi
        .fn<UsernameFormPorts["checkAvailability"]>()
        .mockResolvedValue({ status: "answered", available: true }),
      submit: vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({ status: "unavailable" }),
    });
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports,
    });

    act(() => need().setDraft("Alice"));
    act(() => need().checkAvailability());
    await flush();
    expect(need().availability).toEqual({ kind: "available", candidate: "alice" });

    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "rejected", reason: "unavailable" });
    expect(need().availability).toEqual({ kind: "unavailable", candidate: "alice" });
    expect(need().draft).toBe("Alice");

    act(() => renderer.unmount());
  });

  it("校验失败留在当前输入", async () => {
    const submit = vi.fn<UsernameFormPorts["submit"]>().mockResolvedValue({ status: "validation" });
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "rejected", reason: "validation" });
    expect(need().draft).toBe("Alice");

    act(() => renderer.unmount());
  });

  it("429 保留适配器给的 Retry-After 秒数；缺值不猜配额", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValueOnce({ status: "rateLimited", retryAfterSeconds: 45 })
      .mockResolvedValueOnce({ status: "rateLimited" });
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "rateLimited", retryAfterSeconds: 45 });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "rateLimited", retryAfterSeconds: null });

    act(() => renderer.unmount());
  });

  it("冷却沿用服务端 retryAt", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValue({ status: "cooldown", retryAt: "2026-11-05T08:00:00.000Z" });
    const renderer = render({
      currentUsername: "alice",
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
    });

    act(() => need().setDraft("alice2"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({
      kind: "cooldown",
      retryAt: "2026-11-05T08:00:00.000Z",
    });

    act(() => renderer.unmount());
  });

  it("提交 401 单独成态，供屏上按 1631 的边界提示重新登录", async () => {
    const submit = vi
      .fn<UsernameFormPorts["submit"]>()
      .mockResolvedValue({ status: "sessionExpired" });
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    await flush();
    expect(need().submission).toEqual({ kind: "rejected", reason: "sessionExpired" });

    act(() => renderer.unmount());
  });
});

describe("useUsernameForm 身份隔离与卸载", () => {
  it("切身份后的旧提交回包不触发 onDone（新身份由 keyed form 重挂）", async () => {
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
    act(() => renderer.render(<Probe {...base} identityScope="wallet-b#session-7" />));

    await act(async () => {
      pending.resolve({ status: "saved", username: "alice" });
      await pending.promise;
    });
    expect(onDone).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("卸载后的迟到回包既不回调也不写状态", async () => {
    const pending = deferred<UsernameSubmitResult>();
    const submit = vi.fn<UsernameFormPorts["submit"]>().mockReturnValue(pending.promise);
    const onDone = vi.fn<(username: string) => void>();
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ submit }),
      onDone,
    });

    act(() => need().setDraft("Alice"));
    act(() => need().submit());
    act(() => renderer.unmount());

    await act(async () => {
      pending.resolve({ status: "saved", username: "alice" });
      await pending.promise;
    });
    expect(onDone).not.toHaveBeenCalled();
  });

  it("占用查询在卸载后回包也不改写状态（无异常外溢）", async () => {
    const pendingCheck = deferred<UsernameAvailabilityResult>();
    const checkAvailability = vi
      .fn<UsernameFormPorts["checkAvailability"]>()
      .mockReturnValue(pendingCheck.promise);
    const renderer = render({
      currentUsername: null,
      identityScope: "wallet-a#session-1",
      ports: makePorts({ checkAvailability }),
    });

    act(() => need().setDraft("alice"));
    act(() => need().checkAvailability());
    act(() => renderer.unmount());

    await act(async () => {
      pendingCheck.resolve({ status: "answered", available: true });
      await pendingCheck.promise;
    });
    expect(need().availability).toMatchObject({ kind: "checking", candidate: "alice" });
  });
});
