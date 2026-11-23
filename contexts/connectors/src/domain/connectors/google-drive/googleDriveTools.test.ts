import { describe, expect, it } from "vitest";

import { decodeDriveRequestFilesCard } from "./driveCards";
import {
  AppendRowsInputSchema,
  cellTexts,
  driveFileKindOf,
  quoteSheetName,
  UpdateRangeInputSchema,
} from "./googleDriveTools";

describe("google_drive tool 契约（SIGLA-2401）", () => {
  it("表名在 A1 里一律加单引号，内部单引号写两遍", () => {
    expect(quoteSheetName("Trades")).toBe("'Trades'");
    expect(quoteSheetName("Bob's log")).toBe("'Bob''s log'");
    expect(quoteSheetName("2026 交易")).toBe("'2026 交易'");
  });

  it("文件类型只认 Docs / Sheets，其余 other", () => {
    expect(driveFileKindOf("application/vnd.google-apps.document")).toBe("doc");
    expect(driveFileKindOf("application/vnd.google-apps.spreadsheet")).toBe("sheet");
    expect(driveFileKindOf("application/pdf")).toBe("other");
  });

  it("单元格只收字符串 / 有限数字 / 布尔；行列有上限；范围不许换行", () => {
    const ok = AppendRowsInputSchema.safeParse({
      fileId: "1TradeLogSheetAAAAAAAAAAAAAAAA",
      rows: [["2026-11-15", 0.1, true]],
    });
    expect(ok.success).toBe(true);
    expect(
      AppendRowsInputSchema.safeParse({
        fileId: "1TradeLogSheetAAAAAAAAAAAAAAAA",
        rows: [[{ formula: "=1" }]],
      }).success,
    ).toBe(false);
    expect(
      AppendRowsInputSchema.safeParse({
        fileId: "1TradeLogSheetAAAAAAAAAAAAAAAA",
        rows: Array.from({ length: 101 }, () => ["x"]),
      }).success,
    ).toBe(false);
    expect(
      UpdateRangeInputSchema.safeParse({
        fileId: "1TradeLogSheetAAAAAAAAAAAAAAAA",
        range: "A1\nB2",
        values: [["x"]],
      }).success,
    ).toBe(false);
    expect(
      AppendRowsInputSchema.safeParse({ fileId: "../etc/passwd", rows: [["x"]] }).success,
    ).toBe(false);
  });

  it("惰性检查的写入文本：只取非空字符串单元格", () => {
    expect(cellTexts([["a", 1, "", true], ["https://x.example"]])).toEqual([
      "a",
      "https://x.example",
    ]);
    expect(cellTexts("nope")).toEqual([]);
  });

  it("「去选文件」卡：只认 Drive 的连接 id / 别名形状，坏形状 → null", () => {
    const card = {
      connectionId: "0193a1b2-0000-7000-8000-000000000001",
      connectorId: "google_drive",
      title: "Google Drive",
      alias: "trader",
    };
    expect(decodeDriveRequestFilesCard(card)).toEqual({
      kind: "google_drive.request_files",
      ...card,
    });
    expect(decodeDriveRequestFilesCard({ ...card, connectorId: "notion" })).toBeNull();
    expect(decodeDriveRequestFilesCard({ ...card, alias: "<script>" })).toBeNull();
  });
});
