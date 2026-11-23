import { describe, expect, it } from "vitest";

import { createToolRegistry } from "@sigla/agent-tooling";

import { EXECUTION_TARGET_REGISTRY_OPTIONS } from "../../../testing/registryOptions";
import { countLines } from "./computerExec";
import {
  applyTextEdit,
  buildEditFileResult,
  buildReadFilePage,
  buildReadFileResult,
  buildWriteFileResult,
  byteLengthOf,
  COMPUTER_EDIT_FILE_TOOL,
  COMPUTER_READ_DEFAULT_LINES,
  COMPUTER_READ_FILE_TOOL,
  COMPUTER_WORKSPACE_LIMIT_BYTES,
  COMPUTER_WRITE_FILE_TOOL,
  ComputerEditFileInputSchema,
  ComputerReadFileInputSchema,
  ComputerWriteFileInputSchema,
  exceedsWorkspaceLimit,
  resolveWorkspacePath,
} from "./computerFiles";
import { COMPUTER_TOOL_PACK } from "./computerToolPack";

const NOW = new Date("2026-11-10T00:00:00.000Z");
const NONCE = "n1";
const WRAPPED = (text: string) =>
  `<<<untrusted_content id="${NONCE}">>>\n${text}\n<<<end_untrusted_content id="${NONCE}">>>`;

describe("工具名与入参契约", () => {
  it("三个工具名带 computer__ 前缀；read 缺省 2,000 行、limit 上限 2,000", () => {
    expect([COMPUTER_READ_FILE_TOOL, COMPUTER_WRITE_FILE_TOOL, COMPUTER_EDIT_FILE_TOOL]).toEqual([
      "computer__read_file",
      "computer__write_file",
      "computer__edit_file",
    ]);
    expect(COMPUTER_READ_DEFAULT_LINES).toBe(2_000);
    expect(ComputerReadFileInputSchema.safeParse({ path: "/workspace/a.md" }).success).toBe(true);
    expect(
      ComputerReadFileInputSchema.safeParse({ path: "/workspace/a.md", limit: 2_001 }).success,
    ).toBe(false);
    expect(
      ComputerReadFileInputSchema.safeParse({ path: "/workspace/a.md", offset: 0 }).success,
    ).toBe(false);
  });

  it("write_file 必带 content（可空）；edit_file 必带 oldText 且非空", () => {
    expect(ComputerWriteFileInputSchema.safeParse({ path: "a.py", content: "" }).success).toBe(
      true,
    );
    expect(ComputerWriteFileInputSchema.safeParse({ path: "a.py" }).success).toBe(false);
    expect(
      ComputerEditFileInputSchema.safeParse({ path: "a.py", oldText: "x", newText: "y" }).success,
    ).toBe(true);
    expect(
      ComputerEditFileInputSchema.safeParse({ path: "a.py", oldText: "", newText: "y" }).success,
    ).toBe(false);
  });
});

describe("resolveWorkspacePath", () => {
  it("相对路径相对 bot 目录、绝对路径原样；规范化后须在 /workspace 下", () => {
    expect(resolveWorkspacePath("notes/funding.md", "bot-1")).toBe(
      "/workspace/bot-1/notes/funding.md",
    );
    expect(resolveWorkspacePath("./a/../b.py", "bot-1")).toBe("/workspace/bot-1/b.py");
    expect(resolveWorkspacePath("/workspace/x/y.txt", "bot-1")).toBe("/workspace/x/y.txt");
    expect(resolveWorkspacePath("/workspace", "bot-1")).toBe("/workspace");
    expect(resolveWorkspacePath("../../etc/passwd", "bot-1")).toBeNull();
    expect(resolveWorkspacePath("/etc/passwd", "bot-1")).toBeNull();
    expect(resolveWorkspacePath("a\0b", "bot-1")).toBeNull();
  });
});

describe("buildReadFilePage", () => {
  it("带行号（右对齐 6 位 + tab），读完整个文件不给 nextOffset", () => {
    const page = buildReadFilePage({
      firstLine: 1,
      lines: ["alpha", "beta", "gamma"],
      totalLines: 3,
      sizeBytes: 16,
    });
    expect(page.text).toBe("1\talpha\n2\tbeta\n3\tgamma");
    expect(page.shownLines).toBe(3);
    expect(page.nextOffset).toBeUndefined();
    expect(page.truncated).toBeUndefined();
  });

  it("从 offset 起读、一页没读完文件 → nextOffset 指向下一行；行号跟着 offset", () => {
    const page = buildReadFilePage({
      firstLine: 41,
      lines: ["a", "b"],
      totalLines: 100,
      sizeBytes: 400,
    });
    expect(page.text).toBe("41\ta\n42\tb");
    expect(page.nextOffset).toBe(43);
    expect(page.truncated).toBeUndefined();
  });

  it("超过 16,000 字符按整行截断，给 truncated 与下一个 offset", () => {
    const line = "x".repeat(120);
    const lines = Array.from({ length: 200 }, () => line);
    const page = buildReadFilePage({ firstLine: 1, lines, totalLines: 200, sizeBytes: 24_000 });
    expect(new TextEncoder().encode(page.text).length).toBeLessThanOrEqual(16_000);
    expect(page.shownLines).toBeGreaterThan(0);
    expect(page.shownLines).toBeLessThan(200);
    expect(page.nextOffset).toBe(page.shownLines + 1);
    expect(page.truncated).toMatchObject({
      shownLines: page.shownLines,
      totalLines: 200,
    });
    expect(page.truncated!.totalChars).toBeGreaterThanOrEqual(page.truncated!.shownChars);
  });

  it("单行就超上限：硬切开头，下一页从它的下一行起", () => {
    const page = buildReadFilePage({
      firstLine: 1,
      lines: ["y".repeat(20_000), "second"],
      totalLines: 2,
      sizeBytes: 20_008,
    });
    expect(page.shownLines).toBe(1);
    expect(page.nextOffset).toBe(2);
    expect(page.truncated).not.toBeUndefined();
  });

  it("空页（offset 超出文件末尾）：不报错、没有 nextOffset", () => {
    const page = buildReadFilePage({ firstLine: 9, lines: [], totalLines: 3, sizeBytes: 10 });
    expect(page.text).toBe("");
    expect(page.shownLines).toBe(0);
    expect(page.nextOffset).toBeUndefined();
  });
});

describe("applyTextEdit", () => {
  const source = "a\nb\nc\nb\n";

  it("唯一命中即替换；可删成空串", () => {
    expect(applyTextEdit("const x = 1;\n", "x = 1", "x = 2", false)).toEqual({
      ok: true,
      content: "const x = 2;\n",
      replacements: 1,
    });
    expect(applyTextEdit("a\nb\n", "a\n", "", false)).toEqual({
      ok: true,
      content: "b\n",
      replacements: 1,
    });
  });

  it("没出现、或出现多次且没给 replaceAll → 失败（调用方回 edit_conflict）", () => {
    expect(applyTextEdit(source, "zzz", "q", false)).toEqual({ ok: false });
    expect(applyTextEdit(source, "b", "q", false)).toEqual({ ok: false });
  });

  it("replaceAll 替换全部；newText 里含 oldText 不会二次替换", () => {
    expect(applyTextEdit(source, "b", "B", true)).toEqual({
      ok: true,
      content: "a\nB\nc\nB\n",
      replacements: 2,
    });
    expect(applyTextEdit("xy", "x", "xx", false)).toEqual({
      ok: true,
      content: "xxy",
      replacements: 1,
    });
  });
});

describe("exceedsWorkspaceLimit", () => {
  it("现有用量 − 被覆盖大小 + 新内容 > 5 GB 才算超", () => {
    const full = COMPUTER_WORKSPACE_LIMIT_BYTES;
    expect(exceedsWorkspaceLimit({ usedBytes: full, replacedBytes: 10, newBytes: 10 })).toBe(false);
    expect(exceedsWorkspaceLimit({ usedBytes: full, replacedBytes: 10, newBytes: 11 })).toBe(true);
    expect(exceedsWorkspaceLimit({ usedBytes: 0, replacedBytes: 0, newBytes: full + 1 })).toBe(
      true,
    );
  });

  it("byteLengthOf 按 UTF-8 算（sizeBytes 口径）", () => {
    expect(byteLengthOf("abc")).toBe(3);
    expect(byteLengthOf("云电脑")).toBe(9);
  });
});

describe("结果外壳（nonce 包装 / 错误码 / 二进制）", () => {
  it("read_file 文本：路径与内容都 nonce 包装，带行号与下一页", () => {
    const result = buildReadFileResult(
      {
        kind: "text",
        page: { firstLine: 1, lines: ["alpha"], totalLines: 5, sizeBytes: 40 },
        environment: { rebuilt: true, reason: "image_changed" },
      },
      { path: "/workspace/bot-1/a.txt", now: NOW, nonce: NONCE },
    );
    expect(result).toMatchObject({
      asOf: NOW.toISOString(),
      path: WRAPPED("/workspace/bot-1/a.txt"),
      offset: 1,
      totalLines: 5,
      content: WRAPPED("1\talpha"),
      nextOffset: 2,
      cards: [],
      environment: { rebuilt: true, reason: "image_changed" },
    });
  });

  it("read_file 二进制：只回 binary / sizeBytes / mime", () => {
    const result = buildReadFileResult(
      { kind: "binary", path: "/workspace/bot-1/a.png", sizeBytes: 2048, mime: "image/png" },
      { path: "/workspace/bot-1/a.png", now: NOW, nonce: NONCE },
    );
    expect(result).toMatchObject({ binary: true, sizeBytes: 2048, mime: "image/png" });
    expect("content" in result).toBe(false);
  });

  it("失败：封闭错误码 + 可选的具体文案（目录 / 太大）", () => {
    const notFound = buildReadFileResult(
      { kind: "failed", code: "path_not_found" },
      { path: "/workspace/bot-1/none.md", now: NOW, nonce: NONCE },
    );
    expect(notFound).toMatchObject({ error: "path_not_found" });
    const folder = buildReadFileResult(
      { kind: "failed", code: "invalid_input", message: "That path is a folder, not a file." },
      { path: "/workspace/bot-1", now: NOW, nonce: NONCE },
    );
    expect(folder).toMatchObject({
      error: "invalid_input",
      message: "That path is a folder, not a file.",
    });
  });

  it("write_file / edit_file：路径包装、sizeBytes、replacements", () => {
    expect(
      buildWriteFileResult(
        { kind: "written", path: "/workspace/bot-1/a.py", sizeBytes: 12, overwritten: false },
        { now: NOW, nonce: NONCE },
      ),
    ).toMatchObject({ path: WRAPPED("/workspace/bot-1/a.py"), sizeBytes: 12, cards: [] });
    // 覆盖写：多一个 `overwritten: true`（卡上显示 Updated）；新建不出现该字段。
    expect(
      buildWriteFileResult(
        { kind: "written", path: "/workspace/bot-1/a.py", sizeBytes: 12, overwritten: true },
        { now: NOW, nonce: NONCE },
      ),
    ).toMatchObject({ overwritten: true });
    expect(
      buildWriteFileResult(
        { kind: "written", path: "/workspace/bot-1/a.py", sizeBytes: 12, overwritten: false },
        { now: NOW, nonce: NONCE },
      ),
    ).not.toHaveProperty("overwritten");
    expect(
      buildEditFileResult(
        {
          kind: "edited",
          path: "/workspace/bot-1/a.py",
          sizeBytes: 13,
          replacements: 2,
          environment: { rebuilt: true, reason: "reset" },
        },
        { now: NOW, nonce: NONCE },
      ),
    ).toMatchObject({
      path: WRAPPED("/workspace/bot-1/a.py"),
      sizeBytes: 13,
      replacements: 2,
      environment: { rebuilt: true, reason: "reset" },
    });
    expect(
      buildEditFileResult({ kind: "failed", code: "edit_conflict" }, { now: NOW, nonce: NONCE }),
    ).toMatchObject({ error: "edit_conflict" });
  });
});

describe("computer 包的事实表", () => {
  it("read_file = read（可重跑），write_file / edit_file = unattended（不建审批）；全部只给 user、恒污染", () => {
    const registry = createToolRegistry([COMPUTER_TOOL_PACK], EXECUTION_TARGET_REGISTRY_OPTIONS);
    expect(registry.mustContract(COMPUTER_READ_FILE_TOOL).facts).toMatchObject({
      layer: "execution",
      effect: "read",
      exposure: "deferred",
      sources: ["user"],
      taintSource: { kind: "computer" },
    });
    expect(registry.recovery(COMPUTER_READ_FILE_TOOL)).toBe("rerun");
    for (const tool of [COMPUTER_WRITE_FILE_TOOL, COMPUTER_EDIT_FILE_TOOL]) {
      expect(registry.mustContract(tool).facts).toMatchObject({
        layer: "execution",
        effect: "unattended",
        sources: ["user"],
        taintSource: { kind: "computer" },
      });
      expect(registry.recovery(tool)).toBe("report");
      expect(registry.approvalKind(tool)).toBeNull();
    }
  });
});

describe("行数口径", () => {
  it("countLines 与读文件的行号口径一致（末行无换行也算一行）", () => {
    expect(countLines("a\nb\n")).toBe(2);
    expect(countLines("a\nb")).toBe(2);
    expect(countLines("")).toBe(0);
  });
});
