import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { multiChunkPng, pastedPath, pasteImage } from "./clipboard-image-fixture.ts";
import { runDevices } from "./companion-fixture.ts";
import {
  captureScreen,
  cleanUp,
  coreRpc,
  evidenceDir,
  layoutRpc,
  startCore,
} from "./core-fixture.ts";
import { environmentRequest } from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

test.skip(!process.env.SIGO_TEST_HC, "需要受信浏览器和隔离真实 core");

const image = multiChunkPng(21000);
const commandCount = 4;
const plaintextMarker = image.subarray(3000, 3048).toString("base64");
const terminal = "relay-clipboard";

async function enter(page: Page, linked: LinkedEnvironment, hasLayout = false) {
  await linked.signIn(page);
  await page.goto(linked.remoteHref);
  if (!hasLayout) await page.getByRole("link", { name: terminal, exact: true }).click();
  await linked.confirmDevices(page);
  return focusInput(page);
}

async function focusInput(page: Page) {
  const output = page.getByRole("region", { name: "终端画面" }).first();
  const input = page.getByRole("textbox", { name: "终端输入" });
  await expect(output).toBeVisible({ timeout: 15_000 });
  await output.press("Enter");
  await expect(input).toBeFocused();
  return { output, input };
}

async function seedTabs(socket: string, other: string | undefined) {
  if (!other) throw new Error("缺少用于切换的隔离终端");
  const layout = (await layoutRpc(socket, "doc.get")).result as { version: number };
  const tabs = ["t7", other].map((address, index) => ({
    id: `tab-${index}`,
    name: index === 0 ? "原窗格" : "另一窗格",
    root: { id: `pane-${index}`, type: "block", content: { terminal: address } },
  }));
  const reply = await layoutRpc(socket, "doc.set", {
    version: layout.version,
    value: { spaces: [{ id: "clipboard", name: "图片粘贴", folder: "", tabs }] },
  });
  expect(reply.error).toBeUndefined();
}

type Pause = "first-ack" | "finish" | "final-ack" | "none";
type Hold = { release(): void; cut(): Promise<void> };

/** 中继边界只观察二进制帧。凭首块长度区分本次上传和测试环境里其余小请求。 */
async function inspectWire(page: Page, pauses: readonly Pause[], keepUploadOnBlur: boolean) {
  const holds = new Map<number, Hold>();
  let commands = 0;
  let uploads = 0;
  const sizes: number[] = [];
  let containsPlaintext = false;
  await page.routeWebSocket(/\/v1\/environments\/[^/]+\/browser$/u, (browser) => {
    const relay = browser.connectToServer();
    let upload = 0;
    let uploadCommands = 0;
    let buffered: (string | Buffer)[] | undefined;
    let closeAfterRelease: (() => Promise<void>) | undefined;
    relay.onClose((code, reason) => {
      function forwardClose() {
        return browser.close({ ...(code !== undefined && { code }), ...(reason && { reason }) });
      }
      if (buffered) closeAfterRelease = forwardClose;
      else return forwardClose();
    });
    const cut = async () => {
      await relay.close({ code: 1011, reason: "test disconnect" });
      await browser.close({ code: 1011, reason: "test disconnect" });
    };
    browser.onMessage((message) => {
      if (!upload && typeof message !== "string" && message.length > 32_768) {
        upload = ++uploads;
        // 保留中继侧连接，以便区分服务端租约取消和浏览器失焦取消。
        if (keepUploadOnBlur) browser.onClose(() => undefined);
      }
      if (!upload) return relay.send(message);
      const pause = pauses[upload - 1];
      commands++;
      uploadCommands++;
      if (
        (pause === "first-ack" && uploadCommands === 1) ||
        (pause === "final-ack" && uploadCommands === commandCount)
      )
        buffered = [];
      if (typeof message === "string") containsPlaintext = true;
      else {
        sizes.push(message.length);
        containsPlaintext ||= [
          plaintextMarker,
          "sigosigosigo",
          '"kind":"begin"',
          '"kind":"finish"',
        ].some((text) => message.includes(text));
      }
      if (pause === "finish" && uploadCommands === commandCount) {
        holds.set(upload, { release: () => relay.send(message), cut });
      } else relay.send(message);
    });
    relay.onMessage((message) => {
      if (!buffered) return browser.send(message);
      // 心跳和结束帧都只有 1 字节类型及 16 字节 GCM 标记。
      // 心跳先到也不算就绪，暂停期间的所有帧都按原顺序释放。
      buffered.push(message);
      if (holds.has(upload) || typeof message === "string" || message.length <= 17) return;
      const pending = buffered;
      holds.set(upload, {
        release() {
          buffered = undefined;
          for (const frame of pending) browser.send(frame);
          void closeAfterRelease?.();
        },
        cut,
      });
    });
  });
  return {
    held: (upload = 1) => holds.get(upload),
    commands: () => commands,
    measurements: () => ({ sizes, containsPlaintext, uploads, commands }),
  };
}

async function waitForPaste(probe: Awaited<ReturnType<typeof startCore>>["probe"], before: string) {
  await expect.poll(async () => (await probe()).keys.length).toBeGreaterThan(before.length);
  const written = await probe();
  expect(readFileSync(pastedPath(before, written.keys))).toEqual(image);
  return written.keys;
}

async function waitForScreenRecovery(page: Page, linked: LinkedEnvironment) {
  const lostBar = page.locator('[data-slot="pane-lost-bar"]');
  try {
    await linked.site.service.restart(async () => {
      await expect(lostBar).toBeVisible({ timeout: 20_000 });
      await page.context().setOffline(true);
    });
    // 设备恢复网络时，环境的出站隧道也已经可以握手。
    await expect(async () => {
      const reply = await environmentRequest(linked.target, "/api/challenge", {
        purpose: "connect",
      });
      expect(reply.status).toBe(200);
    }).toPass({ timeout: 20_000 });
  } finally {
    await page.context().setOffline(false);
  }
  await expect(lostBar).toHaveCount(0, { timeout: 30_000 });
  return focusInput(page);
}

for (const scenario of [
  "成功",
  "输入",
  "切窗格",
  "第二设备",
  "撤权",
  "断线",
  "坏格式",
  "明确未写入",
  "完成命令在途时键入",
  "新粘贴取代旧结果",
  "回执丢失",
] as const) {
  test(`受信浏览器经中继粘贴图片：${scenario}`, async ({ page, browser }) => {
    test.setTimeout(scenario === "回执丢失" ? 80_000 : 45_000);
    const root = mkdtempSync("/tmp/sigo-268-review-image-");
    const coreRoot = join(root, "core 终端");
    const filesDir = join(coreRoot, "herdr-core", "core 终端", "files", "t7");
    const files = () => (existsSync(filesDir) ? readdirSync(filesDir) : []);
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    let linked: LinkedEnvironment | undefined;
    let other: Awaited<ReturnType<typeof browser.newContext>> | undefined;
    try {
      const started = await startCore(coreRoot, terminal, undefined, {
        mode: "bracketed-paste",
        extraTerminals: scenario === "切窗格" ? ["switch-target"] : [],
      });
      core = started;
      if (scenario === "切窗格") await seedTabs(core.socketPath, core.extraAddresses[0]);
      const environment = await startLinkedEnvironment({
        browser,
        root,
        coreSocket: core.socketPath,
      });
      linked = environment;
      const screen = await captureScreen(page);
      const pause =
        scenario === "回执丢失" || scenario === "新粘贴取代旧结果"
          ? "final-ack"
          : scenario === "明确未写入" || scenario === "完成命令在途时键入"
            ? "finish"
            : scenario === "坏格式"
              ? "none"
              : "first-ack";
      const wire = await inspectWire(
        page,
        scenario === "新粘贴取代旧结果" ? [pause, "first-ack"] : [pause],
        scenario === "第二设备",
      );
      if (scenario === "坏格式")
        await page.addInitScript({
          path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
        });
      const { input, output } = await enter(page, linked, scenario === "切窗格");
      let otherInput;
      if (scenario === "第二设备") {
        other = await browser.newContext({ viewport: { width: 920, height: 620 } });
        const second = await other.newPage();
        otherInput = (await enter(second, linked)).input;
        const beforeSecond = await core.probe();
        await otherInput.press("b");
        await expect.poll(started.probe).toMatchObject({ keys: beforeSecond.keys + "62" });
        expect([...runDevices(linked.env).output.matchAll(/^\s*[0-9a-f]{12}\s/gm)]).toHaveLength(2);
        const secondGrid = (await core.probe()).grid;
        await page.bringToFront();
        const previous = await core.probe();
        await input.press("a");
        await expect.poll(started.probe).toMatchObject({ keys: previous.keys + "61" });
        await expect.poll(async () => (await started.probe()).grid).not.toEqual(secondGrid);
      }
      const before = await core.probe();
      const payload = Buffer.from(image);
      if (scenario === "坏格式") {
        const last = payload.length - 1;
        payload.writeUInt8(payload.readUInt8(last) ^ 1, last);
      }
      await pasteImage(input, payload);
      if (pause !== "none") await expect.poll(() => wire.held()).toBeTruthy();
      const hold = wire.held();
      if (pause === "first-ack") {
        const parts = files();
        expect(parts).toEqual([expect.stringMatching(/^\.hc-put-/u)]);
        expect(statSync(join(filesDir, parts[0] ?? "")).size).toBe(32768);
        expect(wire.commands()).toBe(1);
        expect(await core.probe()).toMatchObject({ pid: before.pid, keys: before.keys });
      }
      let expectedKeys = before.keys;
      let landedBytes: number | undefined;
      if (scenario === "成功" || scenario === "回执丢失") {
        if (scenario === "成功") hold?.release();
        expectedKeys = await waitForPaste(started.probe, before.keys);
        landedBytes = image.length;
        if (scenario === "回执丢失") {
          await hold?.cut();
          await expect(page.getByText("无法确认图片路径是否送达。请先检查终端。")).toBeVisible();
          const terminalUrl = page.url();
          const reconnected = await waitForScreenRecovery(page, linked);
          expect(page.url()).toBe(terminalUrl);
          expect(await core.probe()).toMatchObject({ keys: expectedKeys, pid: before.pid });
          await reconnected.input.press("y");
        } else await input.press("y");
        expectedKeys += "79";
        await expect.poll(started.probe).toMatchObject({ grid: before.grid, keys: expectedKeys });
      } else if (scenario === "新粘贴取代旧结果") {
        const unknown = page.getByText("无法确认图片路径是否送达。请先检查终端。");
        const firstKeys = await waitForPaste(started.probe, before.keys);
        await expect(unknown).toHaveCount(0);
        await pasteImage(input, image);
        await expect.poll(() => wire.held(2)).toBeTruthy();
        // 旧操作被取代后已结算，新操作还停在首块回执。
        await expect(unknown).toHaveCount(0);
        wire.held(2)?.release();
        expectedKeys = await waitForPaste(started.probe, firstKeys);
        await expect(unknown).toHaveCount(0);
        landedBytes = image.length;
      } else if (scenario === "完成命令在途时键入") {
        // 完成命令已离开浏览器，仍未到 Companion。继续键入必须回收暂存。
        expect(files()).toEqual([expect.stringMatching(/^\.hc-put-/u)]);
        await input.press("x");
        expectedKeys += "78";
        await expect(page.getByText("无法确认图片路径是否送达。请先检查终端。")).toBeVisible();
      } else if (scenario === "明确未写入") {
        if (!before.pid) throw new Error("缺少真实探针 PID");
        process.kill(before.pid, "SIGUSR1");
        await expect
          .poll(() => screen(output.locator("canvas").first()))
          .toContain("PASTE-MODE-OFF");
        hold?.release();
        await expect(page.getByText("图片已上传，但路径没有写入终端。")).toBeVisible();
        expect(await core.probe()).toMatchObject({ keys: before.keys });
        const [landed] = files();
        expect(landed).toMatch(/sigo-clipboard/u);
        expect(readFileSync(join(filesDir, landed ?? ""))).toEqual(image);
        landedBytes = image.length;
      } else if (scenario === "坏格式") {
        const error = page.getByRole("alert").filter({ hasText: "图片格式无效或不受支持" });
        await expect(error).toBeVisible();
        expect(
          await error.evaluate(async (element) => {
            const { axe } = window as typeof window & {
              axe: { run(context: Element, options: unknown): Promise<{ violations: unknown[] }> };
            };
            const { violations } = await axe.run(element, {
              runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
            });
            return violations;
          }),
        ).toEqual([]);
        await error.screenshot({
          path: join(evidenceDir("SIGO-268"), "review-relay-image-format-error.png"),
        });
        await input.evaluate((element) => {
          const clipboardData = new DataTransfer();
          clipboardData.items.add(
            new File([new Uint8Array(8 * 1024 * 1024 + 1)], "超限.png", { type: "image/png" }),
          );
          element.dispatchEvent(
            new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
          );
        });
        const tooLarge = page.getByText("未能上传图片。单张图片不能超过 8 MiB。");
        await expect(tooLarge).toBeVisible();
        expect(files()).toEqual([]);
        await pasteImage(input, image);
        expectedKeys = await waitForPaste(started.probe, before.keys);
        await expect(tooLarge).toHaveCount(0);
        landedBytes = image.length;
      } else if (scenario === "输入") {
        if (!before.pid) throw new Error("缺少真实探针 PID");
        process.kill(before.pid, "SIGUSR2");
        await expect
          .poll(() => screen(output.locator("canvas").first()))
          .toContain("OUTPUT-DURING-UPLOAD");
        expect(wire.commands()).toBe(1);
        expect(files()).toEqual([expect.stringMatching(/^\.hc-put-/u)]);
        await input.press("x");
        expectedKeys += "78";
        await expect
          .poll(() => screen(output.locator("canvas").first()))
          .toContain(`KEYS[${expectedKeys}]`);
      } else if (scenario === "切窗格") {
        await page.getByRole("tab", { name: "另一窗格", exact: true }).click();
        await page.getByRole("tab", { name: "原窗格", exact: true }).click();
        const returned = await focusInput(page);
        await returned.input.press("y");
        expectedKeys += "79";
      } else if (scenario === "第二设备") {
        if (!otherInput) throw new Error("缺少第二个受信浏览器");
        await otherInput.press("z");
        expectedKeys += "7a";
        await expect.poll(started.probe).toMatchObject({ keys: expectedKeys });
        await expect.poll(async () => (await started.probe()).grid).not.toEqual(before.grid);
        await expect.poll(files).toEqual([]);
        await hold?.cut();
      } else if (scenario === "撤权") {
        const listed = runDevices(linked.env);
        expect(listed.code).toBe(0);
        const [device] = [...listed.output.matchAll(/^\s*([0-9a-f]{12})\s/gm)];
        if (!device?.[1]) throw new Error("缺少已确认设备");
        expect(runDevices(linked.env, "revoke", device[1]).code).toBe(0);
        await expect(page.getByText("已在电脑上被撤销")).toBeVisible();
      } else {
        await hold?.cut();
        await expect(page.getByText("未能完成图片上传。路径没有写入终端。")).toBeVisible();
        await input.press("y");
        expectedKeys += "79";
      }

      if (landedBytes === undefined) await expect.poll(files).toEqual([]);
      else {
        expect(
          (await coreRpc(core.socketPath, "terminal.kill", { terminal: "t7" })).error,
        ).toBeUndefined();
        expect(
          (await coreRpc(core.socketPath, "terminal.rm", { terminal: "t7" })).error,
        ).toBeUndefined();
        await expect.poll(files).toEqual([]);
      }
      if (landedBytes === undefined)
        await expect.poll(started.probe).toMatchObject({ pid: before.pid, keys: expectedKeys });
      const measurements = wire.measurements();
      expect(measurements.containsPlaintext).toBe(false);
      const attempts = scenario === "坏格式" || scenario === "新粘贴取代旧结果" ? 2 : 1;
      expect(measurements.uploads).toBe(attempts);
      expect(measurements.commands).toBe(
        pause === "first-ack" && scenario !== "成功" ? 1 : attempts * commandCount,
      );
      expect(Math.max(...measurements.sizes)).toBeLessThan(64 * 1024);
      writeFileSync(
        join(evidenceDir("SIGO-268"), `review-relay-image-${scenario}.json`),
        JSON.stringify(
          {
            before,
            expectedKeys,
            landedBytes,
            files: files(),
            ...measurements,
            coreSocket: core.socketPath,
            web: linked.remoteHref,
            relay: linked.target.service.origin,
            companion: await linked.companion.origin,
          },
          null,
          2,
        ),
      );
    } finally {
      await cleanUp(
        () => other?.close(),
        () => linked?.dispose(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
}
