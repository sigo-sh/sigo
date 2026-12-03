import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { attr, hashSource } from "./board-source.ts";
import { DESIGN_DIR } from "./boards.ts";
import type { DesignCheck } from "./check.ts";
import { readJsonFile } from "./json-file.ts";

/**
 * 画布里的 token 样式表是上传的 blob，仓库里看不到它的内容。这份人工维护的记录写每份样式表
 * 上次上传时的内容哈希和 blob 地址；生成的样式表变了而记录没跟上，说明画布里的还是旧版本。
 * 上传步骤见 design-board skill「发布到画布」。
 */
export const CANVAS_STYLESHEETS_PATH = `${DESIGN_DIR}/canvas-stylesheets.json`;

const BLOB = /^\/_blob\/[0-9a-f]+$/;

const recordSchema = z.strictObject({
  $comment: z.string().optional(),
  sheets: z.array(
    z.strictObject({
      /** 仓库相对路径。 */
      path: z.string().min(1),
      /** 上传时文件内容的哈希。 */
      uploaded: z.string().regex(/^sha256:[0-9a-f]{16}$/, { error: "写成 sha256:<16 位十六进制>" }),
      /** 上传后画板 `<link>` 引用的地址。 */
      blob: z.string().regex(BLOB, { error: "写成 /_blob/<十六进制>" }),
    }),
  ),
});

type SheetsRead =
  | { ok: true; sheets: z.infer<typeof recordSchema>["sheets"] }
  | { ok: false; problems: string[] };

function readRecord(root: string): SheetsRead {
  const read = readJsonFile(root, CANVAS_STYLESHEETS_PATH, recordSchema);
  if (read.status === "missing")
    return { ok: false, problems: [`缺少 ${CANVAS_STYLESHEETS_PATH}`] };
  if (read.status === "invalid") return { ok: false, problems: read.problems };
  return { ok: true, sheets: read.data.sheets };
}

/** 渲染画板时把 `/_blob/…` 换回仓库里的样式表；记录读不出时抛错。 */
export function readCanvasStylesheets(root: string): { path: string; blob: string }[] {
  const read = readRecord(root);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  return read.sheets;
}

/** 记录能读、记的样式表都存在。能离线修，所以是 error。 */
export const canvasStylesheetsRecorded: DesignCheck = {
  name: "canvas-stylesheets-record",
  run: ({ root }) => {
    const read = readRecord(root);
    if (!read.ok) return read.problems;
    return read.sheets
      .filter((sheet) => !existsSync(join(root, sheet.path)))
      .map((sheet) => `${CANVAS_STYLESHEETS_PATH} 记录的样式表 ${sheet.path} 不存在`);
  },
};

/**
 * 生成的样式表与上次上传的不一致、画板引用的 blob 不是当前地址：都要在画布里重新上传才能补，
 * 离线环境做不到，所以和截图一样只报 warning（pending）。
 */
export const canvasStylesheetsCurrent: DesignCheck = {
  name: "canvas-stylesheets",
  level: "warning",
  run: ({ root, boards, boardSource }) => {
    const read = readRecord(root);
    if (!read.ok) return [];
    const problems: string[] = [];
    for (const sheet of read.sheets) {
      const file = join(root, sheet.path);
      if (!existsSync(file)) continue;
      const hash = hashSource(readFileSync(file, "utf8"));
      if (hash !== sheet.uploaded) {
        problems.push(
          `${sheet.path} 与画布里上传的版本不一致（pending）：当前 ${hash}，上传时 ${sheet.uploaded}；在画布里重新上传，替换画板里的 /_blob/ 地址，再更新 ${CANVAS_STYLESHEETS_PATH}`,
        );
      }
    }
    const blobs = new Set(read.sheets.map((sheet) => sheet.blob));
    for (const board of boards) {
      const links = boardSource(board)
        .elements.filter((element) => element.tagName === "link")
        .map((element) => attr(element, "href") ?? "")
        .filter((href) => BLOB.test(href));
      for (const href of new Set(links)) {
        if (!blobs.has(href)) {
          problems.push(
            `${board.file} 引用的 ${href} 不是记录里任何样式表的当前地址（pending）：换成 ${CANVAS_STYLESHEETS_PATH} 里的 blob`,
          );
        }
      }
    }
    return problems;
  },
};
