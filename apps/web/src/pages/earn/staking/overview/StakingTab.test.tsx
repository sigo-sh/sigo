import userEvent from "@testing-library/user-event";
import { UserRejectedRequestError } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UserSignedWriteError } from "@sigla/shared-kernel";
import type { StakingAction } from "@sigla/staking";

import { cleanup, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import {
  laggingValidator,
  mocks,
  renderPage,
  setUpStakingTab,
  SPOT_HYPE_STATE,
  validator,
  VALIDATOR_A,
} from "./StakingTab.fixture";

const downloadCsvMock = vi.hoisted(() => vi.fn());
const toastSuccessMock = vi.hoisted(() => vi.fn());
vi.mock(import("@sigla/uikit/lib/csv"), async (importOriginal) => ({
  ...(await importOriginal()),
  downloadCsv: downloadCsvMock,
}));
vi.mock("@sigla/uikit/ui/sonner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/uikit/ui/sonner")>()),
  toast: { success: toastSuccessMock },
}));

// `submitToast`（@sigla/uikit/ui/submit-toast）直接走原生 "sonner"（见其源文件注释），不经
// 上面那层 `@sigla/uikit/ui/sonner` 壳。写失败 toast 断言（SIGLA-1371）要钉这一层。
const sonnerToastErrorMock = vi.hoisted(() => vi.fn());
const sonnerToastDismissMock = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(() => "toast-id"),
    success: vi.fn(),
    warning: vi.fn(),
    error: sonnerToastErrorMock,
    dismiss: sonnerToastDismissMock,
  },
}));

/** HL 429 拒收（SDK 的 HTTP 错误带原生 Response）：写口确定未落地。 */
function hlRateLimited(): Error {
  return Object.assign(new Error("429 Too Many Requests - null"), {
    response: new Response(null, { status: 429 }),
  });
}

/** HL 业务拒绝（SDK 的 API 错误带 `{ status: "err" }` 响应体）：写口确定未落地。 */
function hlRejected(reason: string): Error {
  return Object.assign(new Error(reason), { response: { status: "err", response: reason } });
}

beforeEach(setUpStakingTab);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("StakingTab 概览", () => {
  it("Total Staked 是全网 Σ stake 的 floor，Your Stake 是 delegated 的 floor", async () => {
    await renderPage();

    // 1234.9 + 10 = 1244.9 → floor 1,244
    expect(screen.getByText("1,244")).toBeTruthy();
    // delegated 12.9 → floor 12（同一个 12.9 在验证人表里是 round 13，见下）
    expect(screen.getByText("12")).toBeTruthy();
  });

  it("Staking Balance 四行按 8 位小数显示，pending 带笔数", async () => {
    await renderPage();

    // spot 侧 HYPE 经 fake spot runtime 异步到达。
    expect(await screen.findByText("2.66739600 HYPE")).toBeTruthy();
    expect(screen.getByText("3.50000000 HYPE")).toBeTruthy();
    expect(screen.getByText(/1\.25000000 HYPE \(2\)/)).toBeTruthy();
  });
});

describe("StakingTab 验证人表", () => {
  it("Your Stake 列用 round —— 与头部卡的 floor 刻意不同", async () => {
    await renderPage();

    const alpha = screen.getByText("Alpha").closest("tr")!;
    expect(within(alpha).getByText("13")).toBeTruthy();
  });

  it("样本不齐位的行 Uptime / Est. APR 显 N/A，不是 0", async () => {
    await renderPage();

    const bravo = screen.getByText("Bravo").closest("tr")!;
    expect(within(bravo).getAllByText("N/A").length).toBe(2);

    const alpha = screen.getByText("Alpha").closest("tr")!;
    expect(within(alpha).getByText("3.71%")).toBeTruthy();
  });

  it("默认按状态升序（档内 stake 升序），Offline 沉底且文案是 Offline 不是协议里的 jailed", async () => {
    const offline = validator({
      address: "0xcccccccccccccccccccccccccccccccccccccccc",
      name: "Charlie",
      description: "Charlie validator",
      stakeHype: "5",
      isJailed: true,
    });
    // 故意把 Offline 放在数组最前 —— 若默认序还是「stake desc」或 wire 序，断言会红。
    mocks.validators.mockReturnValue({ data: [offline, validator(), laggingValidator()] });
    await renderPage();

    const names = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector("td")!.textContent);
    expect(names).toEqual(["Bravo", "Alpha", "Charlie"]);

    const charlie = screen.getByText("Charlie").closest("tr")!;
    expect(within(charlie).getByText("Offline")).toBeTruthy();
    expect(within(charlie).queryByText("Jailed")).toBeNull();
  });

  it("列头首次点击是升序 —— 官方 staking 表的手感，与 vaults 表的 desc-first 不同", async () => {
    const user = userEvent.setup();
    await renderPage();

    // 页头动作按钮也叫 Stake —— 必须限定在列头里取，否则点开的是下单弹窗。
    const stakeHeader = screen
      .getAllByRole("columnheader")
      .find((cell) => cell.textContent?.trim() === "Stake")!;
    await user.click(within(stakeHeader).getByRole("button"));

    expect(stakeHeader.getAttribute("aria-sort")).toBe("ascending");
    // 10 < 1234.9 —— 升序把小的顶到第一行。
    expect(screen.getAllByRole("row")[1]!.querySelector("td")!.textContent).toBe("Bravo");
  });

  it("Est. APR 列头带说明浮层触发器，其余列头没有（SIGLA-1325）", async () => {
    await renderPage();

    const headers = screen.getAllByRole("columnheader");
    const aprHeader = headers.find((cell) => cell.textContent?.trim() === "Est. APR")!;
    expect(aprHeader.querySelector(".decoration-dotted")).toBeTruthy();

    const otherHeaders = headers.filter((cell) => cell !== aprHeader);
    for (const header of otherHeaders) {
      expect(header.querySelector(".decoration-dotted")).toBeNull();
    }
  });

  it("默认窗口是 7D；切到 24h 后两列换档", async () => {
    const user = userEvent.setup();
    await renderPage();

    const select = screen.getByRole("combobox", { name: "Statistics window" });
    expect((select as HTMLSelectElement).value).toBe("week");

    await user.selectOptions(select, "day");

    // day 档两个 validator 的 nSamples 相等 → 都齐位，都出 5.00%
    expect(screen.getAllByText("5.00%").length).toBe(2);
  });
});

describe("StakingTab 面板 tab", () => {
  it("切到 Reward History 显示 Staking 来源行", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole("tab", { name: "Staking Reward History" }));

    const row = screen.getByText("0.50000000").closest("tr")!;
    expect(within(row).getByText("Staking")).toBeTruthy();
  });

  it("切到 Action History 空态给文案，不白屏", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole("tab", { name: "Staking Action History" }));

    expect(screen.getByText("No staking actions yet")).toBeTruthy();
  });
});

describe("StakingTab 导出 CSV 成功 toast（SIGLA-1332）", () => {
  it("Reward History 导出成功弹 Exported to CSV", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole("tab", { name: "Staking Reward History" }));
    await user.click(screen.getByRole("button", { name: "Export CSV" }));

    expect(downloadCsvMock).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      "rewardHistory.csv",
    );
    expect(toastSuccessMock).toHaveBeenCalledExactlyOnceWith("Exported to CSV");
  });

  it("Action History 导出的 validator 列为纯地址（非「名字: 地址」），且弹 Exported to CSV", async () => {
    const user = userEvent.setup();
    mocks.overview.mockReturnValue({
      data: {
        summary: {
          delegatedHype: "12.9",
          undelegatedHype: "3.5",
          pendingWithdrawalHype: "1.25",
          nPendingWithdrawals: 2,
        },
        delegations: [{ validator: VALIDATOR_A, amountHype: "12.9", lockedUntilMs: 0 }],
        rewards: [],
        actions: [
          {
            id: "0x1",
            hash: "0x1",
            timeMs: 1_700_000_000_000,
            kind: "delegate",
            amountHype: "3",
            validator: VALIDATOR_A,
            withdrawalPhase: null,
            completionMs: null,
            isSettled: true,
          },
        ],
      },
    });
    await renderPage();

    await user.click(screen.getByRole("tab", { name: "Staking Action History" }));
    await user.click(screen.getByRole("button", { name: "Export CSV" }));

    expect(downloadCsvMock).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`,delegate,${VALIDATOR_A},3`),
      "actionHistory.csv",
    );
    expect(downloadCsvMock.mock.calls[0]![0] as string).not.toContain("Alpha:");
    expect(toastSuccessMock).toHaveBeenCalledExactlyOnceWith("Exported to CSV");
  });
});

describe("StakingTab 登出态", () => {
  it("无 master 钱包时不显示 Your Stake 列，公共验证人表照显", async () => {
    mocks.masterAddress.mockReturnValue(undefined);
    mocks.overview.mockReturnValue({ data: undefined });
    await renderPage();

    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Your Stake" })).toBeNull();
  });
});

describe("StakingTab 写路径入口", () => {
  it("有委托时才渲染 Unstake 按钮 —— 零委托时它不存在而非 disabled", async () => {
    await renderPage();
    expect(screen.getByTestId("staking-open-unstake")).toBeTruthy();

    cleanup();
    mocks.overview.mockReturnValue({
      data: {
        summary: {
          delegatedHype: "0",
          undelegatedHype: "0",
          pendingWithdrawalHype: "0",
          nPendingWithdrawals: 0,
        },
        delegations: [],
        rewards: [],
        actions: [],
      },
    });
    await renderPage();
    expect(screen.queryByTestId("staking-open-unstake")).toBeNull();
  });

  it("master 钱包在场即可写 —— 按钮不受 Enable Trading 门约束（ADR 0107-staking-standalone-surface-and-master-signed-writes D2 反向断言）", async () => {
    await renderPage();

    expect(screen.getByTestId("staking-open-transfer").hasAttribute("disabled")).toBe(false);
    expect(screen.getByTestId("staking-open-stake").hasAttribute("disabled")).toBe(false);
  });

  it("登出态按钮 disable", async () => {
    mocks.masterAddress.mockReturnValue(undefined);
    mocks.overview.mockReturnValue({ data: undefined });
    await renderPage();

    expect(screen.getByTestId("staking-open-stake").hasAttribute("disabled")).toBe(true);
  });

  it("Transfer 弹窗默认方向 spot → staking，MAX 取 spot 可动用额", async () => {
    const user = userEvent.setup();
    await renderPage();
    await screen.findByText("2.66739600 HYPE");

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.click(screen.getByRole("button", { name: "MAX" }));

    // MAX 固定补零到 8 位小数（HYPE weiDecimals），对齐官方口径（SIGLA-1372）。
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("2.66739600");
  });

  it("方向翻转后 MAX 改取 staking 账户的 undelegated", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.click(screen.getByTestId("staking-transfer-direction"));
    await user.click(screen.getByRole("button", { name: "MAX" }));

    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("3.50000000");
  });

  it("提交金额由内核换成 wei 交给 HL cDeposit；壳里不做 wei 换算", async () => {
    const mutateAsync = vi.fn(async () => undefined);
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.type(screen.getByPlaceholderText("Amount"), "1.5");
    await user.click(screen.getByTestId("staking-transfer-submit"));

    expect(mocks.exchange.cDeposit).toHaveBeenCalledWith({ wei: 150_000_000 });
  });

  it("超出可用额不提交，给出可读错误", async () => {
    const mutateAsync = vi.fn(async () => undefined);
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.type(screen.getByPlaceholderText("Amount"), "999");
    await user.click(screen.getByTestId("staking-transfer-submit"));

    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByText("Amount cannot exceed the available balance")).toBeTruthy();
  });
});

describe("StakeDialog 锁定期", () => {
  it("1 天锁定未到期时 Unstake 提交被 disable 并给出可解锁时间", async () => {
    mocks.overview.mockReturnValue({
      data: {
        summary: {
          delegatedHype: "12.9",
          undelegatedHype: "3.5",
          pendingWithdrawalHype: "0",
          nPendingWithdrawals: 0,
        },
        delegations: [
          { validator: VALIDATOR_A, amountHype: "12.9", lockedUntilMs: Date.now() + 3_600_000 },
        ],
        rewards: [],
        actions: [],
      },
    });
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-unstake"));
    await user.click(screen.getByTestId("staking-validator-select"));
    await user.click(await screen.findByRole("option", { name: /Alpha/ }));

    expect(screen.getByTestId("staking-lockup-notice")).toBeTruthy();
    expect(screen.getByTestId("staking-delegate-submit").hasAttribute("disabled")).toBe(true);
  });
});

describe("StakeDialog Unstake 字段与官方对齐（SIGLA-1373）", () => {
  it("未选 validator 不展示 Validator Address / Available to Unstake 行；选中后两行都出现", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-unstake"));
    expect(screen.queryByText("Validator Address")).toBeNull();
    expect(screen.queryByText("Available to Unstake")).toBeNull();

    await user.click(screen.getByTestId("staking-validator-select"));
    await user.click(await screen.findByRole("option", { name: /Alpha/ }));

    expect(screen.getByText("Validator Address")).toBeTruthy();
    expect(screen.getByText(VALIDATOR_A)).toBeTruthy();
    expect(screen.getByText("Available to Unstake")).toBeTruthy();
  });

  it("打开弹窗会刷新一次 staking overview —— 下拉金额不停在开弹窗那一刻的快照", async () => {
    const user = userEvent.setup();
    await renderPage();
    // 首读一次（四个读口共用一次取数）。
    expect(mocks.overview).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("staking-open-unstake"));

    // 开弹窗即失效概览 ⇒ 重取一次。
    await vi.waitFor(() => expect(mocks.overview).toHaveBeenCalledTimes(2));
  });
});

describe("StakingTab Action History 分页/排序去重回归（SIGLA-1329）", () => {
  const ZERO_HASH = `0x${"0".repeat(64)}`;

  /**
   * 27 条样本仿真官方实测口径（p1 25 / p2 2）：19 条真 hash + 8 条全零 hash 的 finalized
   * withdrawal（按 `${time}-kind-amount` 分两组各 4 条,复现同 base 需要追加序号去重的场景）。
   */
  function buildActionFixtures(): StakingAction[] {
    const clean: StakingAction[] = Array.from({ length: 19 }, (_, i) => ({
      id: `0xclean${i}`,
      hash: `0xclean${i}`,
      timeMs: 1_700_000_000_000 + i * 1000,
      kind: "deposit",
      amountHype: "1",
      validator: null,
      withdrawalPhase: null,
      completionMs: null,
      isSettled: false,
    }));
    const zeroHash: StakingAction[] = Array.from({ length: 8 }, (_, i) => {
      const groupTimeMs = 1_700_100_000_000 + Math.floor(i / 4) * 1000;
      const amountHype = i < 4 ? "5" : "7";
      return {
        id: `${groupTimeMs}-withdrawal-${amountHype}#${(i % 4) + 1}`,
        hash: ZERO_HASH,
        timeMs: groupTimeMs,
        kind: "withdrawal",
        amountHype,
        validator: null,
        withdrawalPhase: "finalized",
        completionMs: null,
        isSettled: false,
      };
    });
    return [...clean, ...zeroHash];
  }

  function mockOverviewWithActions(actions: StakingAction[]) {
    mocks.overview.mockReturnValue({
      data: {
        summary: {
          delegatedHype: "12.9",
          undelegatedHype: "3.5",
          pendingWithdrawalHype: "1.25",
          nPendingWithdrawals: 2,
        },
        delegations: [{ validator: VALIDATOR_A, amountHype: "12.9", lockedUntilMs: 0 }],
        rewards: [],
        actions,
      },
    });
  }

  function dataRowCount() {
    // 减去表头那一行。
    return screen.getAllByRole("row").length - 1;
  }

  it("Action History 金额去尾零,不影响余额的 8 位小数", async () => {
    const user = userEvent.setup();
    mockOverviewWithActions(
      buildActionFixtures()
        .slice(0, 4)
        .map((row, index) => ({
          ...row,
          amountHype: ["0.1", "0.02", "1.566736", "10000.0"][index]!,
        })),
    );
    await renderPage();
    expect(await screen.findByText("2.66739600 HYPE")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Staking Action History" }));

    const amounts = screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[3]!.textContent);
    expect(amounts).toEqual(["10,000", "1.566736", "0.02", "0.1"]);
  });

  it("翻页渲染行数与官方一致（p1 25 / p2 2），不出幽灵行", async () => {
    const user = userEvent.setup();
    mockOverviewWithActions(buildActionFixtures());
    await renderPage();
    await user.click(screen.getByRole("tab", { name: "Staking Action History" }));

    expect(dataRowCount()).toBe(25);

    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(dataRowCount()).toBe(2);

    await user.click(screen.getByRole("button", { name: "Previous page" }));
    expect(dataRowCount()).toBe(25);
  });

  it("连点列头排序，行数恒为页长，不随点击次数增长", async () => {
    const user = userEvent.setup();
    mockOverviewWithActions(buildActionFixtures());
    await renderPage();
    await user.click(screen.getByRole("tab", { name: "Staking Action History" }));

    const timeHeader = screen
      .getAllByRole("columnheader")
      .find((cell) => cell.textContent?.trim() === "Time")!;

    for (let i = 0; i < 4; i++) {
      await user.click(within(timeHeader).getByRole("button"));
      expect(dataRowCount()).toBe(25);
    }
  });
});

describe("StakingTab 写路径失败与复位（code-review 回归闸）", () => {
  it("拒签 / 提交失败时弹窗**保持打开**，用户填的金额不被抹掉", async () => {
    const mutateAsync = vi.fn(async () => {
      throw new Error("User rejected the request");
    });
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.type(screen.getByPlaceholderText("Amount"), "1.5");
    await user.click(screen.getByTestId("staking-transfer-submit"));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("staking-transfer-dialog")).toBeTruthy();
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("1.5");
  });

  it("结果未确认（超时 / 断线）：弹窗留住但提交禁用不可一键重发，关闭重开才复位", async () => {
    const mutateAsync = vi.fn(async () => {
      throw new UserSignedWriteError("ambiguous", "fetch failed");
    });
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.type(screen.getByPlaceholderText("Amount"), "1.5");
    await user.click(screen.getByTestId("staking-transfer-submit"));

    expect(await screen.findByTestId("unconfirmed-write-notice")).toBeTruthy();
    expect((screen.getByTestId("staking-transfer-submit") as HTMLButtonElement).disabled).toBe(
      true,
    );
    await user.click(screen.getByTestId("staking-transfer-submit"));
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    await user.click(screen.getByTestId("staking-open-transfer"));
    expect(screen.queryByTestId("unconfirmed-write-notice")).toBeNull();
    // 重开后金额随 reset() 清空：空值本身即是 issue，提交钮仍暗态（SIGLA-1372，非 unconfirmed 残留）。
    expect((screen.getByTestId("staking-transfer-submit") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("关掉 Transfer 弹窗会连方向一起复位 —— 下次打开不会停在提取那一侧", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.click(screen.getByTestId("staking-transfer-direction"));
    expect(screen.getByText("Staking Balance to Spot Balance")).toBeTruthy();

    await user.keyboard("{Escape}");
    await user.click(screen.getByTestId("staking-open-transfer"));

    expect(screen.getByText("Spot Balance to Staking Balance")).toBeTruthy();
  });

  it("🔴 提交成功后再打开，方向与金额回到默认 —— 不会沿用上次的 staking→spot（SIGLA-1370）", async () => {
    const mutateAsync = vi.fn(async () => undefined);
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.click(screen.getByTestId("staking-transfer-direction"));
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("staking-transfer-submit"));
    expect(mocks.exchange.cWithdraw).toHaveBeenCalledWith({ wei: 100_000_000 });
    expect(screen.queryByTestId("staking-transfer-dialog")).toBeNull();

    await user.click(screen.getByTestId("staking-open-transfer"));

    expect(screen.getByText("Spot Balance to Staking Balance")).toBeTruthy();
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("");
  });

  it("写成功但回读失败时仍是成功 toast，不把已成交的写渲染成红字", async () => {
    const mutateAsync = vi.fn(async () => undefined);
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    // 首拉成功；之后的写后回读（spot 余额 HTTP）一律 429。
    mocks.spotClearinghouseState.mockReset();
    mocks.spotClearinghouseState
      .mockResolvedValueOnce(SPOT_HYPE_STATE)
      .mockRejectedValue(new Error("429 Too Many Requests"));
    const user = userEvent.setup();
    await renderPage();
    await screen.findByText("2.66739600 HYPE");

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("staking-transfer-submit"));

    // 回读抛错被吞，写照常算成功：弹窗关闭即其可观测信号。
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("staking-transfer-dialog")).toBeNull();
    // 写后回读确实打到了（并失败）：首拉 + 回读两次。
    await vi.waitFor(() => expect(mocks.spotClearinghouseState).toHaveBeenCalledTimes(2));
  });
});

describe("StakingTab 写失败 toast 本地化（SIGLA-1371）", () => {
  it("Transfer 遇 HL 429：toast 显示本地化限流文案，不透出协议原文", async () => {
    const mutateAsync = vi.fn(async () => {
      throw hlRateLimited();
    });
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("staking-transfer-submit"));

    expect(sonnerToastErrorMock).toHaveBeenCalledExactlyOnceWith("Rate limited", {
      id: "toast-id",
    });
    expect(sonnerToastDismissMock).not.toHaveBeenCalled();
  });

  it("Transfer 钱包拒签：不弹错误 toast（静默对齐官方），弹窗保留", async () => {
    const mutateAsync = vi.fn(async () => {
      throw new UserRejectedRequestError(
        new Error("Failed to sign the typed data using the wallet"),
      );
    });
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("staking-transfer-submit"));

    expect(sonnerToastDismissMock).toHaveBeenCalledExactlyOnceWith("toast-id");
    expect(sonnerToastErrorMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("staking-transfer-dialog")).toBeTruthy();
  });

  it("Transfer 其它未分类拒绝原因：继续原样透出，不回归为静默或兜底文案", async () => {
    const mutateAsync = vi.fn(async () => {
      throw hlRejected("Some unmapped HL rejection reason.");
    });
    mocks.exchange.cDeposit.mockImplementation(mutateAsync);
    mocks.exchange.cWithdraw.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-transfer"));
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("staking-transfer-submit"));

    expect(sonnerToastErrorMock).toHaveBeenCalledExactlyOnceWith(
      "Some unmapped HL rejection reason.",
      {
        id: "toast-id",
      },
    );
  });

  it("Stake 钱包拒签：不弹错误 toast，弹窗保留且已选 validator / 金额不丢", async () => {
    const mutateAsync = vi.fn(async () => {
      throw new UserRejectedRequestError(
        new Error("Failed to sign the typed data using the wallet"),
      );
    });
    mocks.exchange.tokenDelegate.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-stake"));
    await user.click(screen.getByTestId("staking-validator-select"));
    await user.click(await screen.findByRole("option", { name: /Alpha/ }));
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("staking-delegate-submit"));

    expect(sonnerToastDismissMock).toHaveBeenCalledExactlyOnceWith("toast-id");
    expect(sonnerToastErrorMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("staking-stake-dialog")).toBeTruthy();
    expect((screen.getByPlaceholderText("Amount") as HTMLInputElement).value).toBe("1");
  });

  it("Unstake 遇 HL 429：toast 显示本地化限流文案", async () => {
    mocks.overview.mockReturnValue({
      data: {
        summary: {
          delegatedHype: "12.9",
          undelegatedHype: "3.5",
          pendingWithdrawalHype: "0",
          nPendingWithdrawals: 0,
        },
        delegations: [{ validator: VALIDATOR_A, amountHype: "12.9", lockedUntilMs: 0 }],
        rewards: [],
        actions: [],
      },
    });
    const mutateAsync = vi.fn(async () => {
      throw hlRateLimited();
    });
    mocks.exchange.tokenDelegate.mockImplementation(mutateAsync);
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByTestId("staking-open-unstake"));
    await user.click(screen.getByTestId("staking-validator-select"));
    await user.click(await screen.findByRole("option", { name: /Alpha/ }));
    await user.type(screen.getByPlaceholderText("Amount"), "1");
    await user.click(screen.getByTestId("staking-delegate-submit"));

    expect(sonnerToastErrorMock).toHaveBeenCalledExactlyOnceWith("Rate limited", {
      id: "toast-id",
    });
  });
});
