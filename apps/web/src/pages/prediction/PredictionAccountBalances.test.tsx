// @vitest-environment jsdom
/**
 * PredictionAccountBalances —— 账户下拉那块余额的三条渲染判据。
 *
 * 值得渲染测的理由**不是覆盖率**，是这三条各自都能独立造成事故，且**都无法在 e2e 里抓**：
 * 确定性层的登录态由构建期 `DEV_AUTO_AUTH` 注入、没有 per-test 的未登录缝 ⇒ 「未登录整块不渲」
 * 这条在浏览器里根本造不出反例（ADR-0051 选层：能低层抓的 bug 不上高层）。
 *
 * 合计本身的口径（缺加数返 null、0 是真值）已由域层 `positionsSummary.test.ts` 钉死，此处不重复。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  PredictionAccountBalances,
  type PredictionAccountBalancesProps,
} from "./PredictionAccountBalances";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(cleanup);

const renderWithI18n = (node: ReactNode) => render(<I18nProvider i18n={i18n}>{node}</I18nProvider>);

/** 默认 = 已登录、数据齐、未打码。各用例只改它关心的那一维。 */
function renderBalances(overrides: Partial<PredictionAccountBalancesProps> = {}) {
  return renderWithI18n(
    <PredictionAccountBalances
      portfolio={new BigNumber("42.75")}
      cash={new BigNumber("18.25")}
      isSignedOut={false}
      isPending={false}
      hideBalances={false}
      {...overrides}
    />,
  );
}

describe("PredictionAccountBalances", () => {
  it("数据齐 → 两行金额都印出来", () => {
    renderBalances();
    expect(screen.getByText("$42.75")).toBeTruthy();
    expect(screen.getByText("$18.25")).toBeTruthy();
  });

  /*
   * 🔴 本条是 PRD D4 的唯一真判据：反例（把登录门去掉）必须红在「整块不存在」上。
   * 渲成两个 `—` 也算违规——那会告诉未登录用户「你的余额读不到」。
   */
  it("🔴 确信未登录 → 整块一个字都不渲（不是渲两个 `—`）", () => {
    const { container } = renderBalances({ isSignedOut: true });
    expect(screen.queryByTestId("prediction-account-balances")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("在途 → 渲骨架，不渲 `—`（「在查」≠「查不到」）", () => {
    renderBalances({ isPending: true, portfolio: null, cash: null });
    expect(screen.getByTestId("prediction-account-balances")).toBeTruthy();
    expect(screen.queryByText("—")).toBeNull();
  });

  it("落地后缺哪个数就哪一行渲 `—`（合计缺加数即无值）", () => {
    renderBalances({ portfolio: null });
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("$18.25")).toBeTruthy();
  });

  it("隐私眼睛开启 → 金额跟着打码", () => {
    renderBalances({ hideBalances: true });
    expect(screen.queryByText("$42.75")).toBeNull();
    expect(screen.getAllByText("••••••").length).toBe(2);
  });
});
