import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import { z } from "zod";

import { cleanUp, coreRpc, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey, type Modifier } from "./desktop-keyboard.ts";

// 每收到一次 SIGWINCH 就把当时的行列追加一行，用来数程序实际收到的尺寸变化。
const WINCH_COUNTER = `
import os, signal, sys
log = sys.argv[1]
def on_winch(_s, _f):
    cols, rows = os.get_terminal_size(0)
    with open(log, "a") as f:
        f.write(f"{cols}x{rows}\\n")
signal.signal(signal.SIGWINCH, on_winch)
print("ready", flush=True)
while True:
    signal.pause()
`;

test("desktop redraw shortcut triggers one row-shrink and restore SIGWINCH cycle @desktop", async () => {
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "Requires an Electron graphical session and isolated hc.",
  );
  const temp = mkdtempSync("/tmp/sk-redraw-");
  const root = join(temp, "core");
  const socket = join(root, "herdr-core", "default.sock");
  const log = join(temp, "winch.log");
  const mods: Modifier[] = process.platform === "darwin" ? ["meta"] : ["control", "shift"];
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(root, "redraw-probe", socket);
    const run = await coreRpc(socket, "terminal.run", {
      argv: ["python3", "-c", WINCH_COUNTER, log],
      cwd: root,
      no_parent: true,
      no_notify: true,
    });
    const { address } = z.object({ address: z.string() }).parse(run.result);
    expect(
      (
        await layoutRpc(socket, "doc.set", {
          version: 0,
          value: {
            spaces: [
              {
                id: "sp-redraw",
                name: "Redraw",
                folder: "",
                tabs: [
                  {
                    id: "tb-redraw",
                    name: "Main",
                    root: {
                      id: "tb-redraw",
                      type: "row",
                      children: [{ id: "p-redraw", type: "block", content: { terminal: address } }],
                    },
                  },
                ],
              },
            ],
          },
        })
      ).result,
    ).toEqual({ version: 1 });

    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    const output = page.getByRole("region", { name: "Terminal screen" });
    await expect(output).toHaveCount(1);
    await output.focus();
    const lines = () => {
      try {
        return readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
      } catch {
        // 程序还没收到过尺寸变化，日志尚未创建。
        return [];
      }
    };
    // 打开即接管（ADR-0016）：等本窗格尺寸落定，菜单项可用后再按键。
    await expect.poll(() => lines().length).toBeGreaterThan(0);
    await expect
      .poll(() =>
        app!.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("redraw-terminal")?.enabled,
        ),
      )
      .toBe(true);
    const settled = lines().at(-1);
    const [cols, rows] = (settled ?? "").split("x").map(Number);
    expect(cols).toBeGreaterThan(0);
    expect(rows).toBeGreaterThan(1);
    const before = lines().length;

    await nativeKey(app, "R", mods);

    await expect.poll(() => lines().slice(before)).toEqual([`${cols}x${rows! - 1}`, settled]);
    // 重绘不另发尺寸，也不重启程序。
    await page.waitForTimeout(500);
    expect(lines().slice(before)).toHaveLength(2);
    await expect(
      page.getByText("Type in this terminal first to take control before redrawing."),
    ).toHaveCount(0);
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(temp, { recursive: true, force: true }),
    );
  }
});
