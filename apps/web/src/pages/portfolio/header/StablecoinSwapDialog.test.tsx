// @vitest-environment jsdom
// 弹窗只断言渲染与「回执 → presenter / 关留窗 / 内联反馈」映射；候选 / 下单参数 / 估算 / 回执分类由
// `@sigla/spot` 内核测试覆盖，code → 文案由 `stablecoinSwapText.test.ts` 覆盖。
// 内核走真 `useStablecoinSwap`：fake spot runtime 摆 testnet 白名单币对、USDC 余额与 USDZZ 盘口 ctx，
// 写口落在测试 signer（`TestAccountProvider` 预置）的 SDK `order` 上（回包形状决定回执）。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotMarketFields } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { StablecoinSwapDialog } from "./StablecoinSwapDialog";

const MASTER = asAddress("0x0000000000000000000000000000000000000001");

const present = vi.hoisted(() => vi.fn());
vi.mock("@/account/components/account-activity/useOrderReceiptPresenter", () => ({
  useReceiptToastPresenter: () => ({ present }),
}));

/** 用户费率走真 `useUserFees`：fake perps runtime 摆 spot taker 费率。 */
const USER_FEES = {
  takerRate: "0.00045",
  makerRate: "0.00015",
  dailyUserVlm: [],
  spotTakerRate: "0.0007",
};

function market(
  fields: Pick<SpotMarketFields, "name" | "tokenIdx" | "assetIndex" | "quote" | "quoteTokenIdx">,
): SpotMarketFields {
  return {
    ...fields,
    wsCoin: `@${fields.assetIndex}`,
    szDecimals: 2,
    tokenId: `0x${String(fields.tokenIdx).padStart(32, "0")}`,
    isCanonical: false,
    isStrict: false,
  };
}

// testnet 白名单 USDC(0) / TZERO(1204，显示名 USDT) / USDZZ(1328)：两条直接盘 + 一条以 USDZZ 计价的盘
// （让 USDZZ 成为 quote asset ⇒ USDZZ/USDC 是 stable pair，taker 费 ×0.2）。
const USDZZ_USDC = market({
  name: "USDZZ",
  tokenIdx: 1328,
  assetIndex: 1200,
  quote: "USDC",
  quoteTokenIdx: 0,
});
const MARKETS = [
  market({ name: "TZERO", tokenIdx: 1204, assetIndex: 1100, quote: "USDC", quoteTokenIdx: 0 }),
  USDZZ_USDC,
  market({ name: "HYPE", tokenIdx: 150, assetIndex: 1300, quote: "USDZZ", quoteTokenIdx: 1328 }),
];

/** SDK `order` 回包：全成 / 部分成交 / 拒单。 */
function filled(totalSz: string) {
  return {
    status: "ok",
    response: {
      type: "order",
      data: { statuses: [{ filled: { totalSz, avgPx: "0.985", oid: 7 } }] },
    },
  };
}
const REJECTED = {
  status: "ok",
  response: { type: "order", data: { statuses: [{ error: "Insufficient spot balance" }] } },
};

let order: ReturnType<typeof vi.fn>;
let online: boolean;
let gateOpen: boolean;

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
});
beforeEach(() => {
  order = vi.fn(async () => filled("12.18"));
  online = true;
  gateOpen = true;
});
afterEach(() => {
  cleanup();
  present.mockClear();
});

function renderDialog(onOpenChange = vi.fn()) {
  // 真 `useStablecoinSwap` 经 signer 拿写口：测试 signer 只给 SDK `order`（swap 市价单的唯一出口）。
  const signer = createTestTradingSigner({ accountAddress: MASTER, exchange: { order } });
  const runtime = createTestSpotRuntime({
    markets: MARKETS,
    balances: [{ coin: "USDC", token: 0, total: "100", hold: "0", entryNtl: "0" }],
    // 两条白名单直接盘都有盘口价（默认落在 USDT 盘，免得未选 USDZZ 前挂「价格不可用」）。
    assetCtxs: [
      {
        coin: "@1100",
        markPx: "1",
        midPx: "1",
        prevDayPx: "1",
        dayNtlVlm: "0",
        circulatingSupply: "0",
      },
      {
        coin: USDZZ_USDC.wsCoin,
        markPx: "0.985",
        midPx: "0.985",
        prevDayPx: "1",
        dayNtlVlm: "0",
        circulatingSupply: "0",
      },
    ],
    isOnline: () => online,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(spotRuntimeSlot, runtime),
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime({ userFees: USER_FEES })),
        ]}
      >
        <TestAccountProvider account={MASTER} signer={signer}>
          <TradingWriteIntentAdapterProvider
            gateKind="Ready"
            guard={() => gateOpen}
            requestEnableTrading={vi.fn()}
            connect={vi.fn()}
          >
            <StablecoinSwapDialog open onOpenChange={onOpenChange} />
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  return { onOpenChange };
}

/** 等元数据 / 余额 / 盘口 ctx 落地（Max 预设出现 = 余额与 route 都已就绪）。 */
async function ready() {
  await screen.findByText("100.00 USDC available");
}

async function selectReceive(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole("combobox", { name: "Receive token" }));
  await user.click(await screen.findByRole("option", { name: new RegExp(`${label}$`) }));
}

function typeAmount(value: string) {
  fireEvent.change(screen.getByTestId("stablecoin-swap-amount"), { target: { value } });
}

/** 选 USDC → USDZZ、填 12，提交按钮可用。 */
async function prepareSwap(user: ReturnType<typeof userEvent.setup>) {
  await ready();
  await selectReceive(user, "USDZZ");
  typeAmount("12");
  await screen.findByText("Swap 12 USDC");
  // USDZZ 盘口 ctx 在选中后才订阅，等到手估算落地。
  await waitFor(() =>
    expect(screen.getByTestId("stablecoin-swap-receive").textContent).toBe("12.18 USDZZ"),
  );
}

describe("StablecoinSwapDialog", () => {
  it("渲染 You pay / You receive、Max 预设、Estimated fee（两位）与滑点提示", async () => {
    const user = userEvent.setup();
    renderDialog();
    await prepareSwap(user);
    const dialog = screen.getByTestId("stablecoin-swap-dialog");
    expect(within(dialog).getByRole("combobox", { name: "Pay token" }).textContent).toContain(
      "USDC",
    );
    expect(within(dialog).getByRole("combobox", { name: "Receive token" }).textContent).toContain(
      "USDZZ",
    );
    expect(dialog.textContent).toContain("100.00 USDC available");
    expect(within(dialog).getByRole("radio", { name: "Max" })).toBeTruthy();
    // 买 base：到手 = floor(12 / mid 0.985, 2) = 12.18；费 = 12.18 × 0.0007 × 0.2（stable pair）≈ 0.0017。
    expect(screen.getByTestId("stablecoin-swap-receive").textContent).toBe("12.18 USDZZ");
    expect(screen.getByTestId("stablecoin-swap-fee").textContent).toBe("0.00 USDZZ");
    expect(dialog.textContent).toContain("The swap will be partially filled if slippage is >1%.");
    expect(screen.getByTestId("stablecoin-swap-submit").textContent).toBe("Swap 12 USDC");
    // 内核只收 HL 现货 taker 费率（壳接 `useUserFees().spotTakerRate`）；stable 折扣在内核叠加：
    // 放大金额让费用越过两位精度，0.0007 × 0.2 才对得上。1000 / 0.985 → 1015.22 × 0.00014 ≈ 0.14。
    typeAmount("1000");
    expect(await screen.findByText("0.14 USDZZ")).toBeTruthy();
  });

  it("Receive 下拉只列内核给的候选（不含已选 Pay）", async () => {
    const user = userEvent.setup();
    renderDialog();
    await ready();
    await user.click(screen.getByRole("combobox", { name: "Receive token" }));
    // 选项前有 2 个字母的头像圆（AssetAvatar），剥掉再比符号。
    expect(screen.getAllByRole("option").map((option) => option.textContent?.slice(2))).toEqual([
      "USDT",
      "USDZZ",
    ]);
  });

  it("换向钮对调 Pay / Receive 币种", async () => {
    const user = userEvent.setup();
    renderDialog();
    await ready();
    await selectReceive(user, "USDZZ");
    await user.click(screen.getByRole("button", { name: "Flip tokens" }));
    expect(screen.getByRole("combobox", { name: "Pay token" }).textContent).toContain("USDZZ");
    expect(screen.getByRole("combobox", { name: "Receive token" }).textContent).toContain("USDC");
  });

  it.each([
    ["amountInvalid", "0", "Enter a valid amount"],
    ["insufficientBalance", "1000", "Insufficient USDC balance"],
    ["belowMinimum", "5", "Minimum swap value is 10 USDC"],
  ] as const)("挡回原因 %s 可读", async (_blocker, amount, text) => {
    const user = userEvent.setup();
    renderDialog();
    await ready();
    await selectReceive(user, "USDZZ");
    typeAmount(amount);
    expect(await screen.findByText(text)).toBeTruthy();
  });

  // ADR-0311 / ADR-0204：回执交 presenter；受理关窗，未发出 / 被拒 / 结果不明留窗。
  it.each<[string, "accepted" | "notSent" | "rejected" | "unknown", boolean, () => void]>([
    ["受理（全成 / 部分）", "accepted", true, () => undefined],
    [
      "未发出",
      "notSent",
      false,
      () => {
        online = false;
      },
    ],
    ["被拒", "rejected", false, () => order.mockResolvedValue(REJECTED)],
    ["结果不明", "unknown", false, () => order.mockRejectedValue(new Error("socket hang up"))],
  ])("%s：回执交 presenter，关窗=%s", async (_label, status, closes, arrange) => {
    arrange();
    const user = userEvent.setup();
    const { onOpenChange } = renderDialog();
    await prepareSwap(user);
    await user.click(screen.getByTestId("stablecoin-swap-submit"));
    await waitFor(() => expect(present).toHaveBeenCalledWith(expect.objectContaining({ status })));
    if (closes) expect(onOpenChange).toHaveBeenCalledWith(false);
    else expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("门挡下（ran:false）：不出反馈、不关窗", async () => {
    gateOpen = false;
    const user = userEvent.setup();
    const { onOpenChange } = renderDialog();
    await prepareSwap(user);
    await user.click(screen.getByTestId("stablecoin-swap-submit"));
    expect(order).not.toHaveBeenCalled();
    expect(present).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("留窗的回执内联同一句文案（结果不明那句即核实提示）；受理的回执不内联", async () => {
    order.mockRejectedValue(new Error("socket hang up"));
    const user = userEvent.setup();
    renderDialog();
    await prepareSwap(user);
    await user.click(screen.getByTestId("stablecoin-swap-submit"));
    expect((await screen.findByTestId("stablecoin-swap-feedback")).textContent).toBe(
      "Swap status is unknown. Check your balances before swapping again.",
    );
    cleanup();
    // 部分成交（12.18 里只成 6）：受理 ⇒ 关窗口径，不内联。
    order = vi.fn(async () => filled("6"));
    renderDialog();
    await prepareSwap(user);
    await user.click(screen.getByTestId("stablecoin-swap-submit"));
    await waitFor(() =>
      expect(present).toHaveBeenCalledWith(
        expect.objectContaining({ status: "accepted", code: "swap.partial" }),
      ),
    );
    expect(screen.queryByTestId("stablecoin-swap-feedback")).toBeNull();
  });

  describe("Amount 输入期闸（SIGLA-1291：罩格式轴 + 精度轴）", () => {
    function amountInput(): HTMLInputElement {
      return screen.getByTestId("stablecoin-swap-amount");
    }

    it("Sell 盘 szDecimals=2 时超位小数整次编辑否决：值不变，不挂可见错误", async () => {
      renderDialog();
      await ready();
      typeAmount("11.15");
      // 默认 USDT 盘口 ctx 经 WS 首帧异步落地：等估价可用（无「价格不可用」提示）再测否决。
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      typeAmount("11.158");
      expect(amountInput().value).toBe("11.15");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("粘贴 1,000 去千分位整块接纳；粘贴 12（前后空格）整块拒收", async () => {
      renderDialog();
      await ready();

      typeAmount("1,000");
      expect(amountInput().value).toBe("1000");

      typeAmount(" 12 ");
      expect(amountInput().value).toBe("1000");
    });

    it("单键追加非数字字符被清洗掉（非 bulk 路径，current 来自真实 amountDecimals 接线）", async () => {
      renderDialog();
      await ready();
      typeAmount("1");
      typeAmount("1a");
      expect(amountInput().value).toBe("1");
    });
  });
});
