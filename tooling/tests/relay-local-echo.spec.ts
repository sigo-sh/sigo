import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { layoutRpc, startCore } from "./core-fixture.ts";
import { startLinkedEnvironment } from "./linked-environment.ts";
import { startLink } from "./throttled-link.ts";

// SIGO-191 验收：经中继、往返 150ms（Companion 与中继之间单向 75ms）时，本地预测回显让打出的字先以预测样式
// 出现，程序回显后无缝接上；shell 打字、密码提示（read -s）与 vim（普通模式 + 插入模式）都不留错误残影。
// 读「画上了什么」用常驻埋点 screenText（Rust 渲染器的视口文字，含预测字）。需要真实 core 与 shell、vim：
//   SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts relay-local-echo --project web
// 设了 SIGO_EVIDENCE_DIR 时录屏（webm）并写延迟报告 JSON。

const hc = process.env.SIGO_TEST_HC;
const ONE_WAY_MS = Number(process.env.SIGO_TEST_ONE_WAY_MS ?? 75);
const RTT_MS = ONE_WAY_MS * 2;
const FRAME_MS = 1000 / 60;
const evidenceDir = process.env.SIGO_EVIDENCE_DIR;

test.skip(!hc, "需要 SIGO_TEST_HC（真实 core）。");
// 无头 Chromium 默认没有 GPU 适配器，渲染器落到软件 WebGL2，一帧要上百毫秒，量不出「一帧」；
// 与渲染器门禁相同，开 WebGPU 并走 Metal（macOS）。
test.use({ launchOptions: { args: ["--enable-unsafe-webgpu", "--use-angle=metal"] } });

function quantile(values: readonly number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))] ?? 0;
}

/** 在隔离 core 里起一个干净的 bash（提示符固定为 `$ `）。 */
function startShell(coreRoot: string, socket: string) {
  const env = {
    PATH: process.env.PATH,
    HOME: coreRoot,
    HC_SESSION: basename(coreRoot),
    HC_SOCKET: socket,
    XDG_RUNTIME_DIR: coreRoot,
    XDG_CONFIG_HOME: coreRoot,
    XDG_STATE_HOME: coreRoot,
    XDG_DATA_HOME: coreRoot,
    XDG_CACHE_HOME: coreRoot,
  };
  const output = execFileSync(
    hc ?? "hc",
    [
      "run",
      "--bg",
      "--no-parent",
      "--no-notify",
      "--name",
      "shell",
      "env",
      "PS1=$ ",
      "TERM=xterm-256color",
      "bash",
      "--norc",
      "--noprofile",
      "-i",
    ],
    { env, cwd: coreRoot, encoding: "utf8", timeout: 10_000 },
  );
  return (JSON.parse(output) as { address: string }).address;
}

const SCREEN = '[role="region"][aria-label="终端画面"] canvas';

/** 页面里：读画布上画了什么（含预测字），以及「按下 → 画面出现期望文字」的计时器。 */
async function installProbes(page: Page) {
  await page.evaluate((selector) => {
    type Read = (canvas: Element) => Promise<string | undefined>;
    const read = () => {
      const host = Reflect.get(window, "sigoTerminalHost") as { screenText: Read } | undefined;
      const canvas = document.querySelector(selector);
      return canvas && host ? host.screenText(canvas) : Promise.resolve(undefined);
    };
    Reflect.set(window, "__screen", read);
    // 主线程一直要帧：无头 Chromium 里页面不动时合成器不出帧，渲染 Worker 的 rAF 会停到下一次有画面变化，
    // 读画面跟着干等（真实窗口里显示器按刷新率出帧，没有这个问题）。
    const spin = () => requestAnimationFrame(spin);
    spin();
    // 下一次按键的 keydown 时刻（事件时间戳，与 performance.now 同一时基）到画面出现 `expected` 的毫秒数。
    Reflect.set(
      window,
      "__watch",
      (expected: string) =>
        new Promise<number>((resolve, reject) => {
          let keyAt: number | undefined;
          addEventListener(
            "keydown",
            (event) => {
              keyAt = event.timeStamp;
            },
            { capture: true, once: true },
          );
          const deadline = performance.now() + 5000;
          const tick = async () => {
            const text = (await read()) ?? "";
            if (keyAt !== undefined && text.includes(expected))
              return resolve(performance.now() - keyAt);
            if (performance.now() > deadline) return reject(new Error(`没画出 ${expected}`));
            setTimeout(() => void tick(), 2);
          };
          void tick();
        }),
    );
    // 持续采样画面，按先后记下每次变化后的文字（查残影与闪烁用）。
    Reflect.set(window, "__sample", () => {
      const seen: string[] = [];
      let running = true;
      const tick = async () => {
        if (!running) return;
        const text = (await read()) ?? "";
        if (seen.at(-1) !== text) seen.push(text);
        setTimeout(() => void tick(), 2);
      };
      void tick();
      return () => {
        running = false;
        return seen;
      };
    });
  }, SCREEN);
}

const screen = (page: Page) =>
  page.evaluate(() => (Reflect.get(window, "__screen") as () => Promise<string | undefined>)());

const lastLine = async (page: Page) => ((await screen(page)) ?? "").split("\n").at(-1) ?? "";

/** 逐字打 `text`，每个字（空格除外）量按下到画面出现（提示符 + 已打的字）的耗时。 */
async function typeMeasured(page: Page, prefix: string, text: string) {
  const latencies: number[] = [];
  let typed = "";
  for (const char of text) {
    typed += char;
    // 画面文字每行去尾空白：空格看不出来，不计时。
    if (char === " ") {
      await page.keyboard.press("Space");
      continue;
    }
    // 先在页面里挂好计时（等 evaluate 返回再按键，免得按键先到），按完再取结果。
    await page.evaluate((expected) => {
      const watch = Reflect.get(window, "__watch") as (e: string) => Promise<number>;
      const pending = watch(expected);
      pending.catch(() => undefined);
      Reflect.set(window, "__pending", pending);
    }, `${prefix}${typed}`);
    await page.keyboard.press(char);
    latencies.push(
      await page
        .evaluate(() => Reflect.get(window, "__pending") as Promise<number>)
        .catch(async (error: unknown) => {
          throw new Error(`${String(error)}；画面：${JSON.stringify(await screen(page))}`);
        }),
    );
  }
  return latencies;
}

/** 开始采样画面；返回的函数停止并给出采样到的全部画面。 */
async function sample(page: Page) {
  await page.evaluate(() => {
    Reflect.set(window, "__stopSample", (Reflect.get(window, "__sample") as () => unknown)());
  });
  return () => page.evaluate(() => (Reflect.get(window, "__stopSample") as () => string[])());
}

test(`往返 ${RTT_MS}ms：预测回显先画出按键，shell / 密码提示 / vim 不留错误残影`, async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const root = mkdtempSync("/tmp/sigo-local-echo-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: Awaited<ReturnType<typeof startLinkedEnvironment>> | undefined;
  let link: Awaited<ReturnType<typeof startLink>> | undefined;
  const context = await browser.newContext({
    ...(evidenceDir && {
      recordVideo: { dir: join(evidenceDir, "video"), size: { width: 1280, height: 720 } },
    }),
    viewport: { width: 1280, height: 720 },
  });
  try {
    const socket = join(root, "core.sock");
    const coreRoot = join(root, "core");
    core = await startCore(coreRoot, "echo-probe", socket);
    const shell = startShell(coreRoot, socket);
    const { version } = (await layoutRpc(socket, "doc.get")).result as { version: number };
    await layoutRpc(socket, "doc.set", {
      version,
      value: {
        spaces: [
          {
            id: "echo",
            name: "回显",
            folder: "",
            tabs: [
              {
                id: "shell",
                name: "shell",
                root: { id: "shell-pane", type: "block", content: { terminal: shell } },
              },
            ],
          },
        ],
      },
    });
    linked = await startLinkedEnvironment({ browser, root, coreSocket: socket });
    const service = new URL(linked.target.service);
    link = await startLink(
      { host: service.hostname, port: Number(service.port) },
      ONE_WAY_MS,
      64 * 1024 * 1024,
    );
    linked.env.SIGO_RELAY_ORIGIN = link.origin;
    await linked.restartCompanion();

    const page = await context.newPage();
    await linked.signIn(page);
    await page.goto(linked.remoteHref);
    await linked.confirmDevices(page);
    const front = page.getByRole("region", { name: "终端画面" }).first();
    await expect(front.locator("canvas")).toBeVisible({ timeout: 60_000 });
    await installProbes(page);
    await expect.poll(() => lastLine(page), { timeout: 60_000 }).toBe("$");
    await front.press("Enter");
    // 先打一条命令让往返估计稳定（预测在往返 > 30ms 时才开）。
    await page.keyboard.type("true");
    await page.keyboard.press("Enter");
    await expect.poll(() => screen(page), { timeout: 15_000 }).toMatch(/\$ true\n\$$/u);

    // 一、shell 打字：第一个字是试探（等程序回显），确认后后续每个字按下即画。
    const command = "echo predicted-echo-ok";
    const stopTyping = await sample(page);
    const latencies = await typeMeasured(page, "$ ", command);
    await page.waitForTimeout(RTT_MS * 3);
    expect(await lastLine(page)).toBe(`$ ${command}`);
    // 预测被回显确认、换成真实格子时不闪：提示符这一行只会一个字一个字变长，从不先缩回去再长出来。
    const typingLines = (await stopTyping()).map((text) => text.split("\n").at(-1) ?? "");
    for (const [index, line] of typingLines.entries()) {
      expect(`$ ${command}`.startsWith(line), `第 ${index} 次采样「${line}」`).toBe(true);
      expect(line.length).toBeGreaterThanOrEqual(typingLines[index - 1]?.length ?? 0);
    }
    await page.keyboard.press("Enter");
    await expect.poll(() => screen(page), { timeout: 15_000 }).toMatch(/\npredicted-echo-ok\n\$$/u);
    const rest = latencies.slice(1);
    const report = {
      link: { oneWayMs: ONE_WAY_MS, rttMs: RTT_MS },
      firstKeyMs: latencies[0],
      predictedKeysMs: {
        p50: quantile(rest, 0.5),
        p95: quantile(rest, 0.95),
        max: Math.max(...rest),
        frames: { p50: quantile(rest, 0.5) / FRAME_MS, p95: quantile(rest, 0.95) / FRAME_MS },
      },
      all: latencies.map((value) => Math.round(value * 10) / 10),
    };
    console.info("预测回显延迟", JSON.stringify(report));
    // 预测出来的字在一帧左右画上（计时含读画面的一次 Worker 往返，阈值放到两帧），远快于一个往返。
    expect(report.predictedKeysMs.p50).toBeLessThan(FRAME_MS * 2);

    // 二、密码提示（关回显）：打的字一个都不画。
    await page.keyboard.type("read -s -p 'pw: ' x; echo got-$x");
    await page.keyboard.press("Enter");
    await expect.poll(() => lastLine(page), { timeout: 15_000 }).toBe("pw:");
    const stopPassword = await sample(page);
    for (const char of "hunter2") {
      await page.keyboard.press(char);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(RTT_MS * 4);
    const passwordScreens = await stopPassword();
    // 只看最后一行（提示符所在行）：除了「pw:」本身不能多出任何字。
    expect(
      passwordScreens.filter((text) => {
        const line = text.split("\n").at(-1) ?? "";
        return line.startsWith("pw:") && line !== "pw:";
      }),
    ).toEqual([]);
    await page.keyboard.press("Enter");
    await expect.poll(() => screen(page), { timeout: 15_000 }).toMatch(/\npw: got-hunter2\n\$$/u);

    // 三、vim：普通模式的移动键不画；插入模式打的字最终与文件内容一致，退出后不留残影。
    await page.keyboard.type("vim -u NONE -N");
    await page.keyboard.press("Enter");
    await expect.poll(() => screen(page), { timeout: 15_000 }).toMatch(/^\n?~/mu);
    const stopNormal = await sample(page);
    for (const char of "jjkkhhll") {
      await page.keyboard.press(char);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(RTT_MS * 4);
    const normalScreens = await stopNormal();
    expect(normalScreens.filter((text) => /[jkhl]/u.test(text.split("\n")[0] ?? ""))).toEqual([]);
    await page.keyboard.press("i");
    await page.keyboard.type("hello world", { delay: 40 });
    await page.waitForTimeout(RTT_MS * 4);
    expect(((await screen(page)) ?? "").split("\n")[0]).toBe("hello world");
    await page.keyboard.press("Escape");
    await page.keyboard.type(":q!");
    await page.keyboard.press("Enter");
    await expect.poll(() => lastLine(page), { timeout: 15_000 }).toBe("$");
    expect(await screen(page)).not.toContain("hello world");

    if (evidenceDir) {
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(join(evidenceDir, "local-echo-latency.json"), JSON.stringify(report, null, 2));
    }
  } catch (error) {
    console.info("Companion 输出", linked?.companion.output());
    throw error;
  } finally {
    await context.close().catch(() => undefined);
    await linked?.dispose().catch(() => undefined);
    await link?.close().catch(() => undefined);
    await core?.stop().catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});
