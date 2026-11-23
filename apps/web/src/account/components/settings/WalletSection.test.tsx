import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

const disconnectAndClearLocalAgent = vi.fn().mockResolvedValue(undefined);
let canClearLocalAgent = false;

vi.mock("@/platform/auth", () => ({
  useHyperliquidAuth: () => ({
    state: {
      kind: "Ready",
      masterAddress: asAddress("0x1111111111111111111111111111111111111111"),
      agentAddress: asAddress("0x2222222222222222222222222222222222222222"),
    },
    canClearLocalAgent,
    disconnectAndClearLocalAgent,
  }),
}));

const { WalletSection } = await import("./WalletSection");

function renderWalletSection() {
  return render(<WalletSection />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider i18n={i18n}>{children}</I18nProvider>
    ),
  });
}

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
  canClearLocalAgent = false;
  disconnectAndClearLocalAgent.mockClear();
});

describe("WalletSection — 断开并清除本地 agent", () => {
  it("邮箱腿不显示本地 agent 清除入口", () => {
    renderWalletSection();

    expect(screen.queryByRole("button", { name: "Disconnect and clear" })).toBeNull();
  });

  it("外部腿确认安全语义后执行清除命令", async () => {
    canClearLocalAgent = true;
    renderWalletSection();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect and clear" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("destroys the local agent key saved in this browser");
    expect(dialog.textContent).toContain("generate a new agent");
    expect(dialog.textContent).toContain("authorize it again");
    expect(dialog.textContent).toContain("does not revoke the current agent on Hyperliquid");
    expect(dialog.textContent).toContain("replace the old agent");

    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect and clear" }));

    await waitFor(() => expect(disconnectAndClearLocalAgent).toHaveBeenCalledTimes(1));
  });
});
