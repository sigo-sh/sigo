import { describe, expect, it } from "vitest";

import {
  computerUploadPath,
  computerUploadStagedPathOf,
  computerUploadStagingKey,
  computerUploadStagingPrefix,
  uploadFileName,
} from "./computerUploads";

describe("computerUploads · 文件名与路径", () => {
  it("只留最后一段；反斜杠也当分隔符；去控制字符", () => {
    expect(uploadFileName("trades.csv")).toBe("trades.csv");
    expect(uploadFileName("/tmp/secret/trades.csv")).toBe("trades.csv");
    expect(uploadFileName("C:\\Users\\me\\trades.csv")).toBe("trades.csv");
    expect(uploadFileName("bad\u0000name.csv")).toBe("badname.csv");
    expect(uploadFileName("  spaced.csv  ")).toBe("spaced.csv");
  });

  it("空名 / . / .. 回 null", () => {
    expect(uploadFileName("")).toBeNull();
    expect(uploadFileName("/")).toBeNull();
    expect(uploadFileName(".")).toBeNull();
    expect(uploadFileName("..")).toBeNull();
    expect(uploadFileName(".../")).toBeNull();
  });

  it("超长名字保留扩展名", () => {
    const name = `${"a".repeat(250)}.csv`;
    const cleaned = uploadFileName(name);
    expect(cleaned).not.toBeNull();
    expect(cleaned!.length).toBe(200);
    expect(cleaned!.endsWith(".csv")).toBe(true);
  });

  it("重名追加序号：扩展名前插入 -N，无扩展名直接追加", () => {
    expect(computerUploadPath("notes.csv")).toBe("/workspace/uploads/notes.csv");
    expect(computerUploadPath("notes.csv", 1)).toBe("/workspace/uploads/notes-1.csv");
    expect(computerUploadPath("notes.csv", 12)).toBe("/workspace/uploads/notes-12.csv");
    expect(computerUploadPath("notes", 3)).toBe("/workspace/uploads/notes-3");
    expect(computerUploadPath(".env", 1)).toBe("/workspace/uploads/.env-1");
  });

  it("R2 暂存键按所有者分前缀，路径编码进键", () => {
    expect(computerUploadStagingPrefix("owner-1")).toBe("upload-staging/owner-1/");
    const key = computerUploadStagingKey("owner-1", "upload-id", "/workspace/uploads/notes 1.csv");
    expect(key).toBe("upload-staging/owner-1/upload-id/%2Fworkspace%2Fuploads%2Fnotes%201.csv");
    expect(computerUploadStagedPathOf("owner-1", key)).toBe("/workspace/uploads/notes 1.csv");
    expect(computerUploadStagedPathOf("owner-2", key)).toBeNull();
    expect(computerUploadStagedPathOf("owner-1", "upload-staging/owner-1/upload-id")).toBeNull();
    expect(
      computerUploadStagedPathOf("owner-1", "upload-staging/owner-1/upload-id/%2Fetc%2Fpasswd"),
    ).toBeNull();
  });
});
