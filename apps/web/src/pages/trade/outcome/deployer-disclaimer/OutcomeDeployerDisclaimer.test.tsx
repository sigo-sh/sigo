import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, outcomeActiveStore } from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { act, render as renderI18n, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import {
  HIP4_DISCLAIMER_STORAGE_KEY,
  resetHip4DisclaimerSessionForTest,
} from "./hip4DisclaimerAcknowledgement";
import { OutcomeDeployerDisclaimer } from "./OutcomeDeployerDisclaimer";

const mocks = vi.hoisted(() => ({
  venue: undefined as string | undefined,
  hasMarket: true,
  navigate: vi.fn(),
  metaCalls: vi.fn(),
}));

vi.mock("@/platform/routing/useNavigate", () => ({
  useNavigate: () => mocks.navigate,
}));

const TITLE = "HIP-4 Deployer Disclaimer";

/**
 * 活跃市场走真 hook：fake `/info` 给一个 standalone outcome（venue 透传 wire 字段），活跃 slug 选中它；
 * `hasMarket=false` 时选中一个名单里没有的 slug（市场未解析）。
 */
function render(ui: ReactElement) {
  const outcomeMeta = {
    outcomes: [
      {
        outcome: 7,
        name: "Venue market",
        description: "",
        sideSpecs: [{ name: "Yes" }, { name: "No" }],
        ...(mocks.venue === undefined ? {} : { venue: mocks.venue }),
      },
    ],
    questions: [],
  };
  const slug = mocks.venue === undefined ? "venue-market-yes" : `${mocks.venue}:venue-market-yes`;
  outcomeActiveStore.setState({
    slug: mocks.hasMarket ? slug : "unknown-market-yes",
    intent: "push",
  });
  const runtime = createTestOutcomeRuntime({
    info: {
      outcomeMeta: () => {
        mocks.metaCalls();
        return Promise.resolve(outcomeMeta);
      },
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderI18n(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
        {ui}
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

/** 等 universe 名单到达并渲染（弹窗按解析出的活跃市场判定），再断言「不弹」才不是空过。 */
async function settled(): Promise<void> {
  await waitFor(() => expect(mocks.metaCalls).toHaveBeenCalled());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function disclaimer() {
  return screen.queryByRole("dialog", { name: TITLE });
}

async function acceptAndConfirm(): Promise<void> {
  const user = userEvent.setup();
  const confirm = screen.getByRole("button", { name: "Confirm" });
  expect(confirm).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("checkbox"));
  expect(confirm).toHaveProperty("disabled", false);
  await user.click(confirm);
}

describe("OutcomeDeployerDisclaimer", () => {
  beforeEach(() => {
    localStorage.clear();
    resetHip4DisclaimerSessionForTest();
    mocks.venue = "out";
    mocks.hasMarket = true;
    mocks.navigate.mockReset();
    mocks.metaCalls.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("有 venue 且未确认时弹出；勾选前 Confirm 不可用，确认后关闭并全局记住", async () => {
    const first = render(<OutcomeDeployerDisclaimer />);
    expect(await screen.findByRole("dialog", { name: TITLE })).not.toBeNull();

    await acceptAndConfirm();
    expect(disclaimer()).toBeNull();
    expect(localStorage.getItem(HIP4_DISCLAIMER_STORAGE_KEY)).toBe("true");
    first.unmount();

    // 记忆全局一次：换到另一个 venue 的市场也不再弹。
    resetHip4DisclaimerSessionForTest();
    mocks.venue = "skew";
    render(<OutcomeDeployerDisclaimer />);
    await settled();
    expect(disclaimer()).toBeNull();
  });

  it("无 venue 的市场（协议自发 Recurring）不弹", async () => {
    mocks.venue = undefined;
    render(<OutcomeDeployerDisclaimer />);
    await settled();
    expect(disclaimer()).toBeNull();
  });

  it("市场未解析时不弹", async () => {
    mocks.hasMarket = false;
    render(<OutcomeDeployerDisclaimer />);
    await settled();
    expect(disclaimer()).toBeNull();
  });

  it("Esc 不关闭；可返回 Outcomes 列表", async () => {
    const user = userEvent.setup();
    render(<OutcomeDeployerDisclaimer />);
    await screen.findByRole("dialog", { name: TITLE });

    await user.keyboard("{Escape}");
    expect(disclaimer()).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Back to Outcomes" }));
    expect(mocks.navigate).toHaveBeenCalledWith("/markets?tab=outcome");
    expect(localStorage.getItem(HIP4_DISCLAIMER_STORAGE_KEY)).toBeNull();
  });

  it("Storage 访问抛错时仍弹出，读失败按未确认，确认后本会话不再弹", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    const first = render(<OutcomeDeployerDisclaimer />);
    expect(await screen.findByRole("dialog", { name: TITLE })).not.toBeNull();

    await acceptAndConfirm();
    expect(disclaimer()).toBeNull();
    first.unmount();

    render(<OutcomeDeployerDisclaimer />);
    await settled();
    expect(disclaimer()).toBeNull();
  });
});
