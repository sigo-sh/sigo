import { describe, expect, it } from "vitest";

import { gmailEditedFields, type GmailApprovalCard } from "./gmailApprovalModel";

const CARD = {
  email: {
    to: ["desk@broker.example"],
    cc: [],
    bcc: [],
    subject: "Hedge",
    body: "Please hedge.",
    attachments: [],
  },
  editableFields: ["to", "cc", "bcc", "subject", "body"],
} as unknown as GmailApprovalCard;

const UNCHANGED = {
  to: "desk@broker.example",
  cc: "",
  bcc: "",
  subject: "Hedge",
  body: "Please hedge.",
};

describe("gmailEditedFields", () => {
  it("没改回 undefined", () => {
    expect(gmailEditedFields(CARD, UNCHANGED)).toBeUndefined();
  });

  it("只回改过的字段；地址按逗号 / 空白拆", () => {
    expect(
      gmailEditedFields(CARD, {
        ...UNCHANGED,
        to: "a@x.io, b@x.io",
        cc: " c@x.io ",
        body: "Changed",
      }),
    ).toEqual({ to: ["a@x.io", "b@x.io"], cc: ["c@x.io"], body: "Changed" });
  });

  it("卡不给改的字段不回", () => {
    expect(
      gmailEditedFields({ ...CARD, editableFields: [] }, { ...UNCHANGED, subject: "Changed" }),
    ).toBeUndefined();
  });
});
