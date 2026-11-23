// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { JoinInviteView } from "@sigla/referrals";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { JoinInviteCard } from "./JoinInviteCard";

afterEach(cleanup);

function renderCard(
  view: JoinInviteView,
  extra: Partial<Parameters<typeof JoinInviteCard>[0]> = {},
): { readonly onAccept: () => void } {
  const onAccept = vi.fn();
  render(
    <JoinInviteCard
      code="ABC"
      view={view}
      discountPercent={undefined}
      isPending={false}
      error={undefined}
      onAccept={onAccept}
      {...extra}
    />,
  );
  return { onAccept };
}

describe("JoinInviteCard 五态", () => {
  it("未登录：提示连接钱包，Accept 可点（点击由 run() 拉起登录门）", () => {
    const { onAccept } = renderCard({ kind: "signedOut" });
    expect(screen.getByTestId("join-signed-out")).toBeTruthy();
    fireEvent.click(screen.getByTestId("join-accept"));
    expect(onAccept).toHaveBeenCalledOnce();
  });

  it("需 Enable Trading：提示授权，Accept 可点", () => {
    renderCard({ kind: "needsEnableTrading" });
    expect(screen.getByTestId("join-needs-enable-trading")).toBeTruthy();
    expect((screen.getByTestId("join-accept") as HTMLButtonElement).disabled).toBe(false);
  });

  it("已绑定：展示所用 code，无 Accept", () => {
    renderCard({ kind: "bound", code: "OLD" });
    expect(screen.getByTestId("join-bound").textContent).toContain("OLD");
    expect(screen.queryByTestId("join-accept")).toBeNull();
  });

  it("受限（cumVlm>$10k）：无 Accept", () => {
    renderCard({ kind: "volumeLocked" });
    expect(screen.getByTestId("join-locked")).toBeTruthy();
    expect(screen.queryByTestId("join-accept")).toBeNull();
  });

  it("可接受：展示 code，点 Accept 触发", () => {
    const { onAccept } = renderCard({ kind: "acceptable" });
    expect(screen.getByTestId("join-code").textContent).toBe("ABC");
    fireEvent.click(screen.getByTestId("join-accept"));
    expect(onAccept).toHaveBeenCalledOnce();
  });

  it("读模型加载中：Accept 禁用", () => {
    renderCard({ kind: "loading" });
    expect((screen.getByTestId("join-accept") as HTMLButtonElement).disabled).toBe(true);
  });

  it("code 非法：只提示无效链接", () => {
    renderCard({ kind: "invalidCode" }, { code: undefined });
    expect(screen.getByTestId("join-invalid-code")).toBeTruthy();
    expect(screen.queryByTestId("join-accept")).toBeNull();
  });
});

describe("折扣展示", () => {
  it("有 benefits 才展示数字", () => {
    renderCard({ kind: "acceptable" }, { discountPercent: new BigNumber(4) });
    expect(screen.getByTestId("join-discount").textContent).toContain("4%");
  });
  it("拿不到不展示", () => {
    renderCard({ kind: "acceptable" });
    expect(screen.queryByTestId("join-discount")).toBeNull();
  });
});

describe("HL 三条错误串各自独立文案", () => {
  const cases = [
    ["Cannot self-refer", "You cannot use your own referral code."],
    ["Referrer already set", "A referral code is already set for this account."],
    ["Referral code not registered", "This referral code is not registered."],
  ] as const;
  it.each(cases)("%s", (error, message) => {
    renderCard({ kind: "acceptable" }, { error });
    expect(screen.getByTestId("join-error").textContent).toBe(message);
  });
  it("未知错误原文透传", () => {
    renderCard({ kind: "acceptable" }, { error: "Weird HL failure" });
    expect(screen.getByTestId("join-error").textContent).toBe("Weird HL failure");
  });
});
