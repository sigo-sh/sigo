import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { cleanUp, evidenceDir, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";

for (const enhanced of [false, true]) {
  const mode = enhanced ? "kitty" : "legacy";
  test(`桌面同机 Ctrl+V 按 ${mode} 键盘模式写入真实 PTY @desktop`, async () => {
    test.skip(
      process.env.SIGO_TEST_DESKTOP !== "1" ||
        !process.env.SIGO_TEST_HC ||
        !["darwin", "linux"].includes(process.platform),
      "需要 macOS 或 Linux 图形会话、Electron 与隔离的真实 core。",
    );
    const root = mkdtempSync("/tmp/cv-");
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
    try {
      core = await startCore(
        join(root, "core"),
        "paste-key-probe",
        join(root, "core", "herdr-core", "default.sock"),
        enhanced ? { mode: "keyboard-events" } : {},
      );
      const { probe } = core;
      app = await launchDesktop(root, undefined, { env: { HC_SOCKET: core.socketPath } });
      const page = await app.firstWindow();
      await page.getByRole("link", { name: "paste-key-probe", exact: true }).click();
      const output = page.getByRole("region", { name: "终端画面" });
      const input = page.getByRole("textbox", { name: "终端输入" });
      await output.focus();
      const before = await probe();
      await nativeKey(app, "V", ["control"]);
      await expect(output).toBeFocused();
      await nativeKey(app, "Enter");
      await expect(input).toBeFocused();
      await nativeKey(app, "V", ["control"]);
      // kitty 的事件类型模式分别报告按下和松开，普通模式只收到一个 0x16。
      const expected = enhanced ? "\x1b[118;5u\x1b[118;5:3u" : "\x16";
      await expect
        .poll(async () => (await probe()).keys)
        .toBe(before.keys + Buffer.from(expected).toString("hex"));
      await input.dispatchEvent("compositionstart", { data: "" });
      await nativeKey(app, "V", ["control"]);
      await input.dispatchEvent("compositionend", { data: "" });
      // 再送一次明确按键，把前一个手势的重复写入或组字期间的误写一并排除。
      await nativeKey(app, "V", ["control"]);
      const expectedKeys = before.keys + Buffer.from(expected.repeat(2)).toString("hex");
      await expect.poll(async () => (await probe()).keys).toBe(expectedKeys);
      const after = await probe();
      expect(after.pid).toBe(before.pid);
      expect(after.grid).toEqual(before.grid);
      writeFileSync(
        join(evidenceDir("SIGO-266"), `desktop-ctrl-v-${mode}.json`),
        JSON.stringify({ platform: process.platform, before, after }, null, 2),
      );
    } finally {
      await cleanUp(
        () => app?.close(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
}
