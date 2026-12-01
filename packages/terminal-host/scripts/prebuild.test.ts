import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { fetchPrebuild, type PrebuildManifest } from "./prebuild.ts";

const COMMIT = "1e5cdb865807abc990181efb8ebfa9122955cce2";
const binary = Buffer.from("pretend this is terminal-host.node");
// sha256("pretend this is terminal-host.node")，用 shasum -a 256 独立算出。
const realSha = "ea76a15a1ff14e635db5d5e4d8aa34a34fc852333e6e5ab5b032299553c7e368";
const wrongSha = "0".repeat(64);
const extension = "a".repeat(64);

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "terminal-host-prebuild-"));
  roots.push(dir);
  return dir;
}

function manifest(sha: string): PrebuildManifest {
  return {
    release: "terminal-host-v0.1.0",
    ghosttyCommit: COMMIT,
    searchExtensionSha256: extension,
    targets: { "darwin-arm64": sha },
  };
}

/** 一个放着发布物的「发布目录」（镜像或本地目录）。 */
function releaseDir() {
  const dir = tempDir();
  mkdirSync(join(dir, "terminal-host-v0.1.0"));
  writeFileSync(join(dir, "terminal-host-v0.1.0", "terminal-host-darwin-arm64.node"), binary);
  return dir;
}

describe("下载本平台的终端 Host 预编译包", () => {
  it("校验和对得上时放进 prebuilds/<平台>/", async () => {
    const root = tempDir();
    const result = await fetchPrebuild({
      root,
      target: "darwin-arm64",
      manifest: manifest(realSha),
      pinnedCommit: COMMIT,
      pinnedSearchExtension: extension,
      base: releaseDir(),
    });
    expect(result.kind).toBe("downloaded");
    expect(readFileSync(join(root, "prebuilds/darwin-arm64/terminal-host.node"))).toEqual(binary);
  });

  it("校验和不符时不落盘", async () => {
    const root = tempDir();
    const result = await fetchPrebuild({
      root,
      target: "darwin-arm64",
      manifest: manifest(wrongSha),
      pinnedCommit: COMMIT,
      pinnedSearchExtension: extension,
      base: releaseDir(),
    });
    expect(result).toMatchObject({ kind: "missing" });
    expect(result.kind === "missing" && result.reason).toContain("校验和");
    expect(existsSync(join(root, "prebuilds/darwin-arm64/terminal-host.node"))).toBe(false);
  });

  it("已有校验和对得上的预编译包时不再下载", async () => {
    const root = tempDir();
    mkdirSync(join(root, "prebuilds/darwin-arm64"), { recursive: true });
    writeFileSync(join(root, "prebuilds/darwin-arm64/terminal-host.node"), binary);
    const result = await fetchPrebuild({
      root,
      target: "darwin-arm64",
      manifest: manifest(realSha),
      pinnedCommit: COMMIT,
      pinnedSearchExtension: extension,
      base: join(tempDir(), "nowhere"),
    });
    expect(result.kind).toBe("cached");
  });

  it("本平台没有发布预编译包时说明平台", async () => {
    const result = await fetchPrebuild({
      root: tempDir(),
      target: "linux-arm64",
      manifest: manifest(realSha),
      pinnedCommit: COMMIT,
      pinnedSearchExtension: extension,
      base: releaseDir(),
    });
    expect(result).toMatchObject({ kind: "missing" });
    expect(result.kind === "missing" && result.reason).toContain("linux-arm64");
  });

  it("发布的预编译包对应的 Ghostty 提交与锁定不一致时不用", async () => {
    const result = await fetchPrebuild({
      root: tempDir(),
      target: "darwin-arm64",
      manifest: manifest(realSha),
      pinnedCommit: "0".repeat(40),
      pinnedSearchExtension: extension,
      base: releaseDir(),
    });
    expect(result).toMatchObject({ kind: "missing" });
    expect(result.kind === "missing" && result.reason).toContain("Ghostty");
  });

  it("提交与文件摘要相同、扩展身份不同的缓存不再复用", async () => {
    const root = tempDir();
    mkdirSync(join(root, "prebuilds/darwin-arm64"), { recursive: true });
    writeFileSync(join(root, "prebuilds/darwin-arm64/terminal-host.node"), binary);
    const result = await fetchPrebuild({
      root,
      target: "darwin-arm64",
      manifest: manifest(realSha),
      pinnedCommit: COMMIT,
      pinnedSearchExtension: wrongSha,
    });
    expect(result).toMatchObject({ kind: "missing", reason: expect.stringContaining("搜索扩展") });
  });
});
