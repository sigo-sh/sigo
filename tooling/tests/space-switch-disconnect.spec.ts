import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";
import { z } from "zod";

import { installApiProbe } from "./api-probe.ts";
import { cleanUp, evidenceDir, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { captureWorkbench, classifyWorkbench, spaceRowHover } from "./space-switch-frames.ts";
import { writeProbeSpaces } from "./space-switch-probe-layout.ts";
import { referenceFrame, watchSwitch, type Stamp } from "./space-switch-timing.ts";

function freezeOwnedCore(status: string, socket: string, out: string) {
  const { pid } = z.object({ pid: z.number().int().positive() }).parse(JSON.parse(status));
  const owns = () => {
    const files = execFileSync("/usr/sbin/lsof", ["-a", "-p", String(pid), "-U", "-Fn"], {
      encoding: "utf8",
    });
    if (!files.split("\n").includes("n" + socket)) throw new Error("隔离进程未持有本次 socket");
    return files;
  };
  const identity = () =>
    execFileSync("ps", ["-p", String(pid), "-o", "lstart=,command="], { encoding: "utf8" }).trim();
  const original = identity();
  writeFileSync(
    join(out, "归属.json"),
    JSON.stringify({ pid, socket, status: JSON.parse(status), original, files: owns() }),
  );
  let frozen = true;
  const resume = () => {
    if (!frozen) return;
    if (identity() !== original) throw new Error("core 进程身份已变化");
    owns();
    process.kill(pid, "SIGCONT");
    frozen = false;
    clearTimeout(timer);
  };
  const timer = setTimeout(resume, 45_000);
  process.kill(pid, "SIGSTOP");
  return resume;
}

for (const phase of ["准备中", "待接管"]) {
  test(`隔离 core 在${phase}失联，恢复后没有迟到发布或旧输入 @desktop`, async () => {
    test.skip(
      process.platform !== "darwin" ||
        !process.env.SIGO_TEST_HC ||
        process.env.SIGO_TEST_DESKTOP !== "1",
      "需 macOS 隔离桌面及真实 core",
    );
    test.setTimeout(100_000);
    const out = mkdtempSync(join(evidenceDir("SIGO-215"), phase + "-"));
    const root = mkdtempSync("/tmp/sigo-switch-lost-");
    mkdirSync(join(root, "herdr-core"));
    const socket = join(root, "herdr-core", "default.sock");
    let app: ElectronApplication | undefined;
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    let resume: (() => void) | undefined;
    try {
      core = await startCore(join(root, "core"), "alpha", socket, {
        extraTerminals: ["bravo", "charlie"],
        sceneMarkers: true,
      });
      if (!core.serverStatus) throw new Error("缺少真实 core");
      const probes = () => Promise.all([core!.probe(), core!.probeExtra!(0), core!.probeExtra!(1)]);
      const ids = ["AAAA", "BBBB", "CCCC"];
      const addresses = ["t7", ...core.extraAddresses];
      await writeProbeSpaces(socket, ids, addresses);
      app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
      const page = await app.firstWindow();
      const api = await installApiProbe(page);
      await page.addInitScript(watchSwitch);
      await page.evaluate(() => localStorage.setItem("sigo:debug:space-switch", "canvas-hot"));
      await page.reload();
      const row = (id: string) => page.locator(`[data-slot=space-row][data-space-id="${id}"]`);
      const input = (id: string) => page.locator(`[data-scene-space="${id}"] textarea`);
      // 等活动窗格真正接管后，用一个已知字节建立 A 的输入基线。
      await expect
        .poll(async () => (await core!.probe()).grid, { timeout: 15_000 })
        .not.toEqual([200, 120]);
      await input("AAAA").press("a");
      await expect.poll(async () => (await core!.probe()).keys).toBe("61");
      const read = () => page.evaluate(() => Reflect.get(window, "switchStamps") as Stamp[]);
      const rowRegions = Object.fromEntries(
        await Promise.all(
          ["AAAA", "BBBB"].map(async (id) => {
            const box = await row(id).boundingBox();
            if (!box) throw Error("侧栏不可见");
            return [
              id === "BBBB" ? "目标侧栏背景" : "侧栏选中背景",
              { x: box.x + 115, y: box.y + 5, width: 10, height: 4 },
            ];
          }),
        ),
      );
      const hover = await spaceRowHover(page);
      const originalAddress = page.url();
      const old = await referenceFrame(page);
      const before = await probes();
      const keys = async () => (await probes()).map((p) => p.keys);
      const initial = before.map((p) => p.keys);
      if (phase === "准备中")
        await page.evaluate(() => Reflect.set(window, "holdHotReceipt", true));
      else await api.hold("/api/terminal/control");
      const stop = await captureWorkbench(page);
      await row("BBBB").press("Enter");
      if (phase === "准备中") {
        await page.waitForFunction(
          () => (Reflect.get(window, "heldSceneReceipts") as () => number)() > 0,
        );
        await expect(page.locator('[data-preparing][data-scene-space="BBBB"]')).toBeAttached();
        await expect(row("AAAA")).toHaveAttribute("aria-pressed", "true");
        await input("AAAA").dispatchEvent("compositionend", { data: "旧" });
      } else {
        await expect.poll(() => api.held()).toBe(1);
        await expect(input("BBBB")).toBeFocused();
        await page.keyboard.type("Q");
      }
      expect(await keys()).toEqual(initial);
      resume = freezeOwnedCore(core.serverStatus(), socket, out);
      const lost = page.getByRole("region", { name: "连不上本机 core" });
      await expect(lost).toContainText(socket + " 没有响应", { timeout: 20_000 });
      const failure = phase === "准备中" ? /工作台连接中断/ : /工作台连接中断|目标终端已失去输入权/;
      await expect(page.getByText(failure)).toBeVisible();
      await page.screenshot({ path: join(out, "失联.png") });
      const selected = phase === "准备中" ? "AAAA" : "BBBB";
      await expect(row(selected)).toHaveAttribute("aria-pressed", "true");
      if (phase === "准备中")
        await page.evaluate(() => (Reflect.get(window, "releaseHotReceipt") as () => void)());
      else await api.release();
      await page.keyboard.type("X");
      await page.evaluate(
        () =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
      );
      const offline = await probes();
      expect(offline.map((p) => p.keys)).toEqual(initial);
      resume();
      await expect(lost).toHaveCount(0, { timeout: 40_000 });
      await expect(row(selected)).toHaveAttribute("aria-pressed", "true");
      // 给旧请求跨过恢复轮询和多个绘制周期，观察所有中间发布和真实 PTY。
      await page.waitForTimeout(800);
      if (phase === "准备中") expect(page.url()).toBe(originalAddress);
      else expect(new URL(page.url()).searchParams.get("space")).toBe(selected);
      const stages = await read();
      const frames = await stop();
      for (const [i, f] of frames.entries()) writeFileSync(join(out, `帧-${i}.png`), f.png);
      const restored = await probes();
      writeFileSync(
        join(out, "恢复.json"),
        JSON.stringify(
          { before, offline, restored, stages, url: page.url(), frames: frames.map((f) => f.time) },
          null,
          2,
        ),
      );
      expect(stages.filter((s) => s.phase === "selected" && s.target === "BBBB")).toHaveLength(
        phase === "准备中" ? 0 : 1,
      );
      expect(stages.filter((s) => s.phase === "published" && s.target === "BBBB")).toHaveLength(
        phase === "准备中" ? 0 : 1,
      );
      expect(restored.map((p) => p.pid)).toEqual(before.map((p) => p.pid));
      expect(restored.map((p) => p.keys)).toEqual(initial);
      if (phase === "待接管") {
        await row("AAAA").press("Enter");
        await expect(input("AAAA")).toBeFocused();
      }
      await row("BBBB").press("Enter");
      await expect(input("BBBB")).toBeFocused();
      await page.keyboard.type("R");
      await expect.poll(keys).toEqual([initial[0], initial[1] + "52", initial[2]]);
      const current = await referenceFrame(page);
      const classify = classifyWorkbench(old, current, rowRegions, hover);
      const labels = frames.map((f) => ({ time: f.time, labels: classify(f.png) }));
      writeFileSync(join(out, "侧栏像素.json"), JSON.stringify(labels, null, 2));
      if (phase === "准备中")
        expect(labels.every((s) => Object.values(s.labels).every((l) => l === "旧"))).toBe(true);
      writeFileSync(join(out, "新输入.json"), JSON.stringify(await probes()));
    } finally {
      await cleanUp(
        () => resume?.(),
        () => app?.close(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
}
