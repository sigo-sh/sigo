// @vitest-environment jsdom
/**
 * OtherAccountsNotice —— 选项 C 告知面的渲染。
 *
 * 值得渲染测的理由**不是覆盖率**，是这两条各自都能独立造成事故的验收条件：
 * ① 有别处的钱 → **三样必须都说到**（多少钱 / 哪种钱包 / 地址）+「钱没丢」+「本期不能下单」；
 * ② 干净的新用户 → **一个字都不许出现**（否则给新用户平白增加认知负担）。
 *
 * 数据侧（哪些账户算「别处的钱」）已由 `contexts/prediction` 的 `predictionAccounts.test.ts`
 * 用 findings §3.2 的真实钱包钉死，此处不重复。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type PolymarketWalletKind } from "@sigla/prediction";
import { PolymarketWallet, PredictionAccount } from "@sigla/prediction/testing";
import type { Address } from "@sigla/shared-kernel";

import { OtherAccountsNotice } from "./OtherAccountsNotice";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(cleanup);

const renderWithI18n = (node: ReactNode) => render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);

const OWNER: Address = "0x7FEA6971Eb1663623690Edbb779a05DD9440d824";
/** findings §3.2 的真实 Gnosis Safe（持 10.00 pUSD，官方默认解析看不见它）。 */
const SAFE: Address = "0x175BBfd5a835A18eA92f3A34d6F86dea1184c0C2";

function account(kind: PolymarketWalletKind, pusdUnits: string, address: Address = SAFE) {
  return new PredictionAccount({
    wallet: new PolymarketWallet({ address, kind, owner: OWNER }),
    deployed: true,
    pusdUnits,
  });
}

describe("OtherAccountsNotice", () => {
  it("🔴 干净的新用户（无别处账户）→ 什么都不渲", () => {
    const { container } = renderWithI18n(<OtherAccountsNotice accounts={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("⭐ findings §3.2 实证：Safe 里的 10.00 pUSD 必须报出金额 + 钱包类型 + 地址", () => {
    // 不做这条，这位用户会看到 1.91 而实际有 11.91，并认为 Sigla 弄丢了他的钱。
    renderWithI18n(<OtherAccountsNotice accounts={[account("gnosis-safe", "10000000")]} />);

    expect(screen.getByText(/10\.00 pUSD/)).toBeTruthy();
    expect(screen.getByText(/older browser-wallet account/)).toBeTruthy();
    // 短址（不可复制）——它是核对信息，不是收款指令。
    expect(screen.getByText(/0x175B/)).toBeTruthy();
  });

  it("🔴 必须说清「钱没丢」并给出去向（否则用户以为 Sigla 弄丢了）", () => {
    renderWithI18n(<OtherAccountsNotice accounts={[account("gnosis-safe", "10000000")]} />);
    expect(screen.getByText(/isn't lost/i)).toBeTruthy();
    expect(screen.getByText(/polymarket\.com/)).toBeTruthy();
  });

  it("🔴 必须说清「本期不能用来下单 / 不计入上面的余额」（否则以为可用余额更多）", () => {
    renderWithI18n(<OtherAccountsNotice accounts={[account("gnosis-safe", "10000000")]} />);
    expect(screen.getByText(/can't trade with these accounts yet/i)).toBeTruthy();
  });

  it("EOA 上的钱也报（它到账了但永远不算 buying power，最需要说清）", () => {
    renderWithI18n(<OtherAccountsNotice accounts={[account("eoa", "50000000", OWNER)]} />);
    expect(screen.getByText(/50\.00 pUSD/)).toBeTruthy();
    expect(screen.getByText(/your wallet itself/)).toBeTruthy();
  });

  it("多个别处账户 → 全部列出（不只报最大的那个）", () => {
    renderWithI18n(
      <OtherAccountsNotice
        accounts={[account("gnosis-safe", "10000000"), account("eoa", "3000000", OWNER)]}
      />,
    );
    expect(screen.getByText(/10\.00 pUSD/)).toBeTruthy();
    expect(screen.getByText(/3\.00 pUSD/)).toBeTruthy();
  });
});
