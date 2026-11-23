// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render as rtlRender, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { referralRuntimeSlot } from "@sigla/referrals";
import { createTestReferralRuntime, type RawReferralResponse } from "@sigla/referrals/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import { ReferralCard } from "./ReferralCard";

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({ children, to }: { readonly children: ReactNode; readonly to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const masked = vi.hoisted(() => ({ value: false }));
vi.mock("@/account", () => ({ useMaskBalances: () => masked.value }));

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

/** 真 `useReferral` 跑在 fake referral runtime 上；`referral` 不给 = 读永远在路上。 */
function render(ui: ReactNode, referral?: RawReferralResponse) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(referralRuntimeSlot, createTestReferralRuntime({ referral }))]}
      >
        <I18nProvider i18n={i18n}>{ui}</I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

const ADDRESS = "0x0000000000000000000000000000000000000001" as Address;

/** `/info referral` raw 应答：`ready` 阶段 nReferrals 个被推荐人；`referrerKeep` 缺省 = wire 不带 benefits。 */
function rawReferral(nReferrals: number, referrerKeep: string | undefined): RawReferralResponse {
  return {
    referredBy: null,
    cumVlm: "0",
    unclaimedRewards: "0",
    claimedRewards: "48.2",
    referrerState: {
      stage: "ready",
      data: {
        code: "SIGLA",
        nReferrals,
        referralStates: [],
        ...(referrerKeep === undefined ? {} : { benefits: { referrerKeep } }),
      },
    },
    rewardHistory: [],
  };
}

afterEach(() => {
  cleanup();
  masked.value = false;
});

describe("ReferralCard", () => {
  it("累计返佣、被推荐人数与分成比例读自 referrals 读模型，链接指向 /referrals", async () => {
    render(<ReferralCard address={ADDRESS} />, rawReferral(3, "0.1"));
    expect((await screen.findByText("$48.20")).textContent).toBe("$48.20");
    expect(screen.getByTestId("portfolio-referral-rewards").textContent).toBe("$48.20");
    expect(screen.getByText(/3 friends traded/).textContent).toContain("10% of their fees");
    expect(screen.getByRole("link", { name: "Invite friends" }).getAttribute("href")).toBe(
      "/$locale/referrals",
    );
  });

  it("单数、wire 未带 benefits 回落官方默认 10% 分成", async () => {
    render(<ReferralCard address={ADDRESS} />, rawReferral(1, undefined));
    expect((await screen.findByText(/1 friend traded/)).textContent).toContain("10% of their fees");
  });

  it("未连接 / 读不到时显示 --，不伪造数", () => {
    render(<ReferralCard address={undefined} />);
    expect(screen.getByTestId("portfolio-referral-rewards").textContent).toBe("--");
  });

  it("取数中出骨架，遮罩态隐藏金额", async () => {
    const { unmount } = render(<ReferralCard address={ADDRESS} />);
    expect(screen.getByTestId("portfolio-referral-card").getAttribute("aria-busy")).toBe("true");
    unmount();

    masked.value = true;
    render(<ReferralCard address={ADDRESS} />, rawReferral(3, "0.1"));
    await screen.findByText(/3 friends traded/);
    expect(screen.getByTestId("portfolio-referral-rewards").textContent).not.toContain("48");
  });
});
