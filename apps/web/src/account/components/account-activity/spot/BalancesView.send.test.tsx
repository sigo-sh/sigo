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

const balances = [
  new SpotBalance({ coin: "PURR", token: 1, total: "3", hold: "0", entryNtl: "0" }),
];

const purrMetadata: SpotTokenMetadata = {
  name: "PURR",
  displayName: "PURR",
  index: 1,
  tokenId: PURR_TOKEN_ID,
  szDecimals: 2,
  weiDecimals: 5,
  evmContract: null,
  isHyperEvmNative: false,
};

function createSpotData(getTokenMetadata?: (balance: SpotBalance) => SpotTokenMetadata | null) {
  return {
    balances,
    getMarkPx: () => "1",
    tokens: tokenLookupFor(balances, {
      weiDecimals: () => 5,
      contract: () => null,
      ...(getTokenMetadata ? { metadata: getTokenMetadata } : {}),
    }),
  };
}

const purrRow = () => within(screen.getByRole("row", { name: /^PURR / }));

afterEach(cleanup);

describe("BalancesView Core Token Send", () => {
  it("Send 列常驻；metadata 缺失时点击前说明原因而不是给一个死链接", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
      />,
    );

    expect(screen.getByRole("columnheader", { name: "Send" })).toBeTruthy();
    expect(purrRow().getByText("Send metadata is unavailable")).toBeTruthy();
  });

  it("没有 master wallet（仅 agent 授权）时说明只能用主账户发送", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData(() => purrMetadata)}
        sendData={{ isEnabled: false, isMasterRequired: true, onSend: vi.fn() }}
      />,
    );

    expect(purrRow().getByText("Sending is only available from your master account.")).toBeTruthy();
  });

  it("入口不可用但不是缺 master wallet 时落到通用文案", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData(() => purrMetadata)}
        sendData={{ isEnabled: false, isMasterRequired: false, onSend: vi.fn() }}
      />,
    );

    expect(purrRow().getByText("Sending tokens is unavailable here")).toBeTruthy();
  });

  it("接线后 Send 是真入口，点击带该行 token 打开模态框", () => {
    const onSend = vi.fn();
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData(() => purrMetadata)}
        sendData={{ isEnabled: true, isMasterRequired: false, onSend }}
      />,
    );

    fireEvent.click(screen.getByTestId("core-token-send-action-1"));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]?.[0]).toMatchObject({
      name: "PURR",
      displayName: "PURR",
      tokenIndex: 1,
      hyperliquidToken: `PURR:${PURR_TOKEN_ID}`,
      dex: "spot",
      decimals: 5,
    });
    expect(onSend.mock.calls[0]?.[1]).toBe(balances[0]);
  });

  it("HyperEVM 未链接的 token 照样可以 Send——本能力不要求链接 EVM", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData(() => purrMetadata)}
        sendData={{ isEnabled: true, isMasterRequired: false, onSend: vi.fn() }}
      />,
    );

    expect(purrRow().queryByText("Token is not linked to HyperEVM")).toBeNull();
    expect(screen.getByTestId("core-token-send-action-1")).toBeTruthy();
  });
});
