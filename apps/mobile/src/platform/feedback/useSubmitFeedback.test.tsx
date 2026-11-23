// 写动作反馈（SIGLA-1044）：以「宿主 sheet」视角断言三态与「失败不关」。
//
// 业务代码全跑真身（`runSubmitFeedback` / `useSubmitFeedback` / `SubmitFeedbackNotice`）；替身只有
// toast 通道（`./feedback` 的 notify，渲染归 sonner、jsdom 不渲）、RN 宿主组件与主题色读取（纯视觉）。
// 「宿主 sheet 被关 / 被换走」在单宿主模型（ADR-0063）下就是 sheet body 卸载，用 unmount 模拟。
import { act } from "react";
import { Pressable, Text } from "react-native";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setDisplayVerboseErrors } from "@sigla/trade-settings";

import { TransDefaultComponent } from "../i18n/transDefaultComponent";
import type { SubmitFeedbackResolution } from "./submitFeedback";
import { SubmitFeedbackNotice } from "./SubmitFeedbackNotice";
import { useSubmitFeedback, type SubmitFeedbackSubmitOutcome } from "./useSubmitFeedback";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  notify: vi.fn((_message: string, _severity?: string) => undefined),
  closeSheet: vi.fn(),
}));

vi.mock("./feedback", () => ({ notify: mocks.notify }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
  Spinner: "Spinner",
}));

/** 一次可由测试手动结算的写动作。 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface HarnessProps {
  readonly run: () => Promise<string>;
  readonly resolve: (result: string) => SubmitFeedbackResolution;
  readonly onOutcome: (outcome: SubmitFeedbackSubmitOutcome<string>) => void;
}

/** 最小宿主 sheet：已填输入 + 提交；成功由「调用方」关 sheet，其余不关。输入随 sheet 存活而保留。 */
function HarnessSheet({ run, resolve, onOutcome }: HarnessProps) {
  const feedback = useSubmitFeedback();
  const submit = async () => {
    const outcome = await feedback.submit({
      run,
      resolve,
      resolveError: () => "Stake failed",
    });
    onOutcome(outcome);
    if (outcome.status === "success") mocks.closeSheet();
  };
  return (
    <>
      <Text testID="amount">12.5</Text>
      <Pressable testID="submit" disabled={feedback.isPending} onPress={submit} />
      <Pressable testID="edit" onPress={feedback.reset} />
      <SubmitFeedbackNotice state={feedback.state} />
    </>
  );
}

function textContent(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function byTestId(root: Root, testID: string): TestInstance | undefined {
  return root.container.queryAll((element) => element.props.testID === testID)[0];
}

function press(root: Root, testID: string): Promise<void> {
  const target = byTestId(root, testID);
  if (target === undefined) throw new Error(`Missing ${testID}`);
  return act(async () => {
    (target.props.onPress as () => unknown)();
  });
}

const succeed = (): SubmitFeedbackResolution => ({
  tone: "success",
  message: "Staked successfully",
});

let root: Root;
let mounted = false;

/** 模拟宿主 sheet 被关掉 / 被无关 sheet 请走：body 卸载。 */
async function closeHost() {
  mounted = false;
  await act(async () => root.unmount());
}
const outcomes: SubmitFeedbackSubmitOutcome<string>[] = [];

async function renderSheet(props: Omit<HarnessProps, "onOutcome">) {
  root = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    root.render(
      <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
        <HarnessSheet {...props} onOutcome={(outcome) => outcomes.push(outcome)} />
      </I18nProvider>,
    );
  });
}

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
  mocks.notify.mockClear();
  mocks.closeSheet.mockClear();
  mounted = true;
  outcomes.length = 0;
  act(() => setDisplayVerboseErrors(false));
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (mounted) await closeHost();
});

describe("useSubmitFeedback · 三态", () => {
  it("pending：提交后内联显示 Submitting… 并禁用提交键，结算前不发 toast", async () => {
    const write = deferred<string>();
    await renderSheet({ run: () => write.promise, resolve: succeed });

    await press(root, "submit");

    const pending = byTestId(root, "submit-feedback-pending");
    expect(pending && textContent(pending)).toBe("Submitting…");
    expect(byTestId(root, "submit")?.props.disabled).toBe(true);
    expect(mocks.notify).not.toHaveBeenCalled();

    await act(async () => write.resolve("ok"));
  });

  it("pending 文案可由调用方给出（对齐 web submitToast 的 loading）", async () => {
    const write = deferred<string>();
    root = createRoot({ textComponentTypes: ["Text"] });
    function CustomPending() {
      const feedback = useSubmitFeedback();
      return (
        <>
          <Pressable
            testID="submit"
            onPress={() =>
              feedback.submit({
                run: () => write.promise,
                resolve: succeed,
                pendingMessage: "Staking HYPE…",
              })
            }
          />
          <SubmitFeedbackNotice state={feedback.state} />
        </>
      );
    }
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
          <CustomPending />
        </I18nProvider>,
      );
    });

    await press(root, "submit");

    const pending = byTestId(root, "submit-feedback-pending");
    expect(pending && textContent(pending)).toBe("Staking HYPE…");
    await act(async () => write.resolve("ok"));
  });

  it("success：发 success toast、内联显示落地文案、结果交回调用方由其关 sheet", async () => {
    await renderSheet({ run: async () => "tx-ok", resolve: succeed });

    await press(root, "submit");

    expect(mocks.notify).toHaveBeenCalledWith("Staked successfully", "success");
    expect(outcomes).toEqual([
      { status: "success", result: "tx-ok", message: "Staked successfully" },
    ]);
    expect(mocks.closeSheet).toHaveBeenCalledTimes(1);
    expect(byTestId(root, "submit-feedback-pending")).toBeUndefined();
    expect(byTestId(root, "submit-feedback-failure")).toBeUndefined();
    // 调用方若选择不关 sheet，用户也立即看得到确认（toast 要等 sheet 退出才发布）。
    const success = byTestId(root, "submit-feedback-success");
    expect(success && textContent(success)).toBe("Staked successfully");
  });

  it("success 判据走判别联合：run 本身 resolve 出 undefined 也判成功（不靠哨兵值）", async () => {
    await renderSheet({
      run: async () => undefined as unknown as string,
      resolve: succeed,
    });

    await press(root, "submit");

    expect(outcomes[0]?.status).toBe("success");
    expect(mocks.closeSheet).toHaveBeenCalledTimes(1);
  });

  it("failure（run 抛出）：sheet 内联显示错误、不发 toast、sheet 不关、输入不丢、可直接重试", async () => {
    const run = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("User rejected the request"))
      .mockResolvedValueOnce("tx-ok");
    await renderSheet({ run, resolve: succeed });

    await press(root, "submit");

    const failure = byTestId(root, "submit-feedback-failure");
    expect(failure && textContent(failure)).toBe("Stake failed");
    expect(outcomes[0]).toMatchObject({ status: "failure", message: "Stake failed" });
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.closeSheet).not.toHaveBeenCalled();
    const amount = byTestId(root, "amount");
    expect(amount && textContent(amount)).toBe("12.5");
    expect(byTestId(root, "submit")?.props.disabled).toBe(false);

    // 重试：同一 sheet、同一输入，直接再按一次。
    await press(root, "submit");

    expect(run).toHaveBeenCalledTimes(2);
    expect(byTestId(root, "submit-feedback-failure")).toBeUndefined();
    expect(mocks.notify).toHaveBeenCalledWith("Staked successfully", "success");
    expect(mocks.closeSheet).toHaveBeenCalledTimes(1);
  });

  it("failure（resolve 判 error 的业务失败）：同样内联、不关 sheet", async () => {
    await renderSheet({
      run: async () => "rejected",
      resolve: () => ({ tone: "error", message: "Insufficient balance" }),
    });

    await press(root, "submit");

    const failure = byTestId(root, "submit-feedback-failure");
    expect(failure && textContent(failure)).toBe("Insufficient balance");
    expect(outcomes[0]).toEqual({
      status: "failure",
      message: "Insufficient balance",
      cause: "rejected",
    });
    expect(mocks.closeSheet).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("failure 缺省 resolveError 时给通用本地化摘要，不透出原始异常文本", async () => {
    root = createRoot({ textComponentTypes: ["Text"] });
    function NoResolveError() {
      const feedback = useSubmitFeedback();
      return (
        <>
          <Pressable
            testID="submit"
            onPress={() =>
              feedback.submit({
                run: () => Promise.reject(new Error("signature 0xdeadbeef")),
                resolve: succeed,
              })
            }
          />
          <SubmitFeedbackNotice state={feedback.state} />
        </>
      );
    }
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
          <NoResolveError />
        </I18nProvider>,
      );
    });

    await press(root, "submit");

    const failure = byTestId(root, "submit-feedback-failure");
    expect(failure && textContent(failure)).toBe("Submission failed. Please try again.");
    expect(textContent(root.container)).not.toContain("0xdeadbeef");
  });

  it("用户改输入后 reset 清掉上一次的失败提示", async () => {
    await renderSheet({
      run: () => Promise.reject(new Error("boom")),
      resolve: succeed,
    });
    await press(root, "submit");
    expect(byTestId(root, "submit-feedback-failure")).toBeDefined();

    await press(root, "edit");

    expect(byTestId(root, "submit-feedback-failure")).toBeUndefined();
  });
});

describe("useSubmitFeedback · 宿主边界", () => {
  it("签名期间宿主 sheet 被关掉 / 换走：失败改走 error toast（内联已无人可见）", async () => {
    const write = deferred<string>();
    await renderSheet({ run: () => write.promise, resolve: succeed });
    await press(root, "submit");

    await closeHost();
    await act(async () => write.reject(new Error("timeout")));

    expect(mocks.notify).toHaveBeenCalledWith("Stake failed", "error");
  });

  it("签名期间宿主卸载、写动作随后成功：照发 success toast", async () => {
    const write = deferred<string>();
    await renderSheet({ run: () => write.promise, resolve: succeed });
    await press(root, "submit");

    await closeHost();
    await act(async () => write.resolve("ok"));

    expect(mocks.notify).toHaveBeenCalledWith("Staked successfully", "success");
  });

  it("失败落在关闭动画里（落地时仍挂载、随即卸载）：卸载时补发 error toast", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    await renderSheet({ run: () => Promise.reject(new Error("x")), resolve: succeed });
    await press(root, "submit");
    expect(mocks.notify).not.toHaveBeenCalled();

    now.mockReturnValue(10_600);
    await closeHost();

    expect(mocks.notify).toHaveBeenCalledWith("Stake failed", "error");
  });

  it("看过内联错误、过一会儿才主动关 sheet：不再重复弹 toast", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    await renderSheet({ run: () => Promise.reject(new Error("x")), resolve: succeed });
    await press(root, "submit");

    now.mockReturnValue(15_000);
    await closeHost();

    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("warning：toast 留记录 + 内联提示，交由调用方决定关不关", async () => {
    await renderSheet({
      run: async () => "unknown",
      resolve: () => ({ tone: "warning", message: "Status is unknown. Check balances." }),
    });

    await press(root, "submit");

    expect(mocks.notify).toHaveBeenCalledWith("Status is unknown. Check balances.", "warning");
    const warning = byTestId(root, "submit-feedback-warning");
    expect(warning && textContent(warning)).toBe("Status is unknown. Check balances.");
    expect(outcomes[0]?.status).toBe("warning");
    expect(mocks.closeSheet).not.toHaveBeenCalled();
  });

  it("pending 期间重复提交被谢绝，不入队第二笔写动作", async () => {
    const write = deferred<string>();
    const run = vi.fn(() => write.promise);
    await renderSheet({ run, resolve: succeed });

    await press(root, "submit");
    await press(root, "submit");

    expect(run).toHaveBeenCalledTimes(1);
    expect(outcomes).toEqual([{ status: "ignored" }]);

    await act(async () => write.resolve("ok"));
    expect(outcomes[1]?.status).toBe("success");
  });
});
