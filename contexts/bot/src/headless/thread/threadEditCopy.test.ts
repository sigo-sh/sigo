import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import { threadEditErrorMessage, threadRemoveErrorMessage } from "./threadEditCopy";

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

describe("threadEditErrorMessage", () => {
  it("按拒收码给文案，未知码回通用失败", () => {
    expect(threadEditErrorMessage(i18n, "edit_window_closed")).toBe(
      "Messages can only be edited in the first 15 minutes.",
    );
    expect(threadEditErrorMessage(i18n, "already_removed")).toBe(
      "This message was already unsent.",
    );
    expect(threadEditErrorMessage(i18n, "not_own_message")).toBe(
      "You can only edit your own messages.",
    );
    expect(threadEditErrorMessage(i18n, "message_not_found")).toBe(
      "This message is no longer available.",
    );
    expect(threadEditErrorMessage(i18n, "unknown")).toBe("Couldn’t save. Try again.");
  });
});

describe("threadRemoveErrorMessage", () => {
  it("按拒收码给文案，未知码回通用失败", () => {
    expect(threadRemoveErrorMessage(i18n, "already_removed")).toBe(
      "This message was already unsent.",
    );
    expect(threadRemoveErrorMessage(i18n, "not_own_message")).toBe(
      "You can only unsend your own messages.",
    );
    expect(threadRemoveErrorMessage(i18n, "message_not_found")).toBe(
      "This message is no longer available.",
    );
    expect(threadRemoveErrorMessage(i18n, "unknown")).toBe(
      "Couldn’t unsend the message. Try again.",
    );
  });
});
