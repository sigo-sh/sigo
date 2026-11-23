// @vitest-environment jsdom
// 跑真 `useStakingLink`（守卫 / 二次确认绑定 / 两步 payload），只桩 HL 两端：`userFees` 读与
// `/exchange` 写（`createExchangeClient`）与 toast；master 钱包由 `TestAccountProvider` 摆会话。
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { UserRejectedRequestError } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { StakingRuntimeProvider, type StakingRuntimeDeps } from "@sigla/staking";

import { bindPlatformRuntime, platformRuntime } from "@/boot/platformRuntime";
import { cleanup, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { LinkStakingDialog } from "./LinkStakingDialog";

const ME = "0x8d18fc5aa60a36dc09ed46c2456e9236c670b261" as Address;
const PEER = "0x91697f31f6d6eFefF708eE44ff90673F9Ad93788";

const linkStakingUser = vi.hoisted(() => vi.fn(async () => ({ status: "ok" })));
vi.mock("@sigla/shared-kernel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/shared-kernel")>()),
  createExchangeClient: () => ({ linkStakingUser }),
}));

const toast = vi.hoisted(() => ({ messages: [] as { tone: string; message: string | null }[] }));
vi.mock("@sigla/uikit/ui/submit-toast", () => ({
  submitToast: async <T,>(options: {
    readonly run: () => Promise<T>;
    readonly resolve: (result: T) => { tone: string; message: string };
    readonly resolveError?: (err: unknown) => string | null;
  }) => {
    try {
      const result = await options.run();
      toast.messages.push(options.resolve(result));
      return result;
    } catch (err) {
      // `null` = 调用方要求静默（拒签不弹错误 toast，SIGLA-1371）——不拿 `?? ""` 吞掉。
      toast.messages.push({ tone: "error", message: options.resolveError?.(err) ?? null });
      return undefined;
    }
  },
}));

afterEach(() => {
  cleanup();
  linkStakingUser.mockClear();
  toast.messages = [];
});

function renderDialog(stakingLink: unknown = null) {
  const userFees = vi.fn(async () => ({ stakingLink }));
  const deps = { infoClient: { userFees } } as unknown as StakingRuntimeDeps;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <RuntimeRegistryProvider create={() => [bindPlatformRuntime()]}>
      {/* master 钱包走真 `useAccountContext`：会话摆本地托管的 ME（签名 provider 不会被用到）。 */}
      <TestAccountProvider
        account={ME}
        platform={platformRuntime}
        overrides={{ nextMasterNonce: () => 1 }}
      >
        <QueryClientProvider client={queryClient}>
          <StakingRuntimeProvider deps={deps}>{children}</StakingRuntimeProvider>
        </QueryClientProvider>
      </TestAccountProvider>
    </RuntimeRegistryProvider>
  );
  render(wrapper({ children: <LinkStakingDialog open onOpenChange={vi.fn()} /> }));
  return { userFees };
}

const submitButton = () => screen.getByTestId("link-staking-submit");
const isDisabled = (element: HTMLElement) => (element as HTMLButtonElement).disabled;

async function waitForForm() {
  await waitFor(() =>
    expect(screen.getByTestId("link-staking-status").dataset["status"]).toBe("unlinked"),
  );
}

describe("LinkStakingDialog", () => {
  it("未链接：左框只读显示当前地址的 checksum 缩写，警示逐字照搬官方", async () => {
    renderDialog();
    await waitForForm();
    expect(screen.getByRole("dialog", { name: "Link Trading and Staking Accounts" })).toBeTruthy();
    // 官方缩写口径（前 4 后 4 + 省略号）+ EIP-55 checksum 大小写，而非全址小写（SIGLA-1375）。
    expect((screen.getByTestId("link-staking-self") as HTMLInputElement).value).toBe("0x8d18…b261");
    expect((screen.getByTestId("link-staking-self") as HTMLInputElement).readOnly).toBe(true);
    expect(screen.getByLabelText("Trading Account")).toBe(screen.getByTestId("link-staking-self"));
    expect(screen.getByLabelText("Staking Account")).toBe(screen.getByTestId("link-staking-peer"));
    expect(screen.getByTestId("link-staking-warning").textContent).toBe(
      "This link is permanent. The staking account will have control over assets in the trading account. Do not link to a staking account you do not trust or control.",
    );
  });

  it("未完成二次确认时签名按钮不可用；勾选后可用", async () => {
    const user = userEvent.setup();
    renderDialog();
    await waitForForm();
    await user.type(screen.getByTestId("link-staking-peer"), PEER);
    expect(isDisabled(submitButton())).toBe(true);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    expect(isDisabled(submitButton())).toBe(false);
  });

  it("确认绑定到对端地址：确认后改地址即失效，须重新确认", async () => {
    const user = userEvent.setup();
    renderDialog();
    await waitForForm();
    const peer = screen.getByTestId("link-staking-peer");
    await user.type(peer, PEER);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    await user.clear(peer);
    await user.type(peer, PEER.toLowerCase().replace(/8$/, "9"));
    expect(screen.getByTestId("link-staking-acknowledge").getAttribute("data-state")).toBe(
      "unchecked",
    );
    expect(isDisabled(submitButton())).toBe(true);
  });

  it.each([
    ["非法地址", "0x1234", "Enter a valid address"],
    [
      "自身地址（大小写无关）",
      "0x8d18FC5Aa60a36Dc09ED46c2456e9236c670b261",
      "You cannot link an account to itself",
    ],
  ])("%s被挡：出原因，勾选后签名按钮仍不可用", async (_label, input, reason) => {
    const user = userEvent.setup();
    renderDialog();
    await waitForForm();
    await user.type(screen.getByTestId("link-staking-peer"), input);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    expect(screen.getByText(reason)).toBeTruthy();
    expect(isDisabled(submitButton())).toBe(true);
    expect(linkStakingUser).not.toHaveBeenCalled();
  });

  it("step 1：trading 方签 {user: staking, isFinalize: false}，toast 官方 requested 文案并回读状态", async () => {
    const user = userEvent.setup();
    const { userFees } = renderDialog();
    await waitForForm();
    await user.type(screen.getByTestId("link-staking-peer"), PEER);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    await user.click(submitButton());

    await waitFor(() => expect(toast.messages).toHaveLength(1));
    expect(linkStakingUser).toHaveBeenCalledExactlyOnceWith({
      user: PEER.toLowerCase(),
      isFinalize: false,
    });
    expect(toast.messages[0]).toEqual({
      tone: "success",
      message:
        "Staking link requested. Connect to your staking account address and enter your trading account address to complete the linking.",
    });
    // HL 受理即落状态，不靠立即回读（会被传输层 1s 去重吞成旧值，SIGLA-1017 实测）。
    await waitFor(() =>
      expect(screen.getByTestId("link-staking-status").dataset["status"]).toBe("requested"),
    );
    expect(userFees).toHaveBeenCalledTimes(1);
  });

  it("step 2：对调为 Staking Account 后签 {user: trading, isFinalize: true}", async () => {
    const user = userEvent.setup();
    renderDialog({ type: "requested" });
    await waitFor(() =>
      expect(screen.getByTestId("link-staking-status").dataset["status"]).toBe("requested"),
    );
    await user.click(screen.getByRole("button", { name: "Switch roles" }));
    expect(screen.getByLabelText("Staking Account")).toBe(screen.getByTestId("link-staking-self"));
    await user.type(screen.getByTestId("link-staking-peer"), PEER);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    await user.click(submitButton());

    await waitFor(() => expect(toast.messages).toHaveLength(1));
    expect(linkStakingUser).toHaveBeenCalledExactlyOnceWith({
      user: PEER.toLowerCase(),
      isFinalize: true,
    });
    expect(toast.messages[0]).toEqual({ tone: "success", message: "Staking account linked" });
    await waitFor(() =>
      expect(screen.getByTestId("link-staking-status").dataset["status"]).toBe("linked"),
    );
    // 已链接态同走 checksum 格式化（SIGLA-1375）：PEER 本就是合法 checksum 大小写，原样出现。
    expect(screen.getByTestId("link-staking-linked").textContent).toContain(PEER);
  });

  it("切换角色使已给出的确认失效", async () => {
    const user = userEvent.setup();
    renderDialog();
    await waitForForm();
    await user.type(screen.getByTestId("link-staking-peer"), PEER);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    await user.click(screen.getByRole("button", { name: "Switch roles" }));
    expect(isDisabled(submitButton())).toBe(true);
  });

  it("HL 拒单原样透出可读原因", async () => {
    const user = userEvent.setup();
    linkStakingUser.mockRejectedValueOnce(
      Object.assign(new Error("Must deposit before performing actions. User: 0x8d18fc5a"), {
        name: "ApiRequestError",
        response: { status: "err", response: "Must deposit before performing actions." },
      }),
    );
    renderDialog();
    await waitForForm();
    await user.type(screen.getByTestId("link-staking-peer"), PEER);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    await user.click(submitButton());

    await waitFor(() => expect(toast.messages).toHaveLength(1));
    expect(toast.messages[0]?.tone).toBe("error");
    expect(toast.messages[0]?.message).toContain("Must deposit before performing actions.");
  });

  it("超时 / 断线 = 结果未确认：toast 换文案，签名按钮保持禁用不可一键重发", async () => {
    const user = userEvent.setup();
    linkStakingUser.mockRejectedValueOnce(new TypeError("fetch failed"));
    renderDialog();
    await waitForForm();
    await user.type(screen.getByTestId("link-staking-peer"), PEER);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    await user.click(submitButton());

    await waitFor(() => expect(toast.messages).toHaveLength(1));
    expect(toast.messages[0]?.message).toMatch(/^Result not confirmed\./);
    expect(screen.getByTestId("unconfirmed-write-notice")).toBeTruthy();
    expect(isDisabled(submitButton())).toBe(true);
    expect(linkStakingUser).toHaveBeenCalledTimes(1);
  });

  it("HL 429：toast 显示本地化限流文案，不透出协议原文（SIGLA-1371）", async () => {
    const user = userEvent.setup();
    // `isRateLimitRefusal`（@sigla/shared-kernel）认 `.response` 是原生 `Response` 且 429——
    // 不是任意带 429 字样的 Error，否则会被 dispatchUserSignedWrite 分类成 ambiguous。
    linkStakingUser.mockRejectedValueOnce(
      Object.assign(new Error("429 Too Many Requests - null"), {
        response: new Response(null, { status: 429 }),
      }),
    );
    renderDialog();
    await waitForForm();
    await user.type(screen.getByTestId("link-staking-peer"), PEER);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    await user.click(submitButton());

    await waitFor(() => expect(toast.messages).toHaveLength(1));
    expect(toast.messages[0]).toEqual({ tone: "error", message: "Rate limited" });
  });

  it("钱包拒签：不弹错误 toast（静默对齐官方），签名按钮恢复可点（SIGLA-1371）", async () => {
    const user = userEvent.setup();
    linkStakingUser.mockRejectedValueOnce(
      new UserRejectedRequestError(new Error("Failed to sign the typed data using the wallet")),
    );
    renderDialog();
    await waitForForm();
    await user.type(screen.getByTestId("link-staking-peer"), PEER);
    await user.click(screen.getByTestId("link-staking-acknowledge"));
    await user.click(submitButton());

    await waitFor(() => expect(toast.messages).toHaveLength(1));
    expect(toast.messages[0]).toEqual({ tone: "error", message: null });
    expect(isDisabled(submitButton())).toBe(false);
  });

  it("已链接：只读两侧地址，不出表单与签名按钮", async () => {
    renderDialog({ type: "tradingUser", stakingUser: PEER });
    await waitFor(() =>
      expect(screen.getByTestId("link-staking-status").dataset["status"]).toBe("linked"),
    );
    const linked = screen.getByTestId("link-staking-linked");
    // checksum 大小写，不是全址小写（SIGLA-1375）：ME 全小写输入，checksum 后中间字母变大写。
    expect(linked.textContent).toContain("0x8d18FC5Aa60a36Dc09ED46c2456e9236c670b261");
    expect(linked.textContent).toContain(PEER);
    expect(screen.queryByTestId("link-staking-peer")).toBeNull();
    expect(screen.queryByTestId("link-staking-submit")).toBeNull();
  });
});
