// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OutcomeOrderTicketController } from "@sigla/outcome";
import {
  createFakeOutcomeOrderExecutor,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
  OutcomeOrderTicketRuntime,
  seedOutcomeOrderDraft,
} from "@sigla/outcome/testing";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomeSizeInput } from "./OutcomeSizeInput";

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Fixture",
  questionName: "Question",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: 10,
});

const fixture = vi.hoisted(() => ({ ticket: undefined as unknown, release: () => {} }));

function mountTicket(): OutcomeOrderTicketController {
  const runtime = new OutcomeOrderTicketRuntime({
    identity: "fixture",
    writerReady: true,
    read: () => ({
      market,
      availableQuote: new BigNumber("100"),
      availableShares: { yes: new BigNumber(0), no: new BigNumber(0) },
      mids: {},
    }),
    executor: createFakeOutcomeOrderExecutor(),
  });
  fixture.release = runtime.activate();
  fixture.ticket = runtime.controller;
  return runtime.controller;
}

vi.mock("../OutcomeOrderTicketContext", () => ({
  useOutcomeOrderTicketContext: () => ({ ticket: fixture.ticket }),
}));

beforeEach(() => {
  seedOutcomeOrderDraft({ orderType: "limit", side: "buy", price: "0.5" });
});

afterEach(() => {
  cleanup();
  fixture.release();
});

function sizeValue(): string {
  return (screen.getByTestId("outcome-size-input") as HTMLInputElement).value;
}

describe("OutcomeSizeInput 百分比框", () => {
  it("Limit 买入 50%：按可用额 / 价格回填份额（100×0.5/0.5=100）", () => {
    mountTicket();
    render(<OutcomeSizeInput market={market} invalid={false} label="Shares" />);
    const percent = screen.getByTestId("outcome-size-percent-input");
    fireEvent.focus(percent);
    fireEvent.change(percent, { target: { value: "50" } });
    expect(sizeValue()).toBe("100");
  });

  it("非法百分比被拒：150 不改数量", () => {
    mountTicket();
    render(<OutcomeSizeInput market={market} invalid={false} label="Shares" />);
    const percent = screen.getByTestId("outcome-size-percent-input");
    fireEvent.focus(percent);
    fireEvent.change(percent, { target: { value: "150" } });
    expect(sizeValue()).toBe("");
  });

  it("清空百分比框清空数量；手改数量后百分比联动", () => {
    mountTicket();
    render(<OutcomeSizeInput market={market} invalid={false} label="Shares" />);
    const percent = screen.getByTestId("outcome-size-percent-input") as HTMLInputElement;
    fireEvent.focus(percent);
    fireEvent.change(percent, { target: { value: "50" } });
    fireEvent.change(percent, { target: { value: "" } });
    expect(sizeValue()).toBe("");
    fireEvent.blur(percent);
    fireEvent.change(screen.getByTestId("outcome-size-input"), { target: { value: "200" } });
    expect(percent.value).toBe("100");
  });
});

describe("OutcomeSizeInput 按键层拦小数点（SIGLA-1386）", () => {
  it("份额口径逐键 键入 19.9：点号被吞，得 199", () => {
    mountTicket();
    render(<OutcomeSizeInput market={market} invalid={false} label="Shares" />);
    const input = screen.getByTestId("outcome-size-input");
    fireEvent.change(input, { target: { value: "19" } });
    fireEvent.change(input, { target: { value: "19." } });
    expect(sizeValue()).toBe("19");
    // 点号被吞后受控值仍是 19，下一键 9 的 DOM 值即 199。
    fireEvent.change(input, { target: { value: "199" } });
    expect(sizeValue()).toBe("199");
  });
});
