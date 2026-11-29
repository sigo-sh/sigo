import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { launchDesktop } from "./desktop-fixture.ts";

// 终端 Host（SIGO-178，ADR-0017）：桌面启动时在 utilityProcess 里加载 Rust Host，开窗时主进程把一条
// MessagePort 经 preload 交给渲染端，渲染端在端口上收到 Host 握手（Host 版本与锁定的 Ghostty 提交），
// 打到开发者工具控制台，开发悬浮面板「Host」分区也显示同一版本。期望的提交与版本取自 packages/terminal-host/ghostty.json 与该提交的 build.zig.zon。

const PINNED_COMMIT = "1e5cdb865807abc990181efb8ebfa9122955cce2";

const probe = fileURLToPath(new URL("../../docs/prototypes/dual-viewer/probe.py", import.meta.url));
const hc = process.env.SIGO_TEST_HC;

let root: string | undefined;
let app: ElectronApplication | undefined;
let stopCore: (() => void) | undefined;

test.afterEach(async () => {
  await app?.close();
  try {
    stopCore?.();
  } finally {
    if (root) rmSync(root, { recursive: true, force: true });
    app = undefined;
    root = undefined;
    stopCore = undefined;
  }
});

test("渲染端经端口收到 Host 报告的版本，重载页面后重新握手 @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(60_000);
  root = mkdtempSync("/tmp/hbth-");
  app = await launchDesktop(root);
  const window = await app.firstWindow({ timeout: 10_000 });

  // Host 是独立的 utility process（崩了不带走 Companion 与窗口）。
  await expect
    .poll(() =>
      app!.evaluate(({ app: electronApp }) =>
        electronApp.getAppMetrics().map((metric) => metric.name),
      ),
    )
    .toContain("Sigo Terminal Host");

  // 首次握手可能早于这里挂上监听；重载页面会重新要一条端口，在这次上断言。
  // 同时打开开发悬浮面板，重载后面板「Host」分区也要显示同一个版本。
  await window.evaluate(() => localStorage.setItem("sigo:dev-hud", "1"));
  const greetings: string[] = [];
  window.on("console", (message) => {
    if (message.text().startsWith("终端 Host")) greetings.push(message.text());
  });
  await window.reload();
  await expect.poll(() => greetings).toHaveLength(1);
  expect(greetings[0]).toContain("终端 Host 0.1.0");
  expect(greetings[0]).toContain(`Ghostty 1.3.2-dev（${PINNED_COMMIT}）`);
  expect(greetings[0]).toContain("ReleaseFast");
  await expect(window.getByRole("complementary", { name: "开发面板" })).toContainText(
    `0.1.0 · Ghostty 1.3.2-dev（${PINNED_COMMIT.slice(0, 8)}）`,
  );
});

// 一屏带样式的画面：16 色、256 色、真彩色、粗体、反显、中文宽字符、方框线，画完不再输出。
const PALETTE = String.raw`
import sys, time
out = sys.stdout
out.write("\x1b[1mbold\x1b[0m \x1b[31mred\x1b[32m green\x1b[0m \x1b[38;5;208m256\x1b[0m \x1b[38;2;80;160;240mtruecolor\x1b[0m\r\n")
out.write("\x1b[7minverse\x1b[0m \x1b[44m blue bg \x1b[0m 中文宽字符 ┌──┐\r\n")
out.write("\x1b[2mfaint\x1b[0m \x1b[4munderline\x1b[0m \x1b[9mstrike\x1b[0m\r\n")
out.flush()
time.sleep(600)
`;

/** 画布像素（data URL）；连续两次一样才算画稳了。 */
async function stableCanvas(page: Page) {
  const canvas = page.getByRole("region", { name: "终端画面" }).first().locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  let previous = "";
  for (let attempt = 0; attempt < 40; attempt++) {
    await page.waitForTimeout(250);
    const current = await canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
    if (current === previous) return current;
    previous = current;
  }
  throw new Error("终端画面一直在变。");
}

test("开关打开时终端画面由 Host 的差分提供，与关闭时一致，主进程不经手输出 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(90_000);
  root = mkdtempSync("/tmp/hbth-");
  const base = root;
  const coreSocket = join(base, "herdr-core", "default.sock");
  const env = {
    HOME: base,
    PATH: process.env.PATH ?? "",
    XDG_RUNTIME_DIR: base,
    XDG_CONFIG_HOME: base,
    XDG_STATE_HOME: base,
    XDG_DATA_HOME: base,
    XDG_CACHE_HOME: base,
    HC_SOCKET: coreSocket,
  };
  const run = (...args: string[]) =>
    execFileSync(hc!, args, { env, cwd: base, encoding: "utf8", timeout: 10_000 });
  mkdirSync(join(base, "herdr-core"), { mode: 0o700 });
  run("server", "start");
  stopCore = () => run("server", "stop");
  writeFileSync(join(base, "palette.py"), PALETTE);
  run(
    "run",
    "--bg",
    "--no-parent",
    "--no-notify",
    "--name",
    "desktop-probe",
    "python3",
    probe,
    join(base, "probe.sock"),
  );
  run(
    "run",
    "--bg",
    "--no-parent",
    "--no-notify",
    "--name",
    "palette",
    "python3",
    join(base, "palette.py"),
  );

  // 桌面按本机扫描找到 core（不给 HC_SOCKET），与日常一样。
  app = await launchDesktop(base);
  const page = await app.firstWindow({ timeout: 10_000 });
  const evidence = process.env.SIGO_EVIDENCE_DIR;
  const shots: Record<string, Record<string, string>> = {};
  const home = page.url();
  await page.evaluate(() => localStorage.setItem("sigo:dev-hud", "1"));
  await page.reload();
  for (const mode of ["off", "on"] as const) {
    await page.evaluate((on) => {
      if (on) localStorage.setItem("sigo:debug:terminal-host", "on");
      else localStorage.removeItem("sigo:debug:terminal-host");
    }, mode === "on");
    shots[mode] = {};
    for (const name of ["desktop-probe", "palette"]) {
      await page.goto(home);
      await page.getByRole("link", { name, exact: true }).click();
      const shot = await stableCanvas(page);
      shots[mode][name] = shot;
      if (evidence)
        writeFileSync(
          join(evidence, `host-${mode}-${name}.png`),
          Buffer.from(shot.replace(/^data:image\/png;base64,/, ""), "base64"),
        );
    }
    const hud = page.getByRole("complementary", { name: "开发面板" });
    if (mode === "on") {
      // Host 路径：有差分帧，Companion 流（经主进程）收到的终端输出为 0。
      await expect(hud).toContainText("Host 链路");
      await expect(hud).toContainText(/差分帧\s*[1-9]\d* ·/);
      await expect(hud).toContainText(/经主进程的输出\s*0 B/);
    } else {
      await expect(hud).not.toContainText("Host 链路");
    }
    if (evidence) await page.screenshot({ path: join(evidence, `host-${mode}-window.png`) });
  }
  expect(shots.on?.["desktop-probe"]).toBe(shots.off?.["desktop-probe"]);
  expect(shots.on?.palette).toBe(shots.off?.palette);
});

const HISTORY = String.raw`
import sys, time
for n in range(100):
    sys.stdout.write("\x1b[3%dmH%04d\x1b[0m scrolled history line\r\n" % (n % 7 + 1, n))
sys.stdout.write("history-ready\r\n")
sys.stdout.flush()
time.sleep(3600)
`;

// 历史行数控制在旧链路（Companion 回放）也能带全的范围内，两条路径滚到顶部才可逐像素比；更长的历史旧链路
// 带不全（实测 400 行时旧链路从第 282 行起），Host 路径从第一行起都在，见 SIGO-181 证据截图。
test("回看历史：开关打开时滚到历史顶部的画面与关闭时一致（SIGO-181） @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(90_000);
  root = mkdtempSync("/tmp/hbth-");
  const base = root;
  const env = {
    HOME: base,
    PATH: process.env.PATH ?? "",
    XDG_RUNTIME_DIR: base,
    XDG_CONFIG_HOME: base,
    XDG_STATE_HOME: base,
    XDG_DATA_HOME: base,
    XDG_CACHE_HOME: base,
    HC_SOCKET: join(base, "herdr-core", "default.sock"),
  };
  const run = (...args: string[]) =>
    execFileSync(hc!, args, { env, cwd: base, encoding: "utf8", timeout: 10_000 });
  mkdirSync(join(base, "herdr-core"), { mode: 0o700 });
  run("server", "start");
  stopCore = () => run("server", "stop");
  writeFileSync(join(base, "history.py"), HISTORY);
  run(
    "run",
    "--bg",
    "--no-parent",
    "--no-notify",
    "--name",
    "history",
    "python3",
    join(base, "history.py"),
  );

  app = await launchDesktop(base);
  const page = await app.firstWindow({ timeout: 10_000 });
  const evidence = process.env.SIGO_EVIDENCE_DIR;
  const home = page.url();
  const shots: Record<string, string> = {};
  for (const mode of ["off", "on"] as const) {
    await page.evaluate((on) => {
      if (on) localStorage.setItem("sigo:debug:terminal-host", "on");
      else localStorage.removeItem("sigo:debug:terminal-host");
    }, mode === "on");
    await page.goto(home);
    await page.getByRole("link", { name: "history", exact: true }).click();
    await stableCanvas(page);
    // 滚到历史最顶上（缓存外的行由镜像向 Host 拉取，到了再重画；stableCanvas 等画面不再变）。
    const canvas = page.getByRole("region", { name: "终端画面" }).first().locator("canvas").first();
    await canvas.hover();
    for (let step = 0; step < 40; step++) await page.mouse.wheel(0, -2000);
    const shot = await stableCanvas(page);
    shots[mode] = shot;
    if (evidence)
      writeFileSync(
        join(evidence, `host-${mode}-history-top.png`),
        Buffer.from(shot.replace(/^data:image\/png;base64,/, ""), "base64"),
      );
  }
  expect(shots.on).toBe(shots.off);
});

/** 终端画面元素实际上屏的截图（PNG）；连续两次一样才算画稳了（新渲染器在 Worker 里异步加载字体后会重画）。 */
async function stableScreen(page: Page) {
  const screen = page
    .getByRole("region", { name: "终端画面" })
    .first()
    .locator("[data-terminal-view] > :first-child")
    .first();
  await expect(screen).toBeVisible({ timeout: 15_000 });
  let previous: Buffer | undefined;
  for (let attempt = 0; attempt < 40; attempt++) {
    await page.waitForTimeout(250);
    const current = await screen.screenshot();
    if (previous?.equals(current)) return current;
    previous = current;
  }
  throw new Error("终端画面一直在变。");
}

/** 两张同尺寸截图的差异（在页面里解码比较）：像素差（RGB 最大通道）超过 48 的比例与平均差。 */
async function pixelDifference(page: Page, left: Buffer, right: Buffer) {
  return page.evaluate(
    async ([a, b]) => {
      const decode = async (base64: string) => {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("取不到 2d 上下文");
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const [first, second] = await Promise.all([decode(a), decode(b)]);
      if (first.width !== second.width || first.height !== second.height)
        return { sameSize: false, strong: 1, mean: 255 };
      let strong = 0;
      let total = 0;
      for (let index = 0; index < first.data.length; index += 4) {
        let worst = 0;
        for (let channel = 0; channel < 3; channel++)
          worst = Math.max(
            worst,
            Math.abs((first.data[index + channel] ?? 0) - (second.data[index + channel] ?? 0)),
          );
        total += worst;
        if (worst > 48) strong++;
      }
      const pixels = first.width * first.height;
      return { sameSize: true, strong: strong / pixels, mean: total / pixels };
    },
    [left.toString("base64"), right.toString("base64")] as const,
  );
}

test("Rust 渲染器开关打开时，探针终端画面与现有渲染器并排一致 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !hc,
    "需要可运行 Electron 的图形会话及隔离测试用的 hc。",
  );
  test.setTimeout(90_000);
  root = mkdtempSync("/tmp/hbth-");
  const base = root;
  const env = {
    HOME: base,
    PATH: process.env.PATH ?? "",
    XDG_RUNTIME_DIR: base,
    XDG_CONFIG_HOME: base,
    XDG_STATE_HOME: base,
    XDG_DATA_HOME: base,
    XDG_CACHE_HOME: base,
    HC_SOCKET: join(base, "herdr-core", "default.sock"),
  };
  const run = (...args: string[]) =>
    execFileSync(hc!, args, { env, cwd: base, encoding: "utf8", timeout: 10_000 });
  mkdirSync(join(base, "herdr-core"), { mode: 0o700 });
  run("server", "start");
  stopCore = () => run("server", "stop");
  writeFileSync(join(base, "palette.py"), PALETTE);
  const background = ["run", "--bg", "--no-parent", "--no-notify", "--name"] as const;
  run(...background, "desktop-probe", "python3", probe, join(base, "probe.sock"));
  run(...background, "palette", "python3", join(base, "palette.py"));

  app = await launchDesktop(base);
  const page = await app.firstWindow({ timeout: 10_000 });
  const evidence = process.env.SIGO_EVIDENCE_DIR;
  const home = page.url();
  // 截图时不开开发面板：它浮在终端画面之上，会进截图。
  await page.evaluate(() => {
    localStorage.removeItem("sigo:dev-hud");
    localStorage.setItem("sigo:debug:terminal-host", "on");
  });
  const shots: Record<string, Record<string, Buffer>> = {};
  for (const mode of ["canvas", "wgpu"] as const) {
    await page.evaluate((wgpu) => {
      if (wgpu) localStorage.setItem("sigo:debug:terminal-renderer", "wgpu");
      else localStorage.removeItem("sigo:debug:terminal-renderer");
    }, mode === "wgpu");
    await page.reload();
    shots[mode] = {};
    for (const name of ["desktop-probe", "palette"]) {
      await page.goto(home);
      await page.getByRole("link", { name, exact: true }).click();
      const shot = await stableScreen(page);
      shots[mode][name] = shot;
      if (evidence) writeFileSync(join(evidence, `renderer-${mode}-${name}.png`), shot);
    }
  }
  // 新渲染器在画：开发面板「渲染器」分区有窗格与每帧耗时，没有「不可用」；终端视图里没有 2D 画布，
  // 上屏的是交给 Worker 的 OffscreenCanvas（主线程不画）。
  await page.evaluate(() => localStorage.setItem("sigo:dev-hud", "1"));
  await page.reload();
  await page.goto(home);
  await page.getByRole("link", { name: "palette", exact: true }).click();
  await stableScreen(page);
  const hud = page.getByRole("complementary", { name: "开发面板" });
  await expect(hud).toContainText("渲染器");
  await expect(hud).toContainText(/每帧（到 GPU 做完）\s*\d+\.\d+ ms 均值/);
  await expect(hud).not.toContainText("不可用");
  const contexts = await page
    .getByRole("region", { name: "终端画面" })
    .first()
    .locator("canvas")
    .evaluateAll((canvases: HTMLCanvasElement[]) =>
      canvases.map((canvas) => {
        try {
          return canvas.getContext("2d") === null ? "none" : "2d";
        } catch {
          return "offscreen";
        }
      }),
    );
  expect(contexts).toEqual(["offscreen"]);
  if (evidence) await page.screenshot({ path: join(evidence, "renderer-wgpu-window.png") });
  for (const name of ["desktop-probe", "palette"]) {
    const difference = await pixelDifference(page, shots.canvas![name]!, shots.wgpu![name]!);
    // 同一套浏览器字体栈光栅、同样的颜色解析：只剩合成取整的零星像素。画错一种颜色或漏画字形会远超这个比例。
    expect(difference.sameSize, `${name} 两边画面尺寸应相同`).toBe(true);
    expect(difference.strong, `${name} 明显不同的像素比例`).toBeLessThan(0.005);
    expect(difference.mean, `${name} 平均像素差`).toBeLessThan(2);
  }
});
