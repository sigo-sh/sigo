import { i18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import { accountSecurityMessages } from "./accountSecurityMessages";

describe("accountSecurityMessages", () => {
  it("发布后续断开清理旅程需要的稳定英文源串", () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");

    expect(i18n._(accountSecurityMessages.disconnectAndClear)).toBe("Disconnect and clear");
    expect(i18n._(accountSecurityMessages.clearLocalAgentKey)).toContain("local agent key");
    expect(i18n._(accountSecurityMessages.reauthorizationRequired)).toContain("authorize it again");
    expect(i18n._(accountSecurityMessages.noOnchainRevoke)).toContain("does not revoke");
    expect(i18n._(accountSecurityMessages.reauthorizationInvalidatesOldKey)).toBe(
      "Reauthorizing the same agent name will replace the old agent.",
    );
  });
});
