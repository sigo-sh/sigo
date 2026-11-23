// @vitest-environment jsdom
// 群处置通知 / 群设置文案 hook（SIG-159 两壳合一）的 en-US 源文案断言。
import type { ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useNoticeReason, useNoticeReasonTitle } from "./groupNoticeFormat";
import { useAgoLabel, useDurationLabel, useReasonLabel, useRoleLabel } from "./groupSettingsLabels";

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

function wrapper({ children }: { children: ReactNode }) {
  return <I18nProvider i18n={i18n}>{children}</I18nProvider>;
}

function hook<T>(use: () => T): T {
  return renderHook(use, { wrapper }).result.current;
}

describe("groupNoticeFormat", () => {
  it("句中原因小写、独立行首字母大写；未知类别兜底 other", () => {
    expect(hook(() => useNoticeReason("spam"))).toBe("spam");
    expect(hook(() => useNoticeReason("illegal"))).toBe("illegal content");
    expect(hook(() => useNoticeReason("automod"))).toBe("automated moderation");
    expect(hook(() => useNoticeReason("unknown"))).toBe("other");
    expect(hook(() => useNoticeReasonTitle("impersonation"))).toBe("Impersonation");
    expect(hook(() => useNoticeReasonTitle("unknown"))).toBe("Other");
  });
});

describe("groupSettingsLabels", () => {
  it("处置 / 举报原因照稿 6 个 + 兜底", () => {
    const label = hook(useReasonLabel);
    expect(label("scam")).toBe("Scam or fraud");
    expect(label("impersonation")).toBe("Impersonation or fake account");
    expect(label("unknown")).toBe("Something else");
  });

  it("时长档：0 = Off，整天 / 整时 / 整分取最大单位，单复数分开", () => {
    const label = hook(useDurationLabel);
    expect(label(0)).toBe("Off");
    expect(label(86_400)).toBe("1 day");
    expect(label(7 * 86_400)).toBe("7 days");
    expect(label(3_600)).toBe("1 hour");
    expect(label(2 * 3_600)).toBe("2 hours");
    expect(label(60)).toBe("1 minute");
    expect(label(10 * 60)).toBe("10 minutes");
    expect(label(45)).toBe("45 seconds");
  });

  it("角色标签", () => {
    const label = hook(useRoleLabel);
    expect(label("owner")).toBe("Owner");
    expect(label("admin")).toBe("Admin");
    expect(label("moderator")).toBe("Moderator");
    expect(label("member")).toBe("Member");
  });

  it("相对时刻：just now / Nm ago / Nh ago / 超一天写日期；非法串为空", () => {
    const now = Date.parse("2026-11-12T12:00:00.000Z");
    const ago = hook(() => useAgoLabel(now));
    expect(ago("2026-11-12T11:59:30.000Z")).toBe("just now");
    expect(ago("2026-11-12T11:57:00.000Z")).toBe("3m ago");
    expect(ago("2026-11-12T10:00:00.000Z")).toBe("2h ago");
    expect(ago("2026-11-10T12:00:00.000Z")).toBe("Nov 10");
    expect(ago("not a date")).toBe("");
  });
});
