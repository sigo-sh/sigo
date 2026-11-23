import { describe, expect, it } from "vitest";

import {
  attachmentContractViolations,
  ConnectorAttachmentsSchema,
  hasArtifactAttachments,
} from "./connectorAttachments";

describe("connector 写 tool 附件契约（ADR-0300 §5）", () => {
  it("只认 artifactIds；路径 / 上传 / 附件类字段名一律违规；对方对象 id（fileId）不算", () => {
    expect(attachmentContractViolations(["title", "content", "artifactIds"])).toEqual([]);
    expect(
      attachmentContractViolations([
        "path",
        "filePath",
        "attachments",
        "images",
        "contentBase64",
        "text",
        "fileId",
        "spreadsheetFileId",
      ]),
    ).toEqual(["path", "filePath", "attachments", "images", "contentBase64"]);
  });

  it("artifactIds 是 1–10 个产物 id（uuid），不收路径", () => {
    const id = "6f1c2c1e-6c0a-4f5a-9a51-1c2b3c4d5e6f";
    expect(ConnectorAttachmentsSchema.safeParse([id]).success).toBe(true);
    expect(ConnectorAttachmentsSchema.safeParse(["/workspace/report.png"]).success).toBe(false);
    expect(ConnectorAttachmentsSchema.safeParse([]).success).toBe(false);
    expect(ConnectorAttachmentsSchema.safeParse(Array.from({ length: 11 }, () => id)).success).toBe(
      false,
    );
  });

  it("hasArtifactAttachments：artifactIds 非空才算带附件", () => {
    expect(hasArtifactAttachments({ artifactIds: ["a"] })).toBe(true);
    expect(hasArtifactAttachments({ artifactIds: [] })).toBe(false);
    expect(hasArtifactAttachments({ text: "hi" })).toBe(false);
    expect(hasArtifactAttachments(null)).toBe(false);
  });
});
