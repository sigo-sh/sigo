// K3 spike（SIGLA-2256，规格 §12）：真 H2 profile + 真 sigla-sandbox-spawn / sigla-procs + 真 claude -p / codex exec，
// 后台命令跑满 30 min：登录态、非交互、输出增量、沙箱里读不到自己的日志目录、结束回收。
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");
const { createBackgroundStore } = await import(`${REPO}/apps/desktop/src/sandbox/backgroundCommands.ts`);
const { sandboxEnv } = await import(`${REPO}/apps/desktop/src/sandbox/sandboxLauncher.ts`);
const { sandboxProfileInput } = await import(`${REPO}/apps/desktop/src/main/desktop-node/executorLaunch.ts`);
const { desktopSandboxProfile } = await import(
  `${REPO}/contexts/bot/src/domain/value-objects/desktop/desktopSandboxProfile.ts`
);

const OUT = process.argv[2]!;
const MINUTES = Number(process.argv[3] ?? "30");
const BUILD = `${REPO}/apps/desktop/native/build`;
const userData = join(OUT, "userData");
mkdirSync(join(userData, "executor", "background"), { recursive: true, mode: 0o700 });
const home = realpathSync(homedir());
const ud = realpathSync(userData);
const profile = desktopSandboxProfile(
  sandboxProfileInput({
    home,
    appData: realpathSync(join(home, "Library", "Application Support")),
    userData: ud,
    execPath: "/Applications/Sigla Testnet.app/Contents/MacOS/Sigla Testnet",
    helperPath: `${BUILD}/sigla-files`,
  }),
);
writeFileSync(join(OUT, "profile.sb"), profile);
const store = createBackgroundStore({
  dir: join(ud, "executor", "background"),
  spawnPath: `${BUILD}/sigla-sandbox-spawn`,
  profile,
  env: sandboxEnv(process.env),
  procsPath: `${BUILD}/sigla-procs`,
});

// 一个小项目：一个失败的单测，让 coding agent 修。
const project = join(OUT, "project");
mkdirSync(project, { recursive: true });
writeFileSync(join(project, "calc.py"), "def add(a, b):\n    return a - b\n");
writeFileSync(
  join(project, "test_calc.py"),
  "from calc import add\n\ndef test_add():\n    assert add(2, 3) == 5\n",
);
execFileSync("git", ["init", "-q"], { cwd: project });
execFileSync("git", ["add", "."], { cwd: project });
execFileSync("git", ["-c", "user.email=k3@spike", "-c", "user.name=k3", "commit", "-qm", "init"], { cwd: project });

const logDir = join(ud, "executor", "background");
const seconds = MINUTES * 60;
const command = [
  `echo "== whoami: $(whoami) at $(date -u +%FT%TZ)"`,
  `echo "== own log dir (must be denied):"; ls ${JSON.stringify(logDir)} 2>&1 | head -2`,
  `echo "== claude -p"; claude -p "Run python3 -m pytest -q in this folder (or python3 test_calc.py style if pytest is missing), fix the bug in calc.py so the test passes, re-run the test, and reply with one line: FIXED or NOT FIXED." --permission-mode acceptEdits --allowedTools "Bash(python3:*)" "Edit" "Read" 2>&1 | tail -20`,
  `echo "== claude exit: $?"; git -C . diff --stat`,
  `git checkout -q -- calc.py`,
  `echo "== codex exec"; codex exec --skip-git-repo-check --sandbox danger-full-access "Fix the bug in calc.py so that test_calc.py passes. Then print FIXED." 2>&1 | tail -15`,
  `echo "== codex exit: $?"; git -C . diff --stat`,
  `echo "== pi"; pi --version 2>&1 | head -2`,
  `start=$(date +%s); i=0; while [ $(( $(date +%s) - start )) -lt ${seconds} ]; do i=$((i+1)); echo "heartbeat $i $(date -u +%T)"; sleep 30; done`,
  `echo "== done at $(date -u +%FT%TZ)"`,
].join("\n");

const started = await store.start({ command, cwd: realpathSync(project), botId: "k3" });
if (!started.ok) throw new Error(JSON.stringify(started));
const t0 = Date.now();
const samples: string[] = [];
const finished = new Promise((resolve) => store.onFinished(resolve));
let cursor = 0;
const timer = setInterval(() => {
  const chunk = store.output("k3", started.commandId, cursor);
  if (chunk === null) return;
  const line = `${new Date().toISOString()} +${Math.round((Date.now() - t0) / 1000)}s cursor ${cursor}→${chunk.nextCursor} state=${chunk.state}`;
  samples.push(line);
  writeFileSync(join(OUT, "samples.log"), samples.join("\n") + "\n");
  if (chunk.output !== "") writeFileSync(join(OUT, "output.log"), chunk.output, { flag: "a" });
  cursor = chunk.nextCursor;
}, 15_000);
const result = await finished;
clearInterval(timer);
const tail = store.output("k3", started.commandId, cursor);
if (tail !== null && tail.output !== "") writeFileSync(join(OUT, "output.log"), tail.output, { flag: "a" });
writeFileSync(
  join(OUT, "result.json"),
  JSON.stringify({ result, elapsedSec: Math.round((Date.now() - t0) / 1000), samples: samples.length }, null, 2),
);
console.log(JSON.stringify(result));
