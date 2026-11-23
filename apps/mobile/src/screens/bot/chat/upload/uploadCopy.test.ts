// 云电脑 composer 上传的两件纯计算（SIGLA-2211）：大小展示串与「Uploaded to」那行。
import { describe, expect, it } from "vitest";

import { outboundWithUpload, uploadSizeLabel } from "./uploadCopy";

describe("uploadSizeLabel", () => {
  it("B / KB / MB 三档（与 web 同口径）", () => {
    expect(uploadSizeLabel(512)).toBe("512 B");
    expect(uploadSizeLabel(18 * 1024)).toBe("18 KB");
    expect(uploadSizeLabel(25 * 1024 * 1024)).toBe("25 MB");
    expect(uploadSizeLabel(1_234_567)).toBe("1.2 MB");
  });
});

describe("outboundWithUpload", () => {
  it("没有上传路径：原样发出", () => {
    expect(outboundWithUpload("hello", null)).toBe("hello");
  });

  it("有路径：正文后空一行追加「Uploaded to <path>」", () => {
    expect(outboundWithUpload("hello", "/workspace/uploads/a.csv")).toBe(
      "hello\n\nUploaded to /workspace/uploads/a.csv",
    );
  });

  it("没有正文：只剩那一行（仍能发出去）", () => {
    expect(outboundWithUpload("", "/workspace/uploads/a.csv")).toBe(
      "Uploaded to /workspace/uploads/a.csv",
    );
  });
});
