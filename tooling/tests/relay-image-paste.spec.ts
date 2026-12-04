import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { multiChunkPng, pastedPath, pasteImage } from "./clipboard-image-fixture.ts";
import { pauseCoreChunk } from "./clipboard-machine-fixture.ts";
import { runDevices } from "./companion-fixture.ts";
import { cleanUp, coreRpc, evidenceDir, startCore } from "./core-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

// ADR-0027 图片粘贴经中继（SIGO-300 / SIGO-293）：受信浏览器打开远程电脑，图片切成带 seq 的 image 记录，
// 走同一条数据通道，经中继端到端加密隧道送到 Companion，再由 core 落盘、把路径作为一次括号粘贴写进 PTY。
// 真实隔离 core + 本地 Worker（账号 + 中继）+ `sigo login` 挂到账号的真实 Companion。
//   SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts tooling/tests/relay-image-paste.spec.ts --project web

test.skip(!process.env.SIGO_TEST_HC, "需要受信浏览器和隔离真实 core");

const image = multiChunkPng(21000);
const terminal = "relay-clipboard";

async function enter(page: Page, linked: LinkedEnvironment) {
  await linked.signIn(page);
  await page.goto(linked.remoteHref);
  await page.getByRole("link", { name: terminal, exact: true }).click();
  await linked.confirmDevices(page);
  const output = page.getByRole("region", { name: "Terminal screen" }).first();
  const input = page.getByRole("textbox", { name: "Terminal input" });
  await expect(output).toBeVisible({ timeout: 15_000 });
  await output.press("Enter");
  await expect(input).toBeFocused();
  return input;
}

for (const scenario of ["成功", "撤权"] as const) {
  test(`受信浏览器经中继粘贴图片：${scenario} @image-paste-web`, async ({ page, browser }) => {
    test.setTimeout(60_000);
    const root = mkdtempSync("/tmp/sigo-relay-image-");
    const coreRoot = join(root, "core 终端");
    const filesDir = join(coreRoot, "herdr-core", "core 终端", "files", "t7");
    const files = () => (existsSync(filesDir) ? readdirSync(filesDir) : []);
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    let linked: LinkedEnvironment | undefined;
    let proxy: Awaited<ReturnType<typeof pauseCoreChunk>> | undefined;
    let held = false;
    try {
      const started = await startCore(coreRoot, terminal, undefined, { mode: "bracketed-paste" });
      core = started;
      // 撤权：扣住 core 的第一片落盘，上传停在中途（core 已建暂存），再在电脑上撤销这台设备。
      if (scenario === "撤权")
        proxy = await pauseCoreChunk(join(root, "forward.sock"), core.socketPath, () => {
          held = true;
        });
      linked = await startLinkedEnvironment({
        browser,
        root,
        coreSocket: proxy?.socket ?? core.socketPath,
      });
      const input = await enter(page, linked);
      // 先等一个按键送达：经中继的挂载与接管都已落定，再开始粘贴。
      await input.press("z");
      await expect.poll(async () => (await started.probe()).keys).toMatch(/7a$/u);
      const before = await core.probe();
      let expectedKeys = before.keys;
      let landedPath: string | undefined;

      await pasteImage(input, image);
      if (scenario === "成功") {
        await expect
          .poll(async () => (await started.probe()).keys.length)
          .toBeGreaterThan(before.keys.length);
        expectedKeys = (await core.probe()).keys;
        // 路径只写一次：新增字节恰好是一段括号粘贴，解析出的文件即原图。
        landedPath = pastedPath(before.keys, expectedKeys);
        expect(readFileSync(landedPath)).toEqual(image);
        await input.press("y");
        expectedKeys += "79";
        await expect(
          page.getByText(
            "Could not confirm whether the image path was delivered. Check the terminal first.",
          ),
        ).toHaveCount(0);
        await expect
          .poll(started.probe)
          .toMatchObject({ pid: before.pid, grid: before.grid, keys: expectedKeys });
        expect(
          (await coreRpc(core.socketPath, "terminal.kill", { terminal: "t7" })).error,
        ).toBeUndefined();
        expect(
          (await coreRpc(core.socketPath, "terminal.rm", { terminal: "t7" })).error,
        ).toBeUndefined();
        await expect.poll(files).toEqual([]);
      } else {
        await expect.poll(() => held).toBe(true);
        await expect.poll(files).toEqual([expect.stringMatching(/^\.hc-put-/u)]);
        const listed = runDevices(linked.env);
        expect(listed.code).toBe(0);
        const [device] = [...listed.output.matchAll(/^\s*([0-9a-f]{12})\s/gm)];
        if (!device?.[1]) throw new Error("缺少已确认设备");
        expect(runDevices(linked.env, "revoke", device[1]).code).toBe(0);
        await expect(page.getByText("revoked on this computer")).toBeVisible();
        // 撤权即回收：暂存被丢弃、不落盘，PTY 收不到路径。
        await expect.poll(files).toEqual([]);
        await expect.poll(started.probe).toMatchObject({ pid: before.pid, keys: expectedKeys });
      }
      writeFileSync(
        join(evidenceDir("SIGO-282"), `relay-image-${scenario}.json`),
        JSON.stringify(
          {
            before,
            expectedKeys,
            landedBytes: landedPath ? image.length : undefined,
            files: files(),
            web: linked.remoteHref,
            relay: linked.target.service.origin,
          },
          null,
          2,
        ),
      );
    } finally {
      await cleanUp(
        () => linked?.dispose(),
        () => proxy?.stop(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
}
