import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { DesignCheck } from "./check.ts";
import {
  EXPORT_DIR,
  SHOTS_RECORD,
  expectedShots,
  pngFiles,
  pngHash,
  readShotsRecord,
  shotsDir,
} from "./shots.ts";

// design:check 的两项截图检查：登记文件与目录一致（error），截图齐全且不早于源码（warning）。

/** 截图登记文件能读；截图目录里没有 manifest 状态之外的 PNG。这些都能离线修，所以是 error。 */
export const shotsRecorded: DesignCheck = {
  name: "shots-record",
  run: ({ root, boards, manifest }) => {
    if (!manifest) return [];
    const problems: string[] = [];
    const names = new Set(boards.map((board) => board.name));
    for (const board of boards) {
      const read = readShotsRecord(root, board.name);
      if (!read.ok) {
        problems.push(...read.problems);
        continue;
      }
      const expected = new Set(expectedShots(board, manifest.entries).map((shot) => shot.file));
      for (const file of pngFiles(root, board.name)) {
        if (!expected.has(file)) {
          problems.push(
            `${shotsDir(board.name)}/${file} 不对应 manifest 里的任何状态 × 主题：删掉它，或先改 manifest`,
          );
        }
      }
      for (const shot of read.record?.shots ?? []) {
        if (!expected.has(shot.file)) {
          problems.push(
            `${shotsDir(board.name)}/${SHOTS_RECORD} 登记了不应有的 ${shot.file}：运行 pnpm design:shots ${board.name}`,
          );
        }
      }
    }
    const dir = join(root, EXPORT_DIR);
    if (existsSync(dir)) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && !names.has(entry.name)) {
          problems.push(`${EXPORT_DIR}/${entry.name}/ 对应的画板不存在，删掉它`);
        }
      }
    }
    return problems;
  },
};

const sample = (files: string[]) =>
  files.slice(0, 2).join("、") + (files.length > 2 ? ` 等 ${files.length} 张` : "");

/**
 * 每张画板每组状态 × 每个主题都有登记过、且不早于当前源码的截图。PNG 只能在大佬账号下的画布里截，
 * 离线环境补不了，所以缺失和过期只报 warning（pending），`pnpm design:check --strict` 时才失败。
 */
export const shotsCurrent: DesignCheck = {
  name: "shots",
  level: "warning",
  run: ({ root, boards, manifest, boardSource }) => {
    if (!manifest) return [];
    const problems: string[] = [];
    for (const board of boards) {
      const read = readShotsRecord(root, board.name);
      if (!read.ok) continue;
      const expected = expectedShots(board, manifest.entries);
      const recorded = new Map((read.record?.shots ?? []).map((shot) => [shot.file, shot]));
      const present = new Set(pngFiles(root, board.name));
      const source = boardSource(board).hash;
      const missing: string[] = [];
      const unrecorded: string[] = [];
      const stale: string[] = [];
      for (const shot of expected) {
        const record = recorded.get(shot.file);
        if (!present.has(shot.file)) missing.push(shot.file);
        else if (!record || record.png !== pngHash(root, board.name, shot.file))
          unrecorded.push(shot.file);
        else if (record.source !== source) stale.push(shot.file);
      }
      if (missing.length > 0) {
        problems.push(
          `${board.file} 待截图 ${missing.length}/${expected.length} 张（pending）：${sample(missing)}；在画布里截图，见 ${EXPORT_DIR}/README.md`,
        );
      }
      if (unrecorded.length > 0) {
        problems.push(
          `${board.file} 有 ${unrecorded.length} 张截图没登记或换过图：${sample(unrecorded)}；运行 pnpm design:shots ${board.name}`,
        );
      }
      if (stale.length > 0) {
        problems.push(
          `${board.file} 有 ${stale.length} 张截图早于当前源码 ${source}：${sample(stale)}；在画布里重截后运行 pnpm design:shots ${board.name}`,
        );
      }
    }
    return problems;
  },
};
