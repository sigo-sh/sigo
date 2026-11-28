// 桌面按键回显往返延迟（SIGO-162，ADR-0014「桌面协议怎么转发」）：在工作台窗口里经 `sigo-local://` 协议
// 接管一个跑 `cat` 的隔离终端，逐个发一字节输入，从查看流里等到它的回显，记下往返时间。
// 测的是渲染进程 → 主进程 → 环境服务 → core → 回到渲染进程的整条路径，与界面渲染无关。
//
// 用法（仓库根目录，先 pnpm build；要 hc 在 PATH 上）：
//   node tooling/accept/desktop-echo-latency.ts [--desktop <apps/desktop 目录>] [--samples 500]
// 对比改动前后：对另一个检出的 apps/desktop（已 build）各跑一次。core、HOME、状态目录都是临时的，结束时停掉删除。
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { _electron } from "@playwright/test";

const { values } = parseArgs({
  options: {
    desktop: { type: "string", default: "apps/desktop" },
    samples: { type: "string", default: "500" },
    /** 把每次的往返毫秒数追加写进这个文件（一行一个），便于多轮合并算分位数。 */
    out: { type: "string" },
  },
});
const desktop = resolve(values.desktop);
const samples = Number(values.samples);

const root = mkdtempSync("/tmp/sigo-latency-");
const env = {
  PATH: process.env.PATH ?? "",
  HOME: root,
  XDG_RUNTIME_DIR: root,
  XDG_CONFIG_HOME: root,
  XDG_STATE_HOME: root,
  XDG_DATA_HOME: root,
  XDG_CACHE_HOME: root,
  SIGO_STATE_DIR: join(root, "state"),
  // 离线：中继与代理都指向关闭的端口。
  SIGO_RELAY_ORIGIN: "https://127.0.0.1:1",
};
const socket = join(root, "herdr-core", "default.sock");
const hc = (...args: string[]) =>
  execFileSync("hc", args, {
    env: { ...env, HC_SOCKET: socket },
    cwd: root,
    encoding: "utf8",
    timeout: 15_000,
  });

mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
mkdirSync(join(root, "desktop"), { recursive: true });
mkdirSync(join(root, "state"), { recursive: true, mode: 0o700 });
writeFileSync(join(root, "state", "onboarding.json"), JSON.stringify({ completedAt: 0 }));
hc("server", "start");
let app: Awaited<ReturnType<typeof _electron.launch>> | undefined;
try {
  const { address } = JSON.parse(
    hc("run", "--bg", "--no-parent", "--no-notify", "--name", "echo", "cat"),
  ) as { address: string };
  app = await _electron.launch({
    executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
      cwd: desktop,
      encoding: "utf8",
    }).trim(),
    args: [desktop, `--user-data-dir=${join(root, "desktop")}`, "--use-mock-keychain"],
    env,
  });
  const page = await app.firstWindow({ timeout: 15_000 });
  const times = await page.evaluate(
    async ({ address, samples }) => {
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- 这段在渲染进程里执行，不能引用外层。
      const post = (path: string, body: unknown, signal?: AbortSignal) =>
        fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          ...(signal && { signal }),
        });
      let coreId: string | undefined;
      for (let attempt = 0; !coreId && attempt < 100; attempt++) {
        const reply = await post("/api/terminals", {});
        if (reply.ok) {
          const directory = (await reply.json()) as {
            cores: { coreId: string; terminals: { address: string }[] }[];
          };
          coreId = directory.cores.find(({ terminals }) =>
            terminals.some((terminal) => terminal.address === address),
          )?.coreId;
        }
        if (!coreId) await new Promise((done) => setTimeout(done, 200));
      }
      if (!coreId) throw new Error("没有读到隔离终端。");
      const environmentId = document.querySelector<HTMLMetaElement>(
        'meta[name="sigo-local-environment"]',
      )?.content;
      const stream = new AbortController();
      const observed = await post(
        "/api/observe",
        { reference: { environmentId, coreId, address } },
        stream.signal,
      );
      const reader = observed.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let text = "";
      let control: { streamId: string; generation: string } | undefined;
      const { promise: controlReady, resolve: controlArrived } = Promise.withResolvers<void>();
      const waiting: { token: string; done: () => void }[] = [];
      void (async () => {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buffer += value;
          let end;
          while ((end = buffer.indexOf("\n")) >= 0) {
            const event = JSON.parse(buffer.slice(0, end)) as {
              kind: string;
              data?: string;
              streamId?: string;
              generation?: string;
            };
            buffer = buffer.slice(end + 1);
            if (event.kind === "control" && event.streamId && event.generation) {
              control = { streamId: event.streamId, generation: event.generation };
              controlArrived();
            }
            if (event.kind === "data" && event.data) {
              text += atob(event.data);
              for (const wait of waiting.splice(0))
                if (text.includes(wait.token)) wait.done();
                else waiting.push(wait);
            }
          }
        }
      })();
      await controlReady;
      if (!control) throw new Error("没有收到控制事件。");
      const taken = await post("/api/terminal/control", {
        ...control,
        grid: { cols: 120, rows: 40 },
      });
      const { receipt } = (await taken.json()) as { receipt: string };
      const times: number[] = [];
      for (let index = 0; index < samples + 50; index++) {
        // 每次一个新记号；tty 回显里出现它就算回来了。带回车结束这一行：规范模式的行缓冲有上限，攒满后不再回显。
        const token = `${String.fromCharCode(97 + (index % 26))}${index}.`;
        const echoed = new Promise<void>((done) => waiting.push({ token, done }));
        const started = performance.now();
        const sent = await post("/api/terminal/input", {
          ...control,
          receipt,
          command: { kind: "data", data: btoa(`${token}\r`) },
        });
        if (!sent.ok) throw new Error(`输入失败 ${sent.status}`);
        await echoed;
        // 前 50 次预热不计。
        if (index >= 50) times.push(performance.now() - started);
      }
      stream.abort();
      return times;
    },
    { address, samples },
  );
  if (values.out) appendFileSync(values.out, times.map((time) => `${time}\n`).join(""));
  const sorted = times.toSorted((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
  console.log(
    JSON.stringify({
      desktop,
      samples: sorted.length,
      p50: +at(0.5).toFixed(3),
      p95: +at(0.95).toFixed(3),
      p99: +at(0.99).toFixed(3),
    }),
  );
} finally {
  await app?.close();
  try {
    hc("server", "stop");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
