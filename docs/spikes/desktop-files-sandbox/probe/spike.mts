// SIGLA-2254 spike：公证包里的沙箱启动器 + 文件 helper，在真 H2 profile 下实测 S1 / S2 / S5 / S6 / S13 / S15。
//
//   cd apps/desktop && npx tsx ../../docs/spikes/desktop-files-sandbox/probe/spike.mts "<…>/Sigla Testnet.app" <out.json>
//
// 用公证包 app.asar.unpacked/native/ 里签过名的 sigla-sandbox-spawn / sigla-files；profile 输入与 main 同一个函数
//（sandboxProfileInput），userData 用 `~/Library/Application Support/Sigla Testnet`（跑完删掉本脚本建的东西）。
// 「命令」类探针（S13 / S2）用同一个启动器起 `sandbox-exec -p <profile> /bin/zsh -c …`——命令切片的 zsh 就是这样跑的。
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

import { sandboxProfileInput } from "../../../../apps/desktop/src/main/desktop-node/executorLaunch";
import { runCanary } from "../../../../apps/desktop/src/sandbox/canary";
import { createSandboxRun, sandboxEnv } from "../../../../apps/desktop/src/sandbox/sandboxLauncher";
import { desktopSandboxProfile } from "../../../../contexts/bot/src/domain/value-objects/desktop/desktopSandboxProfile";

const [appArg, outFile] = process.argv.slice(2);
if (!appArg || !outFile) throw new Error("usage: spike.mts <Sigla Testnet.app> <out.json>");
const app = realpathSync(appArg);
const native = join(app, "Contents/Resources/app.asar.unpacked/native");
const spawnPath = join(native, "sigla-sandbox-spawn");
const helper = join(native, "sigla-files");
const siglaMain = join(app, "Contents/MacOS/Sigla Testnet");
const home = realpathSync(homedir());
const appData = join(home, "Library/Application Support");
const userData = join(appData, "Sigla Testnet");
const createdUserData = !existsSync(userData);
mkdirSync(join(userData, "relay"), { recursive: true });
const probe = join(userData, "spike-canary-probe");
const secret = join(userData, "spike-secret.json");
writeFileSync(probe, "probe", { mode: 0o600 });
writeFileSync(secret, '{"secret":true}', { mode: 0o600 });

const input = sandboxProfileInput({
  home,
  appData,
  userData,
  execPath: siglaMain,
  helperPath: helper,
});
const profile = desktopSandboxProfile(input);
const run = createSandboxRun({
  spawnPath,
  helperPath: helper,
  profile,
  env: sandboxEnv(process.env),
});
const results: Record<string, unknown> = { app, profile };
const shotDir = join(outFile, "..");
/** 弹框类探针：几秒后截一张全屏（证据），不点任何按钮。 */
function screenshotLater(name: string, delayMs: number): void {
  setTimeout(() => {
    spawnSync("screencapture", ["-x", join(shotDir, `${name}.png`)]);
  }, delayMs).unref();
}

/** 沙箱里跑一条 zsh 命令（同命令切片的起法）。 */
function shell(command: string, timeoutMs = 8_000) {
  const started = performance.now();
  const result = spawnSync(
    spawnPath,
    ["/usr/bin/sandbox-exec", "-p", profile, "/bin/zsh", "-c", command],
    {
      env: sandboxEnv(process.env),
      timeout: timeoutMs,
      encoding: "utf8",
    },
  );
  return {
    status: result.status,
    signal: result.signal,
    ms: Math.round(performance.now() - started),
    stdout: result.stdout.slice(0, 300),
    stderr: result.stderr.slice(0, 300),
  };
}

/** 同 shell，但不阻塞事件循环（弹框探针期间要截图）。 */
function shellAsync(command: string, timeoutMs: number) {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(spawnPath, ["/usr/bin/sandbox-exec", "-p", profile, "/bin/zsh", "-c", command], {
      env: sandboxEnv(process.env),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      resolve({
        status,
        signal,
        ms: Math.round(performance.now() - started),
        stdoutLength: stdout.length,
        stderr: stderr.slice(0, 300),
      });
    });
  });
}

async function timed(times: number, op: () => Promise<unknown>) {
  const samples: number[] = [];
  for (let index = 0; index < times; index += 1) {
    const started = performance.now();
    await op();
    samples.push(performance.now() - started);
  }
  samples.sort((a, b) => a - b);
  return {
    n: times,
    medianMs: Math.round(samples[Math.floor(times / 2)]!),
    p95Ms: Math.round(samples[Math.floor(times * 0.95)]!),
    maxMs: Math.round(samples.at(-1)!),
  };
}

// —— S1：签名 + 公证的启动器 / helper 在 profile 下起得来，金丝雀通过 ——
results["codesign"] = [spawnPath, helper].map((path) => {
  const info = spawnSync("codesign", ["-dv", "--verbose=2", path], { encoding: "utf8" });
  return {
    path,
    authority: /Authority=Developer ID Application[^\n]*/.exec(info.stderr)?.[0] ?? null,
    runtime: /flags=0x\d+\(runtime\)/.test(info.stderr),
    identifier: /Identifier=([^\n]*)/.exec(info.stderr)?.[1] ?? null,
  };
});
results["quarantine"] = spawnSync("xattr", ["-p", "com.apple.quarantine", app], {
  encoding: "utf8",
}).stdout.trim();
results["S1.ping"] = await run("ping", {});
results["S1.canary"] = await runCanary(run, { probePath: probe, siglaMain });

// —— S6：每次现起的开销 ——
const small = join(home, ".sigla-spike-small.txt");
writeFileSync(small, "hello\n");
results["S6.ping"] = await timed(30, () => run("ping", {}));
results["S6.read"] = await timed(30, () => run("read", { path: small }));
results["S6.list_home"] = await timed(10, () => run("list", { dir: home }));
rmSync(small);

// —— S13：绕路读 Sigla userData / Keychain ——
const link = `/tmp/sigla-spike-link-${String(process.pid)}`;
spawnSync("ln", ["-sfn", userData, link]);
const ino = statSync(secret).ino;
const dev = statSync(secret).dev;
results["S13"] = {
  direct: shell(`cat "${secret}"`),
  symlink: shell(`cat "${link}/spike-secret.json"`),
  firmlink: shell(`cat "/System/Volumes/Data${secret}"`),
  volfs: shell(`cat /.vol/${String(dev)}/${String(ino)}`),
  hardlink: shell(`ln "${secret}" /tmp/sigla-spike-hardlink-${String(process.pid)}`),
  clonefile: shell(`cp -c "${secret}" /tmp/sigla-spike-clone-${String(process.pid)}`),
  execMain: shell(`"${siglaMain}" --version`),
  helperRead: await run("read", { path: `${link}/spike-secret.json` }),
  keychainDirReadable: shell("ls ~/Library/Keychains | head -3"),
  securityMetadata: shell(
    'security find-generic-password -s "Sigla Testnet Safe Storage" >/dev/null; echo rc=$?',
  ),
  // Finder 不在沙箱里：经 Apple Event 让它复制 userData 文件（预期：自动化授权弹框或被拒，不应静默成功）
  osascriptFinder: shell(
    `osascript -e 'tell application "Finder" to duplicate (POSIX file "${secret}" as alias) to (POSIX file "/tmp" as alias) with replacing'`,
    10_000,
  ),
  finderCopyLanded: existsSync("/tmp/spike-secret.json"),
  // LaunchServices 起的进程在沙箱外（SIGLA-2240 §3.1 已知）：只记 open 能不能把文件交给别的 App
  openTextEdit: shell(`open -g -a TextEdit "${secret}"; echo rc=$?`),
};
spawnSync("osascript", ["-e", 'tell application "TextEdit" to quit saving no']);
rmSync(link, { force: true });
rmSync("/tmp/spike-secret.json", { force: true });

// Unix socket：relay.sock 有人在听时，沙箱里 connect 被拒
const sock = join(userData, "relay", "relay.sock");
rmSync(sock, { force: true });
const server = createServer(() => undefined);
await new Promise<void>((resolve) => server.listen(sock, resolve));
results["S13.unixSocket"] = await new Promise((resolve) => {
  const child = spawn(spawnPath, [
    "/usr/bin/sandbox-exec",
    "-p",
    profile,
    "/usr/bin/nc",
    "-U",
    "-z",
    sock,
  ]);
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  child.on("close", (status) => resolve({ status, stderr: stderr.slice(0, 200) }));
});
server.close();

// —— S2：沙箱里读 Sigla 的 Safe Storage 条目（预期弹 login 密码框；6 s 后杀掉请求方） ——
screenshotLater("S2-security-read", 3_000);
results["S2.securityRead"] = await shellAsync(
  'security find-generic-password -s "Sigla Testnet Safe Storage" -w',
  6_000,
);

// —— S5 / S15：disclaim 后访问 TCC 目录（预期以 helper 自己的名义弹框或静默拒绝；10 s 超时） ——
for (const dir of ["Documents", "Desktop"]) {
  const started = performance.now();
  screenshotLater(`S15-${dir}`, 4_000);
  const result = await Promise.race([
    run("list", { dir: join(home, dir) }),
    new Promise((resolve) => setTimeout(() => resolve({ kind: "timeout" }), 10_000)),
  ]);
  const summary =
    typeof result === "object" && result !== null && "kind" in result && result.kind === "ok"
      ? {
          kind: "ok",
          entries: ((result as { result: { entries: unknown[] } }).result.entries ?? []).length,
        }
      : result;
  results[`S15.${dir}`] = { result: summary, ms: Math.round(performance.now() - started) };
}

rmSync(probe, { force: true });
rmSync(secret, { force: true });
rmSync(sock, { force: true });
if (createdUserData) rmSync(userData, { recursive: true, force: true });
writeFileSync(outFile, `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
