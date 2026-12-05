import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import type { BotProofFileChange } from "../contract.ts";

const execFileAsync = promisify(execFile);

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_FILE_DIFF_BYTES = 64 * 1024;
const DEFAULT_MAX_FILES = 100;
const MAX_BUFFER_BYTES = 8 * 1024 * 1024;

export interface CapturedWorktreeDiff {
  readonly additions: number;
  readonly deletions: number;
  readonly files: readonly BotProofFileChange[];
  readonly totalFiles: number;
}

export interface CaptureWorktreeDiffOptions {
  readonly timeoutMs?: number | undefined;
  readonly maxFileDiffBytes?: number | undefined;
  readonly maxFiles?: number | undefined;
}

async function runGit(
  cwd: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<string | null> {
  try {
    const result = await execFileAsync("git", [...args], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: MAX_BUFFER_BYTES,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
      },
    });
    return result.stdout;
  } catch {
    return null;
  }
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192);
  for (let i = 0; i < sampleLen; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function countLines(text: string): number {
  if (text.length === 0) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10 && i < text.length - 1) count += 1;
  }
  return count;
}

function buildAddedUnifiedDiff(filePath: string, content: string): string {
  const lines = content.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const header = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@`;
  return [header, ...lines.map((line) => `+${line}`)].join("\n");
}

function parseNameStatus(raw: string): Map<string, "modified" | "added" | "deleted" | "renamed"> {
  const map = new Map<string, "modified" | "added" | "deleted" | "renamed">();
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const code = parts[0]?.[0];
    const path = parts.length >= 3 ? parts[2] : parts[1];
    if (!path) continue;
    if (code === "A") map.set(path, "added");
    else if (code === "D") map.set(path, "deleted");
    else if (code === "R") map.set(path, "renamed");
    else map.set(path, "modified");
  }
  return map;
}

/**
 * Safely capture read-only git changes in a worktree relative to HEAD using
 * `--no-ext-diff --no-textconv` (Decision 0038 & ADR-0009 safety constraints).
 * Returns empty results cleanly if `cwd` is not a git repo or on timeout.
 */
export async function captureWorktreeDiff(
  cwd: string,
  options: CaptureWorktreeDiffOptions = {},
): Promise<CapturedWorktreeDiff> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxFileDiffBytes = options.maxFileDiffBytes ?? DEFAULT_MAX_FILE_DIFF_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;

  const inside = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"], timeoutMs);
  if (inside?.trim() !== "true") {
    return { additions: 0, deletions: 0, files: [], totalFiles: 0 };
  }

  const hasHead = (await runGit(cwd, ["rev-parse", "--verify", "HEAD"], timeoutMs)) !== null;
  const baseArgs = hasHead ? ["HEAD"] : [];

  const numstatOut =
    (await runGit(
      cwd,
      ["diff", "--no-ext-diff", "--no-textconv", "--numstat", ...baseArgs],
      timeoutMs,
    )) ?? "";
  const nameStatusOut =
    (await runGit(
      cwd,
      ["diff", "--no-ext-diff", "--no-textconv", "--name-status", ...baseArgs],
      timeoutMs,
    )) ?? "";
  const untrackedOut =
    (await runGit(cwd, ["ls-files", "--others", "--exclude-standard"], timeoutMs)) ?? "";

  const statusMap = parseNameStatus(nameStatusOut);
  const trackedEntries: Array<{
    readonly path: string;
    readonly add: number;
    readonly del: number;
    readonly binary: boolean;
  }> = [];

  for (const line of numstatOut.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const rawAdd = parts[0] ?? "0";
    const rawDel = parts[1] ?? "0";
    const path = parts.slice(2).join("\t");
    const binary = rawAdd === "-" || rawDel === "-";
    trackedEntries.push({
      path,
      add: binary ? 0 : Math.max(0, Number.parseInt(rawAdd, 10) || 0),
      del: binary ? 0 : Math.max(0, Number.parseInt(rawDel, 10) || 0),
      binary,
    });
  }

  const untrackedPaths = untrackedOut
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const totalFiles = trackedEntries.length + untrackedPaths.length;
  let additions = 0;
  let deletions = 0;
  const files: BotProofFileChange[] = [];

  for (const entry of trackedEntries) {
    additions += entry.add;
    deletions += entry.del;
    if (files.length >= maxFiles) continue;

    if (entry.binary) {
      files.push({
        path: entry.path,
        status: "binary",
        add: 0,
        del: 0,
        binary: true,
      });
      continue;
    }

    const patch = await runGit(
      cwd,
      ["diff", "--no-ext-diff", "--no-textconv", ...baseArgs, "--", entry.path],
      timeoutMs,
    );
    if (patch !== null && Buffer.byteLength(patch, "utf8") > maxFileDiffBytes) {
      files.push({
        path: entry.path,
        status: "oversized",
        add: entry.add,
        del: entry.del,
        oversized: true,
      });
      continue;
    }

    files.push({
      path: entry.path,
      status: statusMap.get(entry.path) ?? "modified",
      add: entry.add,
      del: entry.del,
      ...(patch !== null && patch.length > 0 && { diff: patch }),
    });
  }

  for (const relPath of untrackedPaths) {
    let buf: Buffer;
    try {
      buf = await readFile(join(cwd, relPath));
    } catch {
      continue;
    }

    if (isBinaryBuffer(buf)) {
      if (files.length < maxFiles) {
        files.push({ path: relPath, status: "binary", add: 0, del: 0, binary: true });
      }
      continue;
    }

    const text = buf.toString("utf8");
    const lineCount = countLines(text);
    additions += lineCount;
    if (files.length >= maxFiles) continue;

    if (buf.byteLength > maxFileDiffBytes) {
      files.push({
        path: relPath,
        status: "oversized",
        add: lineCount,
        del: 0,
        oversized: true,
      });
      continue;
    }

    files.push({
      path: relPath,
      status: "added",
      add: lineCount,
      del: 0,
      diff: buildAddedUnifiedDiff(relPath, text),
    });
  }

  return { additions, deletions, files, totalFiles };
}
