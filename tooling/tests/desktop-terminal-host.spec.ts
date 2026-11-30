import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { captureScreen, readProbe } from "./core-fixture.ts";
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
  if (process.env.SIGO_TEST_DESKTOP_EXECUTABLE) {
    expect(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged)).toBe(true);
  }
  const window = await app.firstWindow({ timeout: 10_000 });
  if (process.env.SIGO_TEST_DESKTOP_EXECUTABLE) {
    await expect(window).toHaveURL(/^sigo-local:\/\/workbench\/computers\/[0-9a-f-]{36}$/);
    await expect(window.getByRole("complementary", { name: "侧栏" })).toBeVisible();
  }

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

test("终端画面由 Host 的差分提供，画出探针与带样式的画面，主进程不经手输出 @desktop", async () => {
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
  const home = page.url();
  // 画面断言读 Rust 渲染器画上的视口文字（captureScreen 经常驻开发埋点读），像素另存为证据。
  const screen = await captureScreen(page);
  await page.evaluate(() => localStorage.setItem("sigo:dev-hud", "1"));
  await page.reload();
  const expected = {
    "desktop-probe": ["KEYS[]"],
    palette: ["bold", "red", "green", "256", "truecolor", "inverse", "中文宽字符", "underline"],
  } as const;
  for (const name of ["desktop-probe", "palette"] as const) {
    await page.goto(home);
    await page.getByRole("link", { name, exact: true }).click();
    const shot = await stableScreen(page);
    const canvas = page.getByRole("region", { name: "终端画面" }).first().locator("canvas").first();
    for (const text of expected[name])
      await expect.poll(async () => (await screen(canvas)).replace(/\s+/g, "")).toContain(text);
    if (evidence) writeFileSync(join(evidence, `host-${name}.png`), shot);
  }
  // 开发面板「Host 链路」：有差分帧，Companion 流（经主进程）收到的终端输出为 0。
  const hud = page.getByRole("complementary", { name: "开发面板" });
  await expect(hud).toContainText("Host 链路");
  await expect(hud).toContainText(/差分帧\s*[1-9]\d* ·/);
  await expect(hud).toContainText(/经主进程的输出\s*0 B/);
  if (evidence) await page.screenshot({ path: join(evidence, "host-window.png") });
});

const HISTORY = String.raw`
import sys, time
for n in range(400):
    sys.stdout.write("\x1b[3%dmH%04d\x1b[0m scrolled history line\r\n" % (n % 7 + 1, n))
sys.stdout.write("history-ready\r\n")
sys.stdout.flush()
time.sleep(3600)
`;

// 400 行历史：改造前经 Companion 回放只带得回后约 120 行（SIGO-181 实测从第 282 行起），Host 从第一行起都在。
test("回看历史：滚到顶部能看到第一行历史（SIGO-181） @desktop", async () => {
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
  const screen = await captureScreen(page);
  await page.reload();
  await page.getByRole("link", { name: "history", exact: true }).click();
  await stableScreen(page);
  const canvas = page.getByRole("region", { name: "终端画面" }).first().locator("canvas").first();
  await expect.poll(() => screen(canvas)).toContain("history-ready");
  // 滚到历史最顶上（缓存外的行由镜像向 Host 拉取，到了再重画；stableScreen 等画面不再变）。
  await canvas.hover();
  for (let step = 0; step < 60; step++) await page.mouse.wheel(0, -2000);
  const shot = await stableScreen(page);
  await expect.poll(() => screen(canvas)).toContain("H0000");
  expect(await screen(canvas)).toContain("H0001");
  if (evidence) writeFileSync(join(evidence, "host-history-top.png"), shot);
});

/** 这一页 Host 路径收到的屏幕帧数（常驻验收埋点）：新端口上收到整屏快照后才算接回。 */
function hostFrames(page: Page) {
  return page.evaluate(
    () =>
      (Reflect.get(window, "sigoTerminalHost") as { traffic: () => { frames: number } }).traffic()
        .frames,
  );
}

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

test("桌面默认由 Rust 渲染器画终端：画布交给 Worker，画面有探针内容与色板颜色 @desktop", async () => {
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
  run(...background, "palette", "python3", join(base, "palette.py"));

  app = await launchDesktop(base);
  const page = await app.firstWindow({ timeout: 10_000 });
  const evidence = process.env.SIGO_EVIDENCE_DIR;
  // 截图时不开开发面板：它浮在终端画面之上，会进截图。
  await page.evaluate(() => localStorage.removeItem("sigo:dev-hud"));
  await page.reload();
  const screen = await captureScreen(page);
  await page.getByRole("link", { name: "palette", exact: true }).click();
  const shot = await stableScreen(page);
  if (evidence) writeFileSync(join(evidence, "renderer-palette.png"), shot);
  // 终端视图里没有 2D 画布：上屏的是交给 Worker 的 OffscreenCanvas（主线程不画，SIGO-187 起默认、无开关）。
  const region = page.getByRole("region", { name: "终端画面" }).first();
  const contexts = await region.locator("canvas").evaluateAll((canvases: HTMLCanvasElement[]) =>
    canvases.map((canvas) => {
      try {
        return canvas.getContext("2d") === null ? "none" : "2d";
      } catch {
        return "offscreen";
      }
    }),
  );
  expect(contexts).toEqual(["offscreen"]);
  await expect
    .poll(async () => (await screen(region.locator("canvas").first())).replace(/\s+/g, ""))
    .toContain("truecolor");
  // 截图里确实有色板的颜色（不是只有底色）：palette.py 第一行红字 31m（#cd3131 一类），这里只看明显的红。
  const reds = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("取不到 2d 上下文");
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let count = 0;
    for (let index = 0; index < data.length; index += 4) {
      const [r = 0, g = 0, b = 0] = [data[index], data[index + 1], data[index + 2]];
      if (r > 150 && g < 90 && b < 90) count++;
    }
    return count;
  }, shot.toString("base64"));
  expect(reds).toBeGreaterThan(20);
  if (evidence) await page.screenshot({ path: join(evidence, "renderer-window.png") });
});

// Host 进程崩溃后自动重启并重接（P5，ADR-0017）：主进程按退避重启 utility process，给已开窗口补发新端口；
// 页面在新端口上重新订阅，Host 推整屏快照恢复画面；接管通道报断，下一次输入重新接管后照常写进 core。
test("Host 进程崩溃后自动重启并接回：画面恢复、按键照常写出 @desktop", async () => {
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

  app = await launchDesktop(base);
  const page = await app.firstWindow({ timeout: 10_000 });
  const evidence = process.env.SIGO_EVIDENCE_DIR;
  const screen = await captureScreen(page);
  await page.reload();
  await page.getByRole("link", { name: "desktop-probe", exact: true }).click();
  const canvas = page.getByRole("region", { name: "终端画面" }).first().locator("canvas").first();
  const probeSocket = join(base, "probe.sock");
  await expect.poll(() => screen(canvas), { timeout: 20_000 }).toContain("KEYS[]");
  const probeBefore = await readProbe(probeSocket);

  // 只杀本次测试起的那个 Host utility process（按主进程报告的 pid，不按进程名杀）。
  const hostPid = () =>
    app!.evaluate(
      ({ app: electronApp }) =>
        electronApp.getAppMetrics().find((metric) => metric.name === "Sigo Terminal Host")?.pid,
    );
  const before = await hostPid();
  expect(before).toBeTruthy();
  const framesBefore = await hostFrames(page);
  process.kill(before!, "SIGKILL");

  // 重启起来的 Host 换了个进程，页面在新端口上重新订阅并拿回整屏快照（新端口上收到新帧才算接回）。
  await expect.poll(hostPid, { timeout: 20_000 }).not.toBe(before);
  await expect.poll(() => hostFrames(page), { timeout: 20_000 }).toBeGreaterThan(framesBefore);
  await expect.poll(() => screen(canvas), { timeout: 20_000 }).toContain("KEYS[]");
  // 探针是同一个程序、没收到任何输入：恢复的是快照，不是重开了终端。
  expect(await readProbe(probeSocket)).toMatchObject({ pid: probeBefore.pid, keys: "" });

  // 接管通道随旧端口断了：下一次输入重新接管，按键照常写进 core。
  await canvas.click();
  await page.keyboard.type("x");
  await expect.poll(() => screen(canvas), { timeout: 15_000 }).toContain("KEYS[78]");
  await expect.poll(async () => (await readProbe(probeSocket)).keys).toBe("78");
  if (evidence) await page.screenshot({ path: join(evidence, "host-restart.png") });
});
