// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { TEST_MASTER_ADDRESS, TestAccountProvider } from "@sigla/account/testing";
import type { CoreTokenSendCoinOption, CoreTokenSendSpotAsset } from "@sigla/funds";
import { TestFundsProvider } from "@sigla/funds/testing";
import { UserSignedWriteError } from "@sigla/shared-kernel";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { CoreTokenSendDialog } from "./CoreTokenSendDialog";

// 真 `useCoreTokenSend` 跑在测试 funds runtime 上：HL info（Pre-Transfer Check / 账本 / 子账户）与
// exchange 写口（`sendAsset`）都是这里的替身，断言落在「HL 写口收到什么」与渲染结果上。
const mocks = vi.hoisted(() => ({
  preTransferCheck: vi.fn(),
  userNonFundingLedgerUpdates: vi.fn(),
  subAccounts: vi.fn(),
  sendAsset: vi.fn(),
}));

const ASSET: CoreTokenSendSpotAsset = {
  name: "PURR",
  displayName: "PURR",
  tokenIndex: 1,
  hyperliquidToken: "PURR:0xc4bf3f870c0e9465323c0b6ed28096c2",
  dex: "spot",
  decimals: 5,
  systemAddress: "0x2000000000000000000000000000000000000001",
};

const PURR_COIN: CoreTokenSendCoinOption = {
  asset: ASSET,
  coin: "PURR",
  total: new BigNumber("12.3456789"),
  hold: new BigNumber("2.1"),
  usdcValue: new BigNumber("221.84"),
};
const HYPE_COIN: CoreTokenSendCoinOption = {
  asset: {
    name: "HYPE",
    displayName: "HYPE",
    tokenIndex: 150,
    hyperliquidToken: "HYPE:0x0d01dc56dcaaca66ad901c959b4011ec",
    dex: "spot",
    decimals: 8,
    systemAddress: "0x2222222222222222222222222222222222222222",
  } satisfies CoreTokenSendSpotAsset,
  coin: "HYPE",
  total: new BigNumber("4.5"),
  hold: new BigNumber("0"),
  usdcValue: null,
};

/** 发送方 = 测试会话的 master（`TestAccountProvider` 缺省账户）。 */
const SENDER = TEST_MASTER_ADDRESS;
const OTHER = "0x00000000000000000000000000000000000000ff";

/** HL `preTransferCheck` 回包；缺省 = 不收费、目的地发过交易、未制裁 ⇒ 一步直发。 */
function check(overrides: Record<string, unknown> = {}) {
  return { fee: "0.0", isSanctioned: false, userExists: true, userHasSentTx: true, ...overrides };
}

interface DialogOptions {
  readonly coinOptions?: readonly CoreTokenSendCoinOption[];
  readonly accountMode?: AccountAbstractionMode | undefined;
  /** master 托管形态；`null` = 只有 agent 授权、本机无 master 签名器。 */
  readonly custody?: "local" | null;
  readonly maskBalances?: boolean;
}

function dialog(options: DialogOptions = {}) {
  const { coinOptions = [PURR_COIN], custody = "local", maskBalances } = options;
  // 显式传 `undefined` = 模式还没读到；只有没给这一项才取统一账户缺省。
  const accountMode = "accountMode" in options ? options.accountMode : "unifiedAccount";
  return (
    <TestAccountProvider account={SENDER} custody={custody}>
      <TestFundsProvider
        io={{
          info: {
            preTransferCheck: mocks.preTransferCheck,
            userNonFundingLedgerUpdates: mocks.userNonFundingLedgerUpdates,
            subAccounts: mocks.subAccounts,
          },
          exchange: { sendAsset: mocks.sendAsset },
          // HyperUnit `/operations`（最近收款人的精修排除，best-effort）：断网 = 按「不排除」降级。
          readHyperUnitProtocolReferences: () => Promise.reject(new Error("offline")),
        }}
      >
        <CoreTokenSendDialog
          initialCoin={PURR_COIN}
          coinOptions={coinOptions}
          perpsWithdrawable={new BigNumber("543.21")}
          accountMode={accountMode}
          refreshBalances={vi.fn().mockResolvedValue(undefined)}
          {...(maskBalances === undefined ? {} : { maskBalances })}
          open
          onOpenChange={vi.fn()}
        />
      </TestFundsProvider>
    </TestAccountProvider>
  );
}

function renderDialog(options: DialogOptions = {}) {
  return render(dialog(options));
}

const submitButton = () => screen.getByTestId("core-token-send-submit") as HTMLButtonElement;
const amountInput = () => screen.getByTestId<HTMLInputElement>("core-token-send-amount");
const confirmSubmit = () =>
  screen.getByTestId("core-token-send-confirm-submit") as HTMLButtonElement;

function fill(destination: string, amount: string) {
  fireEvent.change(screen.getByTestId("core-token-send-destination"), {
    target: { value: destination },
  });
  fireEvent.change(amountInput(), { target: { value: amount } });
}

function submitForm() {
  fireEvent.submit(submitButton().closest("form")!);
}

function pickCoin(option: CoreTokenSendCoinOption) {
  fireEvent.keyDown(screen.getByTestId("core-token-send-coin"), { key: "Enter" });
  fireEvent.click(screen.getByTestId(`core-token-send-coin-${option.asset.tokenIndex}`));
}

beforeEach(() => {
  mocks.preTransferCheck.mockResolvedValue(check());
  mocks.userNonFundingLedgerUpdates.mockResolvedValue([]);
  mocks.subAccounts.mockResolvedValue([]);
  mocks.sendAsset.mockResolvedValue({ status: "ok" });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("CoreTokenSendDialog", () => {
  it("展示官方结构：目的地 / 账户档 / 币种 / 金额 + MAX", () => {
    renderDialog();

    expect(screen.getByTestId("core-token-send-destination")).toBeTruthy();
    expect(screen.getByTestId("core-token-send-account").textContent).toBe("Trading Account");
    expect(screen.getByTestId("core-token-send-coin").textContent).toBe("PURR");
    expect(screen.getByTestId("core-token-send-available").textContent).toContain("10.24567 PURR");
  });

  it("无历史转账时不渲染最近收款人入口或空态", async () => {
    renderDialog();
    await waitFor(() => expect(mocks.userNonFundingLedgerUpdates).toHaveBeenCalled());

    expect(screen.queryByTestId("core-token-send-recent-trigger")).toBeNull();
    expect(screen.queryByTestId("core-token-send-recent-list")).toBeNull();
  });

  it("选择最近收款人后填入目的地，并按普通输入路径校验与提交", async () => {
    mocks.userNonFundingLedgerUpdates.mockResolvedValue([
      {
        time: 100,
        hash: "0xrecent",
        delta: {
          type: "send",
          user: SENDER,
          destination: OTHER,
          token: "PURR:0xtoken",
          amount: "2",
          nonce: 100,
        },
      },
    ]);
    renderDialog();

    fireEvent.blur(screen.getByTestId("core-token-send-destination"));
    fireEvent.click(await screen.findByTestId("core-token-send-recent-trigger"));
    fireEvent.click(screen.getByTestId(`core-token-send-recent-${OTHER}`));

    expect((screen.getByTestId("core-token-send-destination") as HTMLInputElement).value).toBe(
      OTHER,
    );
    // 选中的地址走同一目的地校验：合法、非自己 ⇒ 无错误提示。
    expect(screen.queryByText("Enter a valid Hyperliquid account address")).toBeNull();

    fireEvent.change(amountInput(), { target: { value: "1" } });
    submitForm();
    await waitFor(() =>
      expect(mocks.sendAsset).toHaveBeenCalledWith({
        destination: OTHER,
        sourceDex: "spot",
        destinationDex: "spot",
        token: ASSET.hyperliquidToken,
        amount: "1",
        fromSubAccount: "",
      }),
    );
  });

  it("MAX 把可用额度填入金额框", () => {
    renderDialog();

    fireEvent.click(screen.getByTestId("core-token-send-max"));

    expect(amountInput().value).toBe("10.24567");
  });

  it.each([
    ["地址格式非法", "0x1234", "1"],
    ["目的地是自己", SENDER, "1"],
    // HYPE 的 system address 不是 PURR 的：发过去会永久丢币。
    ["跨币 system address", "0x2222222222222222222222222222222222222222", "1"],
    ["金额超出可用额度", OTHER, "11"],
  ])("守卫各自禁用提交（%s）", (_label, destination, amount) => {
    renderDialog();

    fill(destination, amount);

    expect(submitButton().disabled).toBe(true);
  });

  it("被风控标记的那个地址禁用提交，换个地址就自行解除", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ isSanctioned: true }));
    renderDialog();
    fill(OTHER, "1");
    submitForm();

    expect(await screen.findByTestId("core-token-send-sanctioned")).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
    expect(mocks.sendAsset).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("core-token-send-destination"), {
      target: { value: "0x00000000000000000000000000000000000000ee" },
    });

    expect(screen.queryByTestId("core-token-send-sanctioned")).toBeNull();
    expect(submitButton().disabled).toBe(false);
  });

  it("守卫全通过时可提交", () => {
    renderDialog();

    fill(OTHER, "1");

    expect(submitButton().disabled).toBe(false);
  });

  it("结果未确认：提示核对余额，提交禁用不能一键重发；rejected 保持可重试", async () => {
    mocks.sendAsset.mockRejectedValueOnce(new UserSignedWriteError("ambiguous", "fetch failed"));
    renderDialog();
    fill(OTHER, "1");
    submitForm();

    expect(await screen.findByText(/^Result not confirmed\./)).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
    cleanup();

    mocks.sendAsset.mockRejectedValueOnce(
      new UserSignedWriteError("rejected", "Insufficient balance"),
    );
    renderDialog();
    fill(OTHER, "1");
    submitForm();

    await waitFor(() => expect(mocks.sendAsset).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    expect(screen.queryByText(/^Result not confirmed\./)).toBeNull();
  });

  it("制裁命中时给出固定文案而不是静默失败", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ isSanctioned: true }));
    renderDialog();
    fill(OTHER, "1");
    submitForm();

    expect((await screen.findByTestId("core-token-send-sanctioned")).textContent).toBe(
      "This address cannot receive transfers.",
    );
  });

  it("不收费且目的地已有交易记录时不渲染确认框", async () => {
    renderDialog();
    fill(OTHER, "1");
    submitForm();

    await waitFor(() => expect(mocks.sendAsset).toHaveBeenCalled());
    expect(screen.queryByTestId("core-token-send-confirm-dialog")).toBeNull();
  });

  it("收费时确认框展示接口返回的费用，未勾选确认项则提交禁用", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ fee: "1.0" }));
    renderDialog();
    fill(OTHER, "1.23456");
    submitForm();

    expect((await screen.findByTestId("core-token-send-confirm-fee")).textContent).toContain(
      "1 USDC",
    );
    expect(screen.queryByTestId("core-token-send-confirm-new")).toBeNull();
    expect(confirmSubmit().disabled).toBe(true);

    fireEvent.click(screen.getByTestId("core-token-send-confirm-acknowledge"));

    expect(confirmSubmit().disabled).toBe(false);
    expect(mocks.sendAsset).not.toHaveBeenCalled();
  });

  it("目的地从未发过交易时确认框多一条提示且不显示费用行", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ userHasSentTx: false }));
    renderDialog();
    fill(OTHER, "1.23456");
    submitForm();

    expect((await screen.findByTestId("core-token-send-confirm-new")).textContent).toContain(
      "never sent a transaction",
    );
    expect(screen.queryByTestId("core-token-send-confirm-fee")).toBeNull();
  });

  it("确认框上就能看到真正会发出的目的地与量化后的金额", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ userHasSentTx: false }));
    renderDialog();
    fill(OTHER, "1.23456");
    submitForm();

    expect((await screen.findByTestId("core-token-send-confirm-destination")).textContent).toBe(
      OTHER,
    );
    expect(screen.getByTestId("core-token-send-confirm-amount").textContent).toBe("1.23456 PURR");
  });

  it("统一账户只有单档，档位选择器不出现", () => {
    renderDialog();

    expect(screen.getByTestId("core-token-send-account").textContent).toBe("Trading Account");
    expect(screen.queryByTestId("core-token-send-account-perps")).toBeNull();
  });

  it("账户模式还没读到时按 Spot 腿说话，不替用户断言他是统一账户", () => {
    renderDialog({ accountMode: undefined });

    expect(screen.getByTestId("core-token-send-account").textContent).toBe("Spot Account");
  });

  it("分离账户出 Perps / Spot 双档", () => {
    renderDialog({ accountMode: "default" });

    expect(screen.getByTestId("core-token-send-account-perps").textContent).toBe("Perps Account");
    expect(screen.getByTestId("core-token-send-account-spot").textContent).toBe("Spot Account");
  });

  it("点 Perps 档换档并清掉上一档留在框里的金额", () => {
    renderDialog({ accountMode: "default" });
    fireEvent.change(amountInput(), { target: { value: "1.5" } });

    fireEvent.click(screen.getByTestId("core-token-send-account-perps"));

    // 内核已换到 Perps 腿：币种锁定 USDC。
    expect(screen.getByTestId("core-token-send-coin").textContent).toBe("USDC");
    expect(amountInput().value).toBe("");
  });

  it("换档把上一笔勾过的确认项一起作废——下一笔不能带着已勾选的确认框开场", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ userHasSentTx: false }));
    renderDialog({ accountMode: "default" });
    fill(OTHER, "1");
    submitForm();
    fireEvent.click(await screen.findByTestId("core-token-send-confirm-acknowledge"));
    expect(confirmSubmit().disabled).toBe(false);

    fireEvent.click(screen.getByTestId("core-token-send-account-perps"));
    // 换档作废了待发的那一笔，确认框随之收起。
    await waitFor(() => expect(screen.queryByTestId("core-token-send-confirm-submit")).toBeNull());

    // Perps 档的下一笔再走到确认档：勾选项不能沿用上一笔。
    fireEvent.change(amountInput(), { target: { value: "1" } });
    submitForm();
    await screen.findByTestId("core-token-send-confirm-submit");

    expect(confirmSubmit().disabled).toBe(true);
  });

  it("Perps 档币种锁定 USDC，可用额度按 2 位小数展示", () => {
    renderDialog({ accountMode: "default" });

    fireEvent.click(screen.getByTestId("core-token-send-account-perps"));

    expect(screen.getByTestId("core-token-send-coin").textContent).toBe("USDC");
    expect(screen.getByTestId("core-token-send-available").textContent).toContain("543.21 USDC");
  });

  it.each([
    ["Spot 档收到 weiDecimals 位", false, "1.23456", "1.23456"],
    ["Perps 档只收 2 位", true, "1.239", ""],
  ])("金额输入框的小数位跟随当前档（%s）", (_label, perps, typed, expected) => {
    renderDialog({ accountMode: "default" });
    if (perps) fireEvent.click(screen.getByTestId("core-token-send-account-perps"));

    fireEvent.change(amountInput(), { target: { value: typed } });

    expect(amountInput().value).toBe(expected);
  });

  it("超精度按键静默拒绝：值不变、无可见错误，仅 sr-only 播报（ADR-0140 决策 3/6）", () => {
    renderDialog();
    const input = amountInput();
    const field = input.closest('[data-slot="field"]') as HTMLElement;

    fireEvent.change(input, { target: { value: "1.234567" } });

    expect(input.value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(field).getByRole("status").textContent).not.toBe("");
  });

  it("逐键 abc / -5 / 1..2 分别清洗为空 / 5 / 1.2（SIGLA-1291）", async () => {
    const user = userEvent.setup();
    renderDialog();
    const input = amountInput();
    await user.click(input);

    await user.type(input, "abc");
    expect(input.value).toBe("");

    await user.type(input, "-5");
    expect(input.value).toBe("5");

    await user.clear(input);
    await user.type(input, "1..2");
    expect(input.value).toBe("1.2");
  });

  it("粘贴 1,000 去千分位整块接纳；粘贴 12（前后空格）/ 12abc 整块拒收、框值不变（SIGLA-1291）", () => {
    renderDialog();
    const input = amountInput();

    fireEvent.change(input, { target: { value: "1,000" } });
    expect(input.value).toBe("1000");

    fireEvent.change(input, { target: { value: " 12 " } });
    expect(input.value).toBe("1000");

    fireEvent.change(input, { target: { value: "12abc" } });
    expect(input.value).toBe("1000");
  });

  it("只有 agent 授权时说明只能用主账户发送且提交禁用", () => {
    renderDialog({ custody: null });
    fill(OTHER, "1");

    expect(screen.getByTestId("core-token-send-master-required").textContent).toBe(
      "Sending is only available from your master account.",
    );
    expect(submitButton().disabled).toBe(true);
  });

  it("只持有一个 token 时币种是只读文本，不给一个没得选的下拉", () => {
    renderDialog();

    const coin = screen.getByTestId("core-token-send-coin");
    expect(coin.textContent).toBe("PURR");
    expect(coin.getAttribute("role")).not.toBe("combobox");
  });

  it("币种下拉只列出持有余额的 token，且预选点进来的那一行", () => {
    renderDialog({ coinOptions: [PURR_COIN, HYPE_COIN] });

    const trigger = screen.getByTestId("core-token-send-coin");
    expect(trigger.getAttribute("role")).toBe("combobox");
    expect(trigger.textContent).toContain("PURR");

    fireEvent.keyDown(trigger, { key: "Enter" });

    expect(
      screen.getAllByTestId(/^core-token-send-coin-\d+$/).map((item) => item.textContent),
    ).toEqual(["PURR$221.84", "HYPE--"]);
  });

  it("下拉每项显示 USDC 估值（ROUND_DOWN 2 位），估值缺席显示 --", () => {
    renderDialog({ coinOptions: [PURR_COIN, HYPE_COIN] });
    fireEvent.keyDown(screen.getByTestId("core-token-send-coin"), { key: "Enter" });

    expect(
      screen.getByTestId(`core-token-send-coin-${PURR_COIN.asset.tokenIndex}`).textContent,
    ).toBe("PURR$221.84");
    expect(
      screen.getByTestId(`core-token-send-coin-${HYPE_COIN.asset.tokenIndex}`).textContent,
    ).toBe("HYPE--");
  });

  it("Hide Balances 开启时下拉估值打码，触发器只显示选中的币名", () => {
    renderDialog({ coinOptions: [PURR_COIN, HYPE_COIN], maskBalances: true });
    const trigger = screen.getByTestId("core-token-send-coin");
    expect(trigger.textContent).toBe("PURR");

    fireEvent.keyDown(trigger, { key: "Enter" });

    expect(
      screen.getByTestId(`core-token-send-coin-${PURR_COIN.asset.tokenIndex}`).textContent,
    ).toBe("PURR••••••");
    // 「没数据」占位不遮——否则用户分不清「藏起来了」和「没加载出来」。
    expect(
      screen.getByTestId(`core-token-send-coin-${HYPE_COIN.asset.tokenIndex}`).textContent,
    ).toBe("HYPE--");
  });

  it("选另一个币种后，交给内核的资产与额度口径整体换到新币", async () => {
    renderDialog({ coinOptions: [PURR_COIN, HYPE_COIN] });
    fireEvent.change(amountInput(), { target: { value: "1.5" } });

    pickCoin(HYPE_COIN);

    // 额度按 HYPE 的 total − hold、HYPE 精度（8 位）重算。
    expect(screen.getByTestId("core-token-send-available").textContent).toContain(
      "4.50000000 HYPE",
    );
    // 金额按上一个币的精度量化，换币后必须清空而不是留在框里。
    expect(amountInput().value).toBe("");

    fill(OTHER, "1");
    submitForm();
    await waitFor(() =>
      expect(mocks.sendAsset).toHaveBeenCalledWith(
        expect.objectContaining({ token: HYPE_COIN.asset.hyperliquidToken, amount: "1" }),
      ),
    );
  });

  it("选中的币从候选集里消失时不改发别的币，额度按 0 处理", () => {
    const { rerender } = render(dialog({ coinOptions: [PURR_COIN, HYPE_COIN] }));
    pickCoin(HYPE_COIN);
    expect(screen.getByTestId("core-token-send-coin").textContent).toContain("HYPE");

    // 余额归零后 HL 不再下发该行 —— 候选集里只剩 PURR。
    rerender(dialog({ coinOptions: [PURR_COIN] }));

    // 关键：**不能**悄悄换回 PURR 去发（金额、精度、目的地都还是按 HYPE 填的）。
    expect(screen.getByTestId("core-token-send-coin").textContent).toBe("HYPE");
    expect(screen.getByTestId("core-token-send-available").textContent).toContain(
      "0.00000000 HYPE",
    );
    fill(OTHER, "1");
    expect(submitButton().disabled).toBe(true);
  });

  it("换币种时真作废待发的那一笔，换回原币也不会让确认框自己弹回来", async () => {
    mocks.preTransferCheck.mockResolvedValue(check({ userHasSentTx: false }));
    renderDialog({ coinOptions: [PURR_COIN, HYPE_COIN] });
    fill(OTHER, "1");
    submitForm();
    await screen.findByTestId("core-token-send-confirm-submit");

    pickCoin(HYPE_COIN);
    await waitFor(() => expect(screen.queryByTestId("core-token-send-confirm-submit")).toBeNull());

    // 内核按 token 派生的 `confirmation` 只是「当前不显示」；壳必须真作废 parked 里那笔。
    pickCoin(PURR_COIN);
    expect(screen.queryByTestId("core-token-send-confirm-submit")).toBeNull();
    expect(mocks.sendAsset).not.toHaveBeenCalled();
  });

  it("Perps 档币种锁定 USDC，下拉整个不出现", () => {
    renderDialog({ coinOptions: [PURR_COIN, HYPE_COIN], accountMode: "default" });

    fireEvent.click(screen.getByTestId("core-token-send-account-perps"));

    const coin = screen.getByTestId("core-token-send-coin");
    expect(coin.textContent).toBe("USDC");
    expect(coin.getAttribute("role")).not.toBe("combobox");
  });
});
