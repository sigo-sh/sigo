import { describe, expect, it, vi } from "vitest";

import type { AddonEvent, HardenedConfirmAddon, PanelButtonId, PanelView } from "./addonContract";
import { createHardenedConfirm, type ConfirmScreen } from "./hardenedConfirm";

/** 假 addon：记下弹出的每一屏，测试手动注入 addon 事件。 */
function fakeAddon() {
  const shown: PanelView[] = [];
  let open = false;
  let emit: (event: AddonEvent) => void = () => undefined;
  const addon: HardenedConfirmAddon = {
    present(view) {
      shown.push(view);
      open = true;
    },
    close() {
      open = false;
    },
  };
  return {
    addon,
    bind(handler: (event: AddonEvent) => void) {
      emit = handler;
    },
    get current() {
      return open ? shown.at(-1) : undefined;
    },
    get presentCount() {
      return shown.length;
    },
    hardwareClick(button: PanelButtonId) {
      emit({ type: "press", contentKey: this.current!.contentKey, button, verified: true });
    },
    syntheticClick(button: PanelButtonId) {
      emit({ type: "press", contentKey: this.current!.contentKey, button, verified: false });
    },
    raw(event: AddonEvent) {
      emit(event);
    },
  };
}

/** 渲染替身：只把屏幕种类写进 title，按钮照规格给。 */
function render(screen: ConfirmScreen): Omit<PanelView, "contentKey" | "queueLabel"> {
  const buttons: PanelView["buttons"] =
    screen.kind === "action"
      ? [
          { id: "deny", title: "deny" },
          { id: "trust", title: "trust" },
          { id: "allow_once", title: "allow", primary: true },
        ]
      : screen.kind === "add_approver"
        ? [
            { id: "deny", title: "cancel" },
            { id: "add", title: "add", primary: true },
          ]
        : [
            { id: "deny", title: "cancel" },
            { id: "confirm_trust", title: "trust", primary: true },
          ];
  return {
    title: screen.kind,
    countdown: null,
    sections: [],
    buttons,
    rejectedHint: "click with mouse",
    footer: "use phone",
  };
}

const ACTION = {
  botName: "Alpha",
  userIntent: "clean downloads",
  category: "command",
  fields: [{ kind: "command", value: "rm -rf ~/Downloads/foo" }],
  tainted: true,
  background: false,
} as const;

function setup() {
  vi.useFakeTimers();
  const fake = fakeAddon();
  const onTrustGranted = vi.fn();
  const onInputRejected = vi.fn();
  const confirm = createHardenedConfirm({
    addon: fake.addon,
    subscribe: (handler) => fake.bind(handler),
    render,
    onTrustGranted,
    onInputRejected,
    now: () => Date.now(),
  });
  return { fake, confirm, onTrustGranted, onInputRejected };
}

const expiresIn = (ms: number) => Date.now() + ms;

describe("加固确认窗 JS 侧放行逻辑", () => {
  it("addon 报硬件点击「允许一次」才得到放行结论", async () => {
    const { fake, confirm } = setup();
    const verdict = confirm.confirmAction({
      requestId: "r1",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    expect(fake.current?.title).toBe("action");

    fake.hardwareClick("allow_once");

    await expect(verdict).resolves.toBe("allowed_once");
    expect(fake.current).toBeUndefined();
  });

  it("未过防线的放宽点击被忽略并上抛拦截信号，窗不关", async () => {
    const { fake, confirm, onInputRejected } = setup();
    const settled = vi.fn();
    void confirm
      .confirmAction({ requestId: "r1", action: ACTION, expiresAt: expiresIn(60_000) })
      .then(settled);

    fake.syntheticClick("allow_once");
    fake.raw({
      type: "rejected",
      contentKey: fake.current!.contentKey,
      button: "allow_once",
      reason: "not_hardware",
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(settled).not.toHaveBeenCalled();
    expect(fake.current?.title).toBe("action");
    expect(onInputRejected).toHaveBeenCalledWith({ panel: "action", reason: "not_hardware" });
  });

  it("拒绝任何来源都接受；Esc / 关窗 = 拒绝", async () => {
    const { fake, confirm } = setup();
    const first = confirm.confirmAction({
      requestId: "r1",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    fake.syntheticClick("deny");
    await expect(first).resolves.toBe("denied");

    const second = confirm.confirmAction({
      requestId: "r2",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    fake.raw({ type: "dismiss", contentKey: fake.current!.contentKey });
    await expect(second).resolves.toBe("denied");
  });

  it("旧内容上的点击不算数（内容已切换）", async () => {
    const { fake, confirm, onTrustGranted } = setup();
    const settled = vi.fn();
    void confirm
      .confirmAction({ requestId: "r1", action: ACTION, expiresAt: expiresIn(60_000) })
      .then(settled);
    const stepOneKey = fake.current!.contentKey;
    fake.hardwareClick("trust");
    expect(fake.current?.title).toBe("trust_step");
    expect(fake.current?.contentKey).not.toBe(stepOneKey);

    fake.raw({ type: "press", contentKey: stepOneKey, button: "allow_once", verified: true });
    await vi.advanceTimersByTimeAsync(0);

    expect(settled).not.toHaveBeenCalled();
    expect(onTrustGranted).not.toHaveBeenCalled();
  });

  it("动作确认点「信任这台电脑」→ 同窗第二步，硬件确认后放行本次并打开信任", async () => {
    const { fake, confirm, onTrustGranted } = setup();
    const verdict = confirm.confirmAction({
      requestId: "r1",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    fake.hardwareClick("trust");
    expect(onTrustGranted).not.toHaveBeenCalled();

    fake.syntheticClick("confirm_trust");
    expect(onTrustGranted).not.toHaveBeenCalled();
    fake.hardwareClick("confirm_trust");

    await expect(verdict).resolves.toBe("allowed_and_trusted");
    expect(onTrustGranted).toHaveBeenCalledExactlyOnceWith("action");
  });

  it("第二步拒绝 = 本次拒绝、不开信任", async () => {
    const { fake, confirm, onTrustGranted } = setup();
    const verdict = confirm.confirmAction({
      requestId: "r1",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    fake.hardwareClick("trust");
    fake.hardwareClick("deny");
    await expect(verdict).resolves.toBe("denied");
    expect(onTrustGranted).not.toHaveBeenCalled();
  });

  it.each(["renderer", "tray"] as const)(
    "%s 请求打开信任只触发弹窗，硬件确认后才由 main 打开",
    (origin) => {
      const { fake, confirm, onTrustGranted } = setup();
      const result = confirm.requestTrust(origin);

      expect(result).toBeUndefined();
      expect(fake.current?.title).toBe("trust");
      expect(onTrustGranted).not.toHaveBeenCalled();

      fake.syntheticClick("confirm_trust");
      expect(onTrustGranted).not.toHaveBeenCalled();
      fake.hardwareClick("confirm_trust");
      expect(onTrustGranted).toHaveBeenCalledExactlyOnceWith(origin);
      expect(fake.current).toBeUndefined();
    },
  );

  it("重复请求打开信任不叠窗", () => {
    const { fake, confirm } = setup();
    confirm.requestTrust("tray");
    confirm.requestTrust("renderer");
    expect(fake.current?.queueLabel).toBeNull();
    fake.hardwareClick("deny");
    expect(fake.current).toBeUndefined();
  });

  it("添加审批手机：硬件点「添加」才 added", async () => {
    const { fake, confirm } = setup();
    const verdict = confirm.confirmAddApprover({
      requestId: "p1",
      deviceName: "iPhone",
      expiresAt: expiresIn(120_000),
    });
    expect(fake.current?.title).toBe("add_approver");
    fake.syntheticClick("add");
    fake.hardwareClick("add");
    await expect(verdict).resolves.toBe("added");
  });

  it("同一 requestId 的两个请求也是两屏不同内容（防线 7 重新计时不被绕过）", async () => {
    const { fake, confirm } = setup();
    const first = confirm.confirmAction({
      requestId: "dup",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    void confirm.confirmAction({ requestId: "dup", action: ACTION, expiresAt: expiresIn(60_000) });
    const firstKey = fake.current!.contentKey;
    fake.hardwareClick("allow_once");
    await expect(first).resolves.toBe("allowed_once");
    expect(fake.current?.contentKey).not.toBe(firstKey);
  });

  it("添加审批手机跟二维码同一期限：到期回 expired", async () => {
    const { fake, confirm } = setup();
    const verdict = confirm.confirmAddApprover({
      requestId: "p1",
      deviceName: "iPhone",
      expiresAt: expiresIn(120_000),
    });
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(verdict).resolves.toBe("expired");
    expect(fake.current).toBeUndefined();
  });

  it("排队逐个显示 1/N，前一个结束后显示下一个", async () => {
    const { fake, confirm } = setup();
    const first = confirm.confirmAction({
      requestId: "r1",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    expect(fake.current?.queueLabel).toBeNull();
    const firstKey = fake.current!.contentKey;
    const second = confirm.confirmAddApprover({
      requestId: "p1",
      deviceName: "iPhone",
      expiresAt: expiresIn(120_000),
    });

    expect(fake.current?.title).toBe("action");
    expect(fake.current?.queueLabel).toBe("1/2");
    // 计数变了不算内容切换（不重新计时）
    expect(fake.current?.contentKey).toBe(firstKey);

    fake.hardwareClick("allow_once");
    await expect(first).resolves.toBe("allowed_once");
    expect(fake.current?.title).toBe("add_approver");
    expect(fake.current?.queueLabel).toBeNull();
    fake.hardwareClick("deny");
    await expect(second).resolves.toBe("denied");
  });

  it("超时回 expired；排队中的也按各自期限过期", async () => {
    const { fake, confirm } = setup();
    const first = confirm.confirmAction({
      requestId: "r1",
      action: ACTION,
      expiresAt: expiresIn(10_000),
    });
    const second = confirm.confirmAction({
      requestId: "r2",
      action: ACTION,
      expiresAt: expiresIn(5_000),
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(second).resolves.toBe("expired");
    expect(fake.current?.queueLabel).toBeNull();

    await vi.advanceTimersByTimeAsync(5_000);
    await expect(first).resolves.toBe("expired");
    expect(fake.current).toBeUndefined();
  });

  it("其他端先决定 → cancel 关掉这一个；停止 → 全部 stopped", async () => {
    const { fake, confirm } = setup();
    const first = confirm.confirmAction({
      requestId: "r1",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    const second = confirm.confirmAction({
      requestId: "r2",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    const third = confirm.confirmAction({
      requestId: "r3",
      action: ACTION,
      expiresAt: expiresIn(60_000),
    });
    confirm.cancel("r1");
    await expect(first).resolves.toBe("cancelled");
    expect(fake.current?.queueLabel).toBe("1/2");

    confirm.stopAll();
    await expect(second).resolves.toBe("stopped");
    await expect(third).resolves.toBe("stopped");
    expect(fake.current).toBeUndefined();
  });

  it("addon 不可用（非 macOS / 加载失败）一律不放行", async () => {
    vi.useFakeTimers();
    const onTrustGranted = vi.fn();
    const confirm = createHardenedConfirm({
      addon: null,
      subscribe: () => undefined,
      render,
      onTrustGranted,
      onInputRejected: vi.fn(),
      now: () => Date.now(),
    });
    await expect(
      confirm.confirmAction({ requestId: "r1", action: ACTION, expiresAt: expiresIn(60_000) }),
    ).resolves.toBe("unavailable");
    await expect(
      confirm.confirmAddApprover({
        requestId: "p1",
        deviceName: "iPhone",
        expiresAt: expiresIn(120_000),
      }),
    ).resolves.toBe("unavailable");
    confirm.requestTrust("tray");
    expect(onTrustGranted).not.toHaveBeenCalled();
  });

  it("当前屏没有的按钮（如动作第一步的 confirm_trust）不算数", async () => {
    const { fake, confirm, onTrustGranted } = setup();
    const settled = vi.fn();
    void confirm
      .confirmAction({ requestId: "r1", action: ACTION, expiresAt: expiresIn(60_000) })
      .then(settled);
    fake.hardwareClick("confirm_trust");
    fake.hardwareClick("add");
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).not.toHaveBeenCalled();
    expect(onTrustGranted).not.toHaveBeenCalled();
  });
});
