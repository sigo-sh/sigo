// @vitest-environment jsdom
/**
 * 退出结果提示（SIGLA-1710，ADR-0207 §6）：本机清理失败与远端未确认分别说清；撤销请求送到手机也只说「本机已退出、交易授权
 * 待撤销」，不说设备已移除。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { renderHook } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PairedLogoutResult } from "@/platform/auth/paired-phone/pairedLogout";
import { PairedLogoutIncompleteError } from "@/platform/auth/paired-phone/pairedLogoutError";

import { usePairedLogoutFeedback } from "./usePairedLogoutFeedback";

const toast = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast }));

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});
beforeEach(() => {
  toast.warning.mockReset();
  toast.error.mockReset();
});

function report(result: PairedLogoutResult) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider i18n={i18n}>{children}</I18nProvider>
  );
  const { result: hook } = renderHook(() => usePairedLogoutFeedback(), { wrapper });
  hook.current(new PairedLogoutIncompleteError(result));
}

const done = { localCleared: true, sessionEnded: true, tradingKey: "none" } as const;

describe("usePairedLogoutFeedback", () => {
  it("撤销请求已送到手机：本机已退出，交易授权待撤销", () => {
    report({ ...done, tradingKey: "pending" });
    expect(toast.warning).toHaveBeenCalledWith("Logged out on this computer", {
      description: expect.stringContaining(
        "Trading access for this computer is waiting to be revoked.",
      ),
    });
  });

  it("撤销请求没送到手机、server 会话没结束：分别说明", () => {
    report({ ...done, sessionEnded: false, tradingKey: "unrequested" });
    const description = String(toast.warning.mock.calls[0]?.[1]?.description);
    expect(description).toContain("couldn’t reach your phone");
    expect(description).toContain("couldn’t end this login on the server");
  });

  it("本机清理失败：报错并请再退一次，与远端结果分开", () => {
    report({ ...done, localCleared: false, tradingKey: "pending" });
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Couldn’t finish logging out on this computer", {
      description: expect.stringMatching(
        /couldn’t be removed from this browser[\s\S]*waiting to be revoked/,
      ),
    });
  });

  it("别的错误原样抛出", () => {
    expect(() => {
      const wrapper = ({ children }: { children: ReactNode }) => (
        <I18nProvider i18n={i18n}>{children}</I18nProvider>
      );
      const { result } = renderHook(() => usePairedLogoutFeedback(), { wrapper });
      result.current(new Error("boom"));
    }).toThrow("boom");
  });
});
