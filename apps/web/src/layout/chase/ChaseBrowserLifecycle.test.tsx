// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { PerpsChaseRunnerContext } from "@sigla/perps/testing";
import { SpotChaseRunnerContext } from "@sigla/spot/testing";

import { render } from "@/platform/i18n/renderWithI18n.fixture";

import { ChaseBrowserLifecycle } from "./ChaseBrowserLifecycle";

let activeCount = 0;
let canSubmit = true;
const stopAll = vi.fn();
const subscribeFailures = vi.fn();
const subscribeTerminated = vi.fn();
const getSession = vi.fn();
const subscribeFills = vi.fn();
const subscribeSpotFills = vi.fn();
const subscribeSpotTerminated = vi.fn();
const { toastError, toastSuccess } = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

const NO_SESSIONS: readonly unknown[] = [];
/**
 * perps 侧走真 `useChaseRunner` / `useChaseSessions`：经 context 注入替身 runner。
 * 会话快照按 `activeCount` 缓存（`useSyncExternalStore` 要求未变时同一引用），`chaseId` 逐条唯一。
 */
let perpSnapshot: { readonly count: number; readonly sessions: readonly unknown[] } | null = null;
const perpRunner = {
  get: getSession,
  stopAll,
  subscribeFailures,
  subscribeFills,
  subscribeTerminated,
  subscribe: () => () => undefined,
  sessionsSnapshot: () => {
    if (perpSnapshot?.count !== activeCount) {
      perpSnapshot = {
        count: activeCount,
        sessions: Array.from({ length: activeCount }, (_, i) => ({
          chaseId: `chase-${i}`,
          createdAt: i,
          status: "active" as const,
        })),
      };
    }
    return perpSnapshot.sessions;
  },
} as unknown as NonNullable<Parameters<typeof PerpsChaseRunnerContext.Provider>[0]["value"]>;
/** spot 侧走真 `useSpotChaseRunner` / `useSpotChaseSessions`：经 context 注入替身 runner（无会话）。 */
const spotRunner = {
  get: vi.fn(),
  stopAll: vi.fn(),
  subscribeFailures: vi.fn(),
  subscribeFills: subscribeSpotFills,
  subscribeTerminated: subscribeSpotTerminated,
  subscribe: () => () => undefined,
  sessionsSnapshot: () => NO_SESSIONS,
} as unknown as NonNullable<Parameters<typeof SpotChaseRunnerContext.Provider>[0]["value"]>;

/** 门态走真 `useTradingGateKind`：经真 `TradingWriteIntentAdapterProvider` 按 `canSubmit` 注入。 */
function lifecycle() {
  return (
    <TradingWriteIntentAdapterProvider
      gateKind={canSubmit ? "Ready" : "NeedsEnableTrading"}
      guard={() => canSubmit}
      requestEnableTrading={() => undefined}
      connect={() => undefined}
    >
      <PerpsChaseRunnerContext.Provider value={perpRunner}>
        <SpotChaseRunnerContext.Provider value={spotRunner}>
          <ChaseBrowserLifecycle />
        </SpotChaseRunnerContext.Provider>
      </PerpsChaseRunnerContext.Provider>
    </TradingWriteIntentAdapterProvider>
  );
}
vi.mock("@sigla/uikit/ui/sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

afterEach(() => {
  activeCount = 0;
  canSubmit = true;
  stopAll.mockClear();
  subscribeFailures.mockClear();
  subscribeTerminated.mockClear();
  getSession.mockReset();
  subscribeFills.mockClear();
  subscribeSpotFills.mockClear();
  subscribeSpotTerminated.mockClear();
  toastError.mockClear();
  toastSuccess.mockClear();
  vi.restoreAllMocks();
});

describe("ChaseBrowserLifecycle", () => {
  it("只在存在活跃会话时挂载 beforeunload，并在消失后卸载", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const view = render(lifecycle());
    expect(add).not.toHaveBeenCalledWith("beforeunload", expect.any(Function));

    activeCount = 1;
    view.rerender(lifecycle());
    expect(add).toHaveBeenCalledWith("beforeunload", expect.any(Function));

    activeCount = 0;
    view.rerender(lifecycle());
    expect(remove).toHaveBeenCalledWith("beforeunload", expect.any(Function));
  });

  it("进入不可交易状态时停止全部会话且不走撤单", () => {
    const view = render(lifecycle());
    canSubmit = false;
    view.rerender(lifecycle());

    expect(stopAll).toHaveBeenCalledOnce();
  });

  it("运行中明确拒单透出一次 HL 可读原因", () => {
    let failure: ((notice: { reason: string }) => void) | undefined;
    subscribeFailures.mockImplementation((listener) => {
      failure = listener;
      return vi.fn();
    });
    getSession.mockReturnValue({ status: "stopped" });
    render(lifecycle());

    failure?.({ reason: "Market is delisted" });

    expect(toastError).toHaveBeenCalledOnce();
    expect(toastError).toHaveBeenCalledWith("Market is delisted");
  });

  it("startup 失败由提交 toast 落地，不再由 lifecycle 重复提示", () => {
    let failure:
      ((notice: { readonly chaseId: string; readonly reason: string }) => void) | undefined;
    subscribeFailures.mockImplementation((listener) => {
      failure = listener;
      return vi.fn();
    });
    getSession.mockReturnValue(undefined);
    render(lifecycle());

    failure?.({ chaseId: "chase-startup", reason: "HTTP 429 Too Many Requests" });

    expect(toastError).not.toHaveBeenCalled();
  });

  it("不订阅 Chase 本地 Fill，避免绕过全局通知开关或重复 toast", () => {
    render(lifecycle());
    expect(subscribeFills).not.toHaveBeenCalled();
    expect(subscribeSpotFills).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("腿被外部终止时播报成功 toast（SIGLA-1316）", () => {
    let terminated: ((notice: { chaseId: string }) => void) | undefined;
    subscribeTerminated.mockImplementation((listener) => {
      terminated = listener;
      return vi.fn();
    });
    render(lifecycle());

    terminated?.({ chaseId: "chase-1" });

    expect(toastSuccess).toHaveBeenCalledOnce();
    expect(toastSuccess).toHaveBeenCalledWith("Chase order terminated.");
  });
});
