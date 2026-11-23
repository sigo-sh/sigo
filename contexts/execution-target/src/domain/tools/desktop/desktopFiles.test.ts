import { describe, expect, it } from "vitest";
import { z } from "zod";

import { desktopActionHash } from "./desktopActions";
import {
  copyToComputerAction,
  decodeDesktopFileCopy,
  decodeDesktopFileCopyRead,
  decodeDesktopFileListing,
  decodeDesktopFileParams,
  decodeDesktopFileRead,
  decodeDesktopFileWrite,
  DESKTOP_COPY_MAX_BYTES,
  DESKTOP_LIST_MAX_ENTRIES,
  DESKTOP_WRITE_MAX_BYTES,
  DESKTOP_WRITE_PREVIEW_CHARS,
  DesktopCopyToComputerInputSchema,
  desktopCopyToComputerOutput,
  DesktopListFilesInputSchema,
  desktopListFilesOutput,
  DesktopReadFileInputSchema,
  desktopReadFileOutput,
  desktopWriteBytes,
  DesktopWriteFileInputSchema,
  desktopWriteFileOutput,
  desktopWritePreview,
  listFilesAction,
  readFileAction,
  writeFileAction,
} from "./desktopFiles";

const node = { nodeId: "n1", name: "MacBook Pro" };
const base = { nodeId: "n1", toolCallId: "call-1" };
const asOf = "2026-11-11T00:00:00.000Z";

describe("desktop 文件三件入参（SIGLA-2254，规格 §3.1 / §5.3）", () => {
  it("路径须为绝对路径或 ~/ 开头，不许 NUL", () => {
    expect(DesktopListFilesInputSchema.safeParse({ dir: "~" }).success).toBe(true);
    expect(DesktopListFilesInputSchema.safeParse({ dir: "~/Documents" }).success).toBe(true);
    expect(DesktopListFilesInputSchema.safeParse({ dir: "/Users/a" }).success).toBe(true);
    expect(DesktopListFilesInputSchema.safeParse({ dir: "Documents" }).success).toBe(false);
    expect(DesktopListFilesInputSchema.safeParse({ dir: "~root/x" }).success).toBe(false);
    expect(DesktopReadFileInputSchema.safeParse({ path: "/a\0b" }).success).toBe(false);
  });

  it("tool schema 的 pattern 不带反斜杠转义（DeepSeek 拒收 `\\/`、`\\0`，整个请求 400）", () => {
    for (const schema of [
      DesktopListFilesInputSchema,
      DesktopReadFileInputSchema,
      DesktopWriteFileInputSchema,
    ]) {
      const json = z.toJSONSchema(schema) as { properties: Record<string, { pattern?: string }> };
      const patterns = Object.values(json.properties).flatMap((property) =>
        property.pattern === undefined ? [] : [property.pattern],
      );
      expect(patterns).toEqual(["^([/]|~[/]|~$)"]);
    }
  });

  it("read：limit 至多 2,000 行；offset 从 1 起", () => {
    expect(DesktopReadFileInputSchema.safeParse({ path: "/a", limit: 2_000 }).success).toBe(true);
    expect(DesktopReadFileInputSchema.safeParse({ path: "/a", limit: 2_001 }).success).toBe(false);
    expect(DesktopReadFileInputSchema.safeParse({ path: "/a", offset: 0 }).success).toBe(false);
  });

  it("write：内容按 UTF-8 字节算 1 MB（多字节字符字数不到上限也会超）", () => {
    expect(DesktopWriteFileInputSchema.safeParse({ path: "/a", content: "" }).success).toBe(true);
    const wide = "中".repeat(400_000);
    expect(DesktopWriteFileInputSchema.safeParse({ path: "/a", content: wide }).success).toBe(true);
    expect(desktopWriteBytes(wide)).toBeGreaterThan(DESKTOP_WRITE_MAX_BYTES);
  });

  it("copy_to_computer：只要路径（绝对路径或 ~/），与文件三件同一套路径闸", () => {
    expect(
      DesktopCopyToComputerInputSchema.safeParse({ path: "~/Downloads/trades.csv" }).success,
    ).toBe(true);
    expect(DesktopCopyToComputerInputSchema.safeParse({ path: "/tmp/a.pdf" }).success).toBe(true);
    expect(DesktopCopyToComputerInputSchema.safeParse({ path: "Downloads/a.csv" }).success).toBe(
      false,
    );
    expect(DesktopCopyToComputerInputSchema.safeParse({ path: "/a", extra: "x" }).success).toBe(
      false,
    );
    const json = z.toJSONSchema(DesktopCopyToComputerInputSchema) as {
      properties: Record<string, { pattern?: string }>;
    };
    expect(json.properties["path"]?.pattern).toBe("^([/]|~[/]|~$)");
  });
});

describe("文件动作的 actionHash 与执行器复验（规格 §3.1）", () => {
  it("构造器与复验互逆；缺省值写全为 null", () => {
    const list = listFilesAction({ dir: "~/a", ...base });
    expect(list.params).toEqual({ dir: "~/a", glob: null });
    expect(decodeDesktopFileParams(list.category, list.params)).toEqual({
      category: "list_files",
      dir: "~/a",
      glob: null,
    });
    const read = readFileAction({ path: "/x", offset: 10, ...base });
    expect(decodeDesktopFileParams(read.category, read.params)).toEqual({
      category: "read_file",
      path: "/x",
      offset: 10,
      limit: null,
    });
    const write = writeFileAction({ path: "/x", content: "hi", ...base });
    expect(decodeDesktopFileParams(write.category, write.params)).toEqual({
      category: "write_file",
      path: "/x",
      content: "hi",
    });
    const copy = copyToComputerAction({ path: "~/a.csv", ...base });
    expect(copy.params).toEqual({ path: "~/a.csv" });
    expect(decodeDesktopFileParams(copy.category, copy.params)).toEqual({
      category: "copy_to_computer",
      path: "~/a.csv",
    });
  });

  it("任一参数变（含写入内容 / 节点 / 工具调用）哈希就变", async () => {
    const hash = (input: Parameters<typeof writeFileAction>[0]) =>
      desktopActionHash(writeFileAction(input));
    const original = await hash({ path: "/x", content: "a", ...base });
    expect(await hash({ path: "/x", content: "a", ...base })).toBe(original);
    expect(await hash({ path: "/x", content: "b", ...base })).not.toBe(original);
    expect(await hash({ path: "/y", content: "a", ...base })).not.toBe(original);
    expect(await hash({ path: "/x", content: "a", ...base, nodeId: "n2" })).not.toBe(original);
    expect(await hash({ path: "/x", content: "a", ...base, toolCallId: "c2" })).not.toBe(original);
  });

  it("复验拒收多余键 / 相对路径 / 非规范数字 / 超限内容", () => {
    expect(decodeDesktopFileParams("list_files", { dir: "/a", glob: null, x: "1" })).toBeNull();
    expect(decodeDesktopFileParams("list_files", { dir: "a", glob: null })).toBeNull();
    expect(
      decodeDesktopFileParams("read_file", { path: "/a", offset: "01", limit: null }),
    ).toBeNull();
    expect(
      decodeDesktopFileParams("read_file", { path: "/a", offset: null, limit: "2001" }),
    ).toBeNull();
    expect(
      decodeDesktopFileParams("write_file", {
        path: "/a",
        content: "x".repeat(DESKTOP_WRITE_MAX_BYTES + 1),
      }),
    ).toBeNull();
    expect(decodeDesktopFileParams("copy_to_computer", { path: "a" })).toBeNull();
    expect(decodeDesktopFileParams("copy_to_computer", { path: "/a", glob: null })).toBeNull();
    expect(decodeDesktopFileParams("shell", { path: "/a" })).toBeNull();
  });

  it("确认窗的写入预览只给前 2,000 字符（不切代理对）", () => {
    const preview = desktopWritePreview("😀".repeat(DESKTOP_WRITE_PREVIEW_CHARS + 5));
    expect(Array.from(preview)).toHaveLength(DESKTOP_WRITE_PREVIEW_CHARS);
  });
});

describe("文件结果的外壳（nonce 包裹 + 文件卡）", () => {
  it("list：一行一条、包裹正文；卡只带目录与条数；截断带原因", () => {
    const listing = decodeDesktopFileListing({
      dir: "/Users/a",
      entries: [
        { path: "/Users/a/x.txt", type: "file", sizeBytes: 3, mtime: "2026-11-01T00:00:00Z" },
        { path: "/Users/a/d", type: "dir" },
        { path: "", type: "file" },
        { path: "/Users/a/bad", type: "device" },
      ],
      truncated: "budget",
    });
    expect(listing?.entries).toHaveLength(2);
    const output = desktopListFilesOutput({ listing: listing!, node, asOf, nonce: "N" });
    expect(output.content).toContain('<<<untrusted_content id="N">>>');
    expect(output.content).toContain("file\t3\t2026-11-01T00:00:00Z\t/Users/a/x.txt");
    expect(output.content).toContain("dir\t-\t-\t/Users/a/d");
    expect(output.truncated).toEqual({ reason: "budget" });
    expect(output.cards).toEqual([
      {
        kind: "desktop.file",
        op: "list",
        path: "/Users/a",
        count: 2,
        executionTarget: { kind: "desktop", nodeId: "n1", name: "MacBook Pro" },
      },
    ]);
  });

  it("list：多于 500 条只取前 500", () => {
    const entries = Array.from({ length: DESKTOP_LIST_MAX_ENTRIES + 3 }, (_, index) => ({
      path: `/a/${String(index)}`,
      type: "file",
    }));
    expect(
      decodeDesktopFileListing({ dir: "/a", entries, truncated: "max_entries" })?.entries,
    ).toHaveLength(DESKTOP_LIST_MAX_ENTRIES);
  });

  it("read：带行号、同 computer__read_file 的分页字段；卡带行范围不带内容", () => {
    const read = decodeDesktopFileRead({
      path: "/a.txt",
      firstLine: 3,
      lines: ["c", "d"],
      totalLines: 10,
      sizeBytes: 20,
    });
    const output = desktopReadFileOutput({ read: read!, node, asOf, nonce: "N" });
    expect(output.content).toContain("3\tc\n4\td");
    expect(output).toMatchObject({ offset: 3, totalLines: 10, nextOffset: 5 });
    expect(output.cards[0]).toMatchObject({
      kind: "desktop.file",
      op: "read",
      path: "/a.txt",
      lines: { from: 3, count: 2, total: 10 },
    });
    expect(JSON.stringify(output.cards)).not.toContain("\tc");
  });

  it("read：二进制只给元数据", () => {
    const read = decodeDesktopFileRead({
      path: "/a.png",
      binary: true,
      sizeBytes: 9,
      mime: "image/png",
    });
    expect(desktopReadFileOutput({ read: read!, node, asOf })).toMatchObject({
      binary: true,
      sizeBytes: 9,
      mime: "image/png",
    });
  });

  it("write：回大小与是否覆盖", () => {
    const write = decodeDesktopFileWrite({ path: "/a.txt", sizeBytes: 5, overwrote: true });
    const output = desktopWriteFileOutput({ write: write!, node, asOf, nonce: "N" });
    expect(output).toMatchObject({ sizeBytes: 5, overwrote: true });
    expect(output.cards[0]).toMatchObject({ op: "write", sizeBytes: 5, overwrote: true });
    expect(decodeDesktopFileWrite({ path: "/a", sizeBytes: 1 })).toBeNull();
  });

  it("copy：源路径与云电脑路径都 nonce 包裹，卡带目标路径与大小", () => {
    const read = decodeDesktopFileCopyRead({ path: "/Users/a/trades.csv", sizeBytes: 2_048 });
    expect(read).toEqual({ path: "/Users/a/trades.csv", sizeBytes: 2_048 });
    const copy = decodeDesktopFileCopy({
      path: "/Users/a/trades.csv",
      computerPath: "/workspace/uploads/trades.csv",
      sizeBytes: 2_048,
    });
    const output = desktopCopyToComputerOutput({ copy: copy!, node, asOf, nonce: "N" });
    expect(output.path).toContain('<<<untrusted_content id="N">>>');
    expect(output.path).toContain("/Users/a/trades.csv");
    expect(output.computerPath).toContain("/workspace/uploads/trades.csv");
    expect(output.sizeBytes).toBe(2_048);
    expect(output.cards).toEqual([
      {
        kind: "desktop.file",
        op: "copy",
        path: "/Users/a/trades.csv",
        computerPath: "/workspace/uploads/trades.csv",
        sizeBytes: 2_048,
        executionTarget: { kind: "desktop", nodeId: "n1", name: "MacBook Pro" },
      },
    ]);
    // 形状不对就不猜：缺路径 / 负字节数 / 空目标路径。
    expect(decodeDesktopFileCopyRead({ path: "/a", sizeBytes: -1 })).toBeNull();
    expect(decodeDesktopFileCopy({ path: "/a", sizeBytes: 1 })).toBeNull();
    expect(decodeDesktopFileCopy({ path: "/a", computerPath: "", sizeBytes: 1 })).toBeNull();
    expect(DESKTOP_COPY_MAX_BYTES).toBe(25 * 1024 * 1024);
  });

  it("解码拒收形状不对的 wire", () => {
    expect(
      decodeDesktopFileRead({ path: "/a", firstLine: 0, lines: [], totalLines: 0, sizeBytes: 0 }),
    ).toBeNull();
    expect(decodeDesktopFileListing({ dir: "/a", entries: [], truncated: "nope" })).toBeNull();
  });
});
