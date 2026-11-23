// 壳级反馈通道单测（SIGLA-623）——契约形状（toast.custom 的调用）与 defer-until-idle 时序。
//
// ⚠️ 通道是模块级单例（deferredFeedback / unsubscribeSheetIdle / sheetGate），跨用例会串态 ⇒ 每个用例前
// `vi.resetModules()` + 动态 import 拿到**全新**的通道实例（vi.mock 工厂不随 resetModules 失效）。
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { NotifyToast } from "./feedback";
import { LONG_FEEDBACK_DURATION_MS, SHORT_FEEDBACK_DURATION_MS } from "./feedbackDuration";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  toastCustom: vi.fn(),
  toastDismiss: vi.fn(),
  sheetOpen: false,
  idleCallbacks: new Set<() => void>(),
}));

vi.mock("sonner-native", () => ({
  toast: { custom: mocks.toastCustom, dismiss: mocks.toastDismiss },
  Toaster: () => null,
}));

let notify: NotifyToast;
let discardFeedback: () => void;
let setFeedbackSuppressed: (suppressed: boolean) => void;
let connectFeedbackSheetGate: typeof import("./feedback").connectFeedbackSheetGate;
/** 注入的 toast 主体替身（真件经 `FeedbackToaster` 注入，见 feedback.tsx 文件头，SIGLA-1692）。 */
function toastBody(_props: { message: string; severity: string }) {
  return null;
}

beforeEach(async () => {
  mocks.toastCustom.mockReset();
  mocks.toastDismiss.mockReset();
  mocks.sheetOpen = false;
  mocks.idleCallbacks.clear();
  vi.resetModules();
  const feedback = await import("./feedback");
  feedback.connectFeedbackSheetGate({
    isSheetOpen: () => mocks.sheetOpen,
    subscribeSheetIdle: (callback) => {
      mocks.idleCallbacks.add(callback);
      return () => mocks.idleCallbacks.delete(callback);
    },
  });
  notify = feedback.notify;
  discardFeedback = feedback.discardFeedback;
  setFeedbackSuppressed = feedback.setFeedbackSuppressed;
  connectFeedbackSheetGate = feedback.connectFeedbackSheetGate;
  feedback.connectFeedbackToastBody((message, severity) =>
    createElement(toastBody, { message, severity }),
  );
});

/** 模拟 sheet 全部退出：content 清空 → idle 信号逐个触发。 */
function drainIdle() {
  mocks.sheetOpen = false;
  for (const callback of [...mocks.idleCallbacks]) {
    mocks.idleCallbacks.delete(callback);
    callback();
  }
}

describe("notify 契约", () => {
  it("toast 主体渲染件接上前的反馈先排队，接上即按序发布", async () => {
    vi.resetModules();
    const fresh = await import("./feedback");
    fresh.notify("Order canceled");
    fresh.notify("Order filled", "success");
    expect(mocks.toastCustom).not.toHaveBeenCalled();

    fresh.connectFeedbackToastBody((message, severity) =>
      createElement(toastBody, { message, severity }),
    );
    expect(mocks.toastCustom.mock.calls.map(([element]) => element.props)).toEqual([
      { message: "Order canceled", severity: "info" },
      { message: "Order filled", severity: "success" },
    ]);
  });

  it("无 sheet 时立即发布：toast.custom 收到 FeedbackToastBody 与按文案长度算的时长", () => {
    notify("Order canceled");
    expect(mocks.toastCustom).toHaveBeenCalledWith(
      expect.objectContaining({
        type: toastBody,
        props: expect.objectContaining({ message: "Order canceled", severity: "info" }),
      }),
      { duration: SHORT_FEEDBACK_DURATION_MS },
    );
  });

  it("severity 可选（默认 info），显式 error / success / warning 原样透传", () => {
    notify("went wrong", "error");
    expect(mocks.toastCustom).toHaveBeenCalledWith(
      expect.objectContaining({ props: expect.objectContaining({ severity: "error" }) }),
      expect.anything(),
    );
  });

  it("长文案（拒单原因）时长走长档 4500ms", () => {
    const long = "Order could not immediately match against any resting orders.";
    notify(long, "error");
    expect(mocks.toastCustom).toHaveBeenCalledWith(expect.anything(), {
      duration: LONG_FEEDBACK_DURATION_MS,
    });
  });
});

describe("notify defer-until-idle（G4：sheet 存活期间不发布）", () => {
  it("有 sheet 时暂存，等 sheet 真正退出才发布", () => {
    mocks.sheetOpen = true;
    notify("deferred");
    expect(mocks.toastCustom).not.toHaveBeenCalled();

    drainIdle();
    expect(mocks.toastCustom).toHaveBeenCalledTimes(1);
    expect(mocks.toastCustom).toHaveBeenCalledWith(
      expect.objectContaining({ props: expect.objectContaining({ message: "deferred" }) }),
      expect.anything(),
    );
  });

  it("同一 sheet 存活期间连发多条，退出后按序全部发布", () => {
    mocks.sheetOpen = true;
    notify("first");
    notify("second");
    expect(mocks.toastCustom).not.toHaveBeenCalled();

    drainIdle();
    expect(mocks.toastCustom).toHaveBeenCalledTimes(2);
    const messages = mocks.toastCustom.mock.calls.map(
      (call) => (call[0] as { props: { message: string } }).props.message,
    );
    expect(messages).toEqual(["first", "second"]);
  });

  it("sheet 一直开着则一直暂存（不提前发布）", () => {
    mocks.sheetOpen = true;
    notify("waiting");
    expect(mocks.toastCustom).not.toHaveBeenCalled();
  });

  it("重新接线（Fast Refresh 重跑宿主模块）：暂存的反馈改挂新闸门，旧订阅退订", () => {
    mocks.sheetOpen = true;
    notify("pending");
    expect(mocks.idleCallbacks.size).toBe(1);

    const nextIdle = new Set<() => void>();
    connectFeedbackSheetGate({
      isSheetOpen: () => true,
      subscribeSheetIdle: (callback) => {
        nextIdle.add(callback);
        return () => nextIdle.delete(callback);
      },
    });
    expect(mocks.idleCallbacks.size).toBe(0);
    expect(nextIdle.size).toBe(1);

    for (const callback of nextIdle) callback();
    expect(mocks.toastCustom).toHaveBeenCalledTimes(1);
  });
});

describe('notify whileSheetOpen: "show"（调用方显式选择：sheet 开着也立即发布）', () => {
  it("sheet 开着时立即 toast.custom，不进暂存队列", () => {
    mocks.sheetOpen = true;
    notify("Image saved to your photos", "success", { whileSheetOpen: "show" });
    expect(mocks.toastCustom).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: toastBody,
        props: expect.objectContaining({
          message: "Image saved to your photos",
          severity: "success",
        }),
      }),
      { duration: SHORT_FEEDBACK_DURATION_MS },
    );

    // 未订阅 idle、也没东西排队：sheet 退出后不会重复发布。
    expect(mocks.idleCallbacks.size).toBe(0);
    drainIdle();
    expect(mocks.toastCustom).toHaveBeenCalledTimes(1);
  });

  it("显式 defer 等同默认：sheet 开着仍暂存", () => {
    mocks.sheetOpen = true;
    notify("deferred", "info", { whileSheetOpen: "defer" });
    expect(mocks.toastCustom).not.toHaveBeenCalled();
    drainIdle();
    expect(mocks.toastCustom).toHaveBeenCalledTimes(1);
  });
});

describe("discardFeedback（账户切换，SIGLA-1437）", () => {
  it("丢掉排队等 sheet 退场的反馈，并收起已在屏上的 toast——旧账户的反馈不落到新账户界面", () => {
    mocks.sheetOpen = true;
    notify("Order filled", "success");
    discardFeedback();
    drainIdle();

    expect(mocks.toastCustom).not.toHaveBeenCalled();
    expect(mocks.toastDismiss).toHaveBeenCalledTimes(1);
  });

  it("丢弃之后的新反馈照常发布", () => {
    discardFeedback();
    notify("Switched", "info");
    expect(mocks.toastCustom).toHaveBeenCalledTimes(1);
  });

  it("切换中压住通道：期间的反馈丢弃，放开后照常发布", () => {
    setFeedbackSuppressed(true);
    notify("Order filled", "success");
    setFeedbackSuppressed(false);
    expect(mocks.toastCustom).not.toHaveBeenCalled();
    notify("Switched", "info");
    expect(mocks.toastCustom).toHaveBeenCalledTimes(1);
  });
});
