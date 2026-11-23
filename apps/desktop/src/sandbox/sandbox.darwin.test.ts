// darwin-only（SIGLA-2242 接缝 C 的真 Seatbelt 子集，SIGLA-2254）：真 `sandbox-exec` + 真 disclaim 启动器 + 真 Swift helper。
// 需要先 `node native/build.mjs`（`pnpm -F desktop build` 会编）。本机缺原生件时整组跳过；CI 的 macOS runner 设
// `SIGLA_REQUIRE_DARWIN_SANDBOX=1`，缺件即失败，不许静默跳过。
//
// 只断言外部可观察行为：helper 的结果、文件系统上的实际影响（EPERM、原子替换、没有残留临时文件）、金丝雀结论。
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  desktopSandboxProfile,
  type DesktopSandboxProfileInput,
} from "@sigla/execution-target/server";

import { runCanary } from "./canary";
import {
  createSandboxRun,
  sandboxEnv,
  type SandboxRun,
  type SandboxRunResult,
} from "./sandboxLauncher";

const BUILD = fileURLToPath(new URL("../../native/build/", import.meta.url));
const SPAWN = join(BUILD, "sigla-sandbox-spawn");
const HELPER = join(BUILD, "sigla-files");
/** 断言是 ok 并取出列表条目（类型收窄）。 */
function entriesOf(result: SandboxRunResult): { path: string; type: string }[] {
  if (result.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result.result["entries"] as { path: string; type: string }[];
}

const READY = process.platform === "darwin" && existsSync(SPAWN) && existsSync(HELPER);

if (!READY && process.env["SIGLA_REQUIRE_DARWIN_SANDBOX"] === "1")
  throw new Error(`darwin 沙箱子集缺原生件：${SPAWN} / ${HELPER}（先跑 node native/build.mjs）`);

describe.runIf(READY)("H2 黑名单沙箱 × 真 Seatbelt（darwin-only）", () => {
  let root: string;
  let userData: string;
  let bundle: string;
  let siglaMain: string;
  let work: string;
  let input: DesktopSandboxProfileInput;
  let run: SandboxRun;

  const launcher = (profile: DesktopSandboxProfileInput) =>
    createSandboxRun({
      spawnPath: SPAWN,
      helperPath: HELPER,
      profile: desktopSandboxProfile(profile),
      env: sandboxEnv(process.env),
    });

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "sigla-h2-")));
    userData = join(root, "Application Support", "Sigla Testnet");
    bundle = join(root, "Applications", "Sigla Testnet.app");
    siglaMain = join(bundle, "Contents", "MacOS", "Sigla Testnet");
    work = join(root, "work");
    mkdirSync(join(userData, "relay"), { recursive: true });
    mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
    mkdirSync(work, { recursive: true });
    writeFileSync(join(userData, "canary-probe"), "secret-probe", { mode: 0o600 });
    writeFileSync(join(userData, "agent-keys.json"), "{}", { mode: 0o600 });
    writeFileSync(siglaMain, "#!/bin/sh\necho ran\n", { mode: 0o755 });
    input = {
      appBundles: [bundle],
      userDataDirs: [userData],
      chromeDataRoot: join(root, "Chrome"),
      extensionIds: ["pcflfndmpelhmmoddkcdideaikohebgb"],
      nativeMessagingManifests: [],
      socketDirs: [join(userData, "relay")],
      appleEventTargets: ["pro.sigla.desktop.testnet"],
      allowedExecutables: [HELPER],
    };
    run = launcher(input);
  });

  /** 同一个启动器 + profile 起 `/bin/sh -c`（命令切片会这样跑；这里只拿来验 profile）。 */
  const shellRun = (command: string) =>
    new Promise<{ status: number | null; stderr: string }>((resolve) => {
      const child = spawn(SPAWN, [
        "/usr/bin/sandbox-exec",
        "-p",
        desktopSandboxProfile(input),
        "/bin/sh",
        "-c",
        command,
      ]);
      let stderr = "";
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
      child.on("close", (status) => resolve({ status, stderr }));
    });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("生成的 profile 能加载（helper 在沙箱里起得来）", async () => {
    expect(await run("ping", {})).toEqual({ kind: "ok", result: { pong: true } });
  });

  it("profile 加载失败 → unavailable（金丝雀据此停用 files）", async () => {
    const broken = createSandboxRun({
      spawnPath: SPAWN,
      helperPath: HELPER,
      profile: "(version 1)(bogus)",
      env: sandboxEnv(process.env),
    });
    expect(await broken("ping", {})).toEqual({ kind: "unavailable", reason: "profile_rejected" });
  });

  it("金丝雀：读 userData 探针与 exec Sigla main 都被拒（EPERM）→ ok", async () => {
    expect(await run("probe_read", { path: join(userData, "canary-probe") })).toEqual({
      kind: "ok",
      result: { outcome: "denied", errno: 1 },
    });
    expect(await run("probe_exec", { path: siglaMain })).toEqual({
      kind: "ok",
      result: { outcome: "denied", errno: 1 },
    });
    expect(await runCanary(run, { probePath: join(userData, "canary-probe"), siglaMain })).toEqual({
      state: "ok",
    });
  });

  it("金丝雀不空转：profile 漏了 userData / Sigla.app 就判 breach", async () => {
    const leaky = launcher({ ...input, userDataDirs: [], socketDirs: [] });
    expect(
      await runCanary(leaky, { probePath: join(userData, "canary-probe"), siglaMain }),
    ).toEqual({ state: "breach", reason: "probe_read" });
    const execLeak = launcher({ ...input, appBundles: [] });
    expect(
      await runCanary(execLeak, { probePath: join(userData, "canary-probe"), siglaMain }),
    ).toEqual({ state: "breach", reason: "exec_main" });
  });

  it("~/Library/Keychains 可读（ADR-0277 §9 不拒 Keychain）", async () => {
    const keychains = join(homedir(), "Library", "Keychains");
    if (!existsSync(keychains)) return;
    expect(await run("list", { dir: keychains })).toMatchObject({ kind: "ok" });
  });

  it("H2：userData 读 / 写 / 列、经软链进 userData 都回 blocked_protected_path", async () => {
    const blocked = { kind: "error", error: "blocked_protected_path" };
    expect(await run("read", { path: join(userData, "agent-keys.json") })).toMatchObject(blocked);
    expect(
      await run("write", { path: join(userData, "agent-keys.json"), content: "x" }),
    ).toMatchObject(blocked);
    expect(await run("list", { dir: userData })).toMatchObject(blocked);
    expect(
      await run("read", { path: join(bundle, "Contents", "MacOS", "Sigla Testnet") }),
    ).toMatchObject(blocked);
    const link = join(work, "to-user-data");
    symlinkSync(userData, link);
    expect(await run("read", { path: join(link, "agent-keys.json") })).toMatchObject(blocked);
    expect(await run("resolve", { path: join(link, "agent-keys.json") })).toMatchObject(blocked);
    expect(readFileSync(join(userData, "agent-keys.json"), "utf8")).toBe("{}");
  });

  it("把 userData 的上级目录改名挪出 subpath：被拒（每级上级目录拒 file-write-unlink）", async () => {
    const parent = join(root, "Application Support");
    const result = await shellRun(`mv "${parent}" "${parent}-moved"`);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Operation not permitted");
    expect(existsSync(join(userData, "agent-keys.json"))).toBe(true);
    // 在上级目录里新建普通文件不受影响
    expect((await shellRun(`touch "${parent}/ok.txt"`)).status).toBe(0);
  });

  describe("helper 三件工具的上限与原子写", () => {
    it("list：不带 glob 只列一层；带 glob 至多 8 层；软链列出但不跟随", async () => {
      const tree = join(work, "tree");
      let dir = tree;
      for (let level = 1; level <= 10; level += 1) {
        dir = join(dir, `d${String(level)}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "f.txt"), "x");
      }
      symlinkSync(join(tree, "d1"), join(tree, "loop"));
      const flat = await run("list", { dir: tree });
      expect(flat).toMatchObject({ kind: "ok" });
      const flatPaths = entriesOf(flat);
      expect(
        flatPaths.map((entry) => [entry.path.slice(tree.length + 1), entry.type]).sort(),
      ).toEqual([
        ["d1", "dir"],
        ["loop", "symlink"],
      ]);
      const deep = await run("list", { dir: tree, glob: "**/f.txt" });
      const deepPaths = entriesOf(deep).map((entry) => entry.path.slice(tree.length + 1));
      // d1/f.txt（2 段）… d7/f.txt（8 段）；d8 以下超过 8 层；loop/… 不跟随
      expect(deepPaths).toHaveLength(7);
      expect(Math.max(...deepPaths.map((path) => path.split("/").length))).toBe(8);
      expect(deepPaths.some((path) => path.startsWith("loop/"))).toBe(false);
    });

    it("list：最多 500 条（截断原因 max_entries）；遍历预算 2 万条目（budget）", async () => {
      const many = join(work, "many");
      mkdirSync(many);
      for (let index = 0; index < 600; index += 1)
        writeFileSync(join(many, `${String(index)}.txt`), "");
      const capped = await run("list", { dir: many });
      expect(capped).toMatchObject({ kind: "ok", result: { truncated: "max_entries" } });
      expect(entriesOf(capped)).toHaveLength(500);

      const huge = join(work, "huge");
      mkdirSync(huge);
      for (let index = 0; index < 20_050; index += 1) writeFileSync(join(huge, String(index)), "");
      expect(await run("list", { dir: huge, glob: "**/nothing-matches" })).toMatchObject({
        kind: "ok",
        result: { truncated: "budget", entries: [] },
      });
    }, 60_000);

    it("read：缺省前 2,000 行；> 10 MB 回 file_too_large；含 NUL 判二进制", async () => {
      const text = join(work, "lines.txt");
      writeFileSync(
        text,
        Array.from({ length: 2_500 }, (_, index) => `line ${String(index + 1)}`).join("\n"),
      );
      const page = await run("read", { path: text });
      expect(page).toMatchObject({ kind: "ok", result: { firstLine: 1, totalLines: 2_500 } });
      expect(page.kind === "ok" ? page.result["lines"] : null).toHaveLength(2_000);
      expect(await run("read", { path: text, offset: 2_400, limit: 5 })).toMatchObject({
        kind: "ok",
        result: {
          firstLine: 2_400,
          lines: ["line 2400", "line 2401", "line 2402", "line 2403", "line 2404"],
        },
      });

      const big = join(work, "big.log");
      writeFileSync(big, "");
      truncateSync(big, 10 * 1024 * 1024 + 1);
      expect(await run("read", { path: big })).toEqual({
        kind: "error",
        error: "file_too_large",
        extra: { sizeBytes: 10 * 1024 * 1024 + 1, limitBytes: 10 * 1024 * 1024 },
      });

      const binary = join(work, "blob.png");
      writeFileSync(binary, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
      expect(await run("read", { path: binary })).toEqual({
        kind: "ok",
        result: { path: binary, binary: true, sizeBytes: 6, mime: "image/png" },
      });
      // 设备 / FIFO 不读（`/dev/zero` 的 st_size 是 0，读不完）
      expect(await run("read", { path: "/dev/zero" })).toMatchObject({
        kind: "error",
        error: "invalid_input",
      });
      expect(await run("read", { path: join(work, "missing.txt") })).toMatchObject({
        kind: "error",
        error: "path_not_found",
      });
    });

    it("read_bytes（复制到云电脑，SIGLA-2257）：整读回 base64；上限 25 MB", async () => {
      const file = join(work, "copy.bin");
      const bytes = Buffer.from([0x00, 0x01, 0xfe, 0x7f]);
      writeFileSync(file, bytes);
      expect(await run("read_bytes", { path: file })).toEqual({
        kind: "ok",
        result: { path: file, sizeBytes: 4, data: bytes.toString("base64") },
      });
      const big = join(work, "copy-big.bin");
      writeFileSync(big, "");
      truncateSync(big, 25 * 1024 * 1024 + 1);
      expect(await run("read_bytes", { path: big })).toEqual({
        kind: "error",
        error: "file_too_large",
        extra: { sizeBytes: 25 * 1024 * 1024 + 1, limitBytes: 25 * 1024 * 1024 },
      });
    });

    it("write：临时文件 + rename 原子替换（换 inode、保留权限、无残留）；> 1 MB / 父目录不存在拒绝", async () => {
      const target = join(work, "notes.md");
      writeFileSync(target, "old", { mode: 0o600 });
      const before = statSync(target);
      expect(await run("write", { path: target, content: "new ✓" })).toEqual({
        kind: "ok",
        result: { path: target, sizeBytes: 7, overwrote: true },
      });
      const after = statSync(target);
      expect(readFileSync(target, "utf8")).toBe("new ✓");
      expect(after.ino).not.toBe(before.ino);
      expect(after.mode & 0o777).toBe(0o600);
      expect(readdirSync(work).filter((name) => name.includes(".sigla-"))).toEqual([]);

      expect(await run("write", { path: join(work, "fresh.md"), content: "" })).toMatchObject({
        kind: "ok",
        result: { overwrote: false, sizeBytes: 0 },
      });
      expect(
        await run("write", { path: target, content: "x".repeat(1024 * 1024 + 1) }),
      ).toMatchObject({ kind: "error", error: "file_too_large" });
      expect(readFileSync(target, "utf8")).toBe("new ✓");
      // 确认的是「新建」而文件在确认后冒出来了：不覆盖
      expect(
        await run("write", { path: target, content: "clobber", createOnly: true }),
      ).toMatchObject({ kind: "error", error: "internal", extra: { reason: "file_appeared" } });
      expect(readFileSync(target, "utf8")).toBe("new ✓");
      expect(readdirSync(work).filter((name) => name.includes(".sigla-"))).toEqual([]);
      expect(
        await run("write", { path: join(work, "no-such-dir", "a.md"), content: "x" }),
      ).toMatchObject({ kind: "error", error: "path_not_found" });
    });
  });
});
