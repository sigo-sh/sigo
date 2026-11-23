// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS } from "@sigla/portfolio/testing";
import type { SpotTokenMetadata } from "@sigla/spot";
import { SpotBalance } from "@sigla/spot/testing";

import { cleanup, fireEvent, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { BalancesView } from "./BalancesView";
import { tokenLookupFor } from "./balancesViewTokens.fixture";
import { render } from "./spotRuntimeScope.fixture";

/** 宿主给的有效排序 = 表默认（USDC Value 降序）；点列头回调本文件不断言。 */
const DEFAULT_SORTING = {
  ordering: ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.balances,
  onOrderingChange: () => undefined,
};

const address = "0x0000000000000000000000000000000000000001" as const;
const PURR_TOKEN_ID = "0xc4bf3f870c0e9465323c0b6ed28096c2";
const HYPE_TOKEN_ID = "0x7317beb7cceed72ef0b346074cc8e7ab";

const balances = [
  new SpotBalance({ coin: "HYPE", token: 150, total: "2", hold: "0", entryNtl: "0" }),
  new SpotBalance({ coin: "PURR", token: 1, total: "3", hold: "0", entryNtl: "0" }),
];

function createSpotData(getTokenMetadata?: (balance: SpotBalance) => SpotTokenMetadata | null) {
  return {
    balances,
    getMarkPx: () => "1",
    tokens: tokenLookupFor(balances, {
      weiDecimals: () => 8,
      contract: () => null,
      ...(getTokenMetadata ? { metadata: getTokenMetadata } : {}),
    }),
  };
}

afterEach(cleanup);

describe("BalancesView Core↔HyperEVM transfer", () => {
  it("所有余额行稳定显示 Transfer 列，metadata 缺失时点击前说明原因", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
      />,
    );

    // 官方：列头叫 `Transfer`，单元格按钮文案才是 `Transfer to/from EVM`。
    expect(screen.getByRole("columnheader", { name: "Transfer" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Transfer to/from EVM" })).toBeNull();
    expect(
      within(screen.getByRole("row", { name: /^HYPE / })).getByText(
        "Transfer metadata is unavailable",
      ),
    ).toBeTruthy();
  });

  it.each([
    {
      coin: "PURR",
      metadata: {
        name: "PURR",
        displayName: "PURR",
        index: 1,
        tokenId: PURR_TOKEN_ID,
        szDecimals: 2,
        weiDecimals: 5,
        evmContract: {
          address: "0x1111111111111111111111111111111111111111",
          extraWeiDecimals: 13,
        },
        isHyperEvmNative: false,
      } satisfies SpotTokenMetadata,
      kind: "erc20",
    },
    {
      coin: "HYPE",
      metadata: {
        name: "HYPE",
        displayName: "HYPE",
        index: 150,
        tokenId: HYPE_TOKEN_ID,
        szDecimals: 2,
        weiDecimals: 8,
        evmContract: {
          address: "0x0000000000000000000000000000000000000000",
          extraWeiDecimals: 10,
        },
        isHyperEvmNative: true,
      } satisfies SpotTokenMetadata,
      kind: "native",
    },
  ])("$coin finalized metadata 打开绑定 token 的真实表单入口", ({ coin, metadata, kind }) => {
    const onTransfer = vi.fn();
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData((balance) => (balance.coin === coin ? metadata : null))}
        transferData={{ isEnabled: true, gasBalanceStatus: "ready", onTransfer }}
      />,
    );

    const button = screen.getByRole("button", { name: `Transfer to/from EVM ${coin}` });
    expect(button.textContent).toBe("Transfer to/from EVM");
    fireEvent.click(button);
    expect(onTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ name: coin, kind }),
      expect.objectContaining({ coin }),
    );
  });

  it("未链接 token 在点击前 unavailable，且不渲染按钮", () => {
    const metadata: SpotTokenMetadata = {
      name: "PURR",
      displayName: "PURR",
      index: 1,
      tokenId: PURR_TOKEN_ID,
      szDecimals: 2,
      weiDecimals: 5,
      evmContract: null,
      isHyperEvmNative: false,
    };
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData((balance) => (balance.coin === "PURR" ? metadata : null))}
        transferData={{ isEnabled: true, gasBalanceStatus: "ready", onTransfer: vi.fn() }}
      />,
    );

    const purrRow = screen.getByRole("row", { name: /^PURR / });
    // unlinked 是永久属性：对齐官方留空，不渲染灰字说明。
    expect(within(purrRow).queryByText("Token is not linked to HyperEVM")).toBeNull();
    expect(within(purrRow).getAllByRole("cell")[6]?.textContent).toBe("");
    expect(within(purrRow).queryByRole("button", { name: /Transfer to\/from EVM/ })).toBeNull();
  });

  const linkedPurr: SpotTokenMetadata = {
    name: "PURR",
    displayName: "PURR",
    index: 1,
    tokenId: PURR_TOKEN_ID,
    szDecimals: 2,
    weiDecimals: 5,
    evmContract: {
      address: "0x1111111111111111111111111111111111111111",
      extraWeiDecimals: 13,
    },
    isHyperEvmNative: false,
  };

  it("gas 余额读不到（unavailable）时入口点击前说明原因，且不渲染按钮", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData((balance) => (balance.coin === "PURR" ? linkedPurr : null))}
        transferData={{ isEnabled: true, gasBalanceStatus: "unavailable", onTransfer: vi.fn() }}
      />,
    );

    const purrRow = screen.getByRole("row", { name: /^PURR / });
    expect(within(purrRow).getByText("HyperEVM HYPE gas balance is unavailable")).toBeTruthy();
    expect(within(purrRow).queryByRole("button", { name: /Transfer to\/from EVM/ })).toBeNull();
  });

  it("gas 余额加载中（loading）：按钮置灰等待，不报「unavailable」", () => {
    const onTransfer = vi.fn();
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData((balance) => (balance.coin === "PURR" ? linkedPurr : null))}
        transferData={{ isEnabled: true, gasBalanceStatus: "loading", onTransfer }}
      />,
    );

    const purrRow = screen.getByRole("row", { name: /^PURR / });
    const button = within(purrRow).getByRole("button", { name: "Transfer to/from EVM PURR" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(within(purrRow).queryByText("HyperEVM HYPE gas balance is unavailable")).toBeNull();
    fireEvent.click(button);
    expect(onTransfer).not.toHaveBeenCalled();
  });

  it("master wallet / 开关门未开且 gas 仍在加载：只说门的原因，不报 gas 不可用", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData((balance) => (balance.coin === "PURR" ? linkedPurr : null))}
        transferData={{ isEnabled: false, gasBalanceStatus: "loading", onTransfer: vi.fn() }}
      />,
    );

    const purrRow = screen.getByRole("row", { name: /^PURR / });
    expect(
      within(purrRow).getByText(
        "HyperEVM transfers are available on testnet after connecting a master wallet",
      ),
    ).toBeTruthy();
    expect(within(purrRow).queryByText("HyperEVM HYPE gas balance is unavailable")).toBeNull();
  });
});
