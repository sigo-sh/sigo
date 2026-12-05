import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { markRowZero, requireScreenText, rowZero } from "./canvas-probes.ts";
import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";
import { PERF_LANE_SKIP, perfLane } from "./perf-lane.ts";

// SIGO-176: when the Dev HUD is open, the Local workbench records five hops per keypress: key -> send -> core -> echo -> paint.
// Types 200 keys on an isolated real core + echo probe, reads per-hop distributions from `window.sigoDevHud`, and uses a canvas hook
// to independently measure keydown-to-new-KEYS-on-canvas latency, cross-checking against the tracker's total latency per keypress.
// Numbers depend on machine load and only run when SIGO_TEST_PERF=1.
// Rerun:
//   SIGO_TEST_PERF=1 SIGO_TEST_HC="$(command -v hc)" pnpm exec playwright test \
//     --config tooling/tests/playwright.config.ts key-latency --project web
//   WebKit: add SIGO_TEST_BROWSER_NAME=webkit; Electron: add SIGO_TEST_DESKTOP=1 --project desktop.
// Reports are written as JSON under SIGO_EVIDENCE_DIR (default test root).

const hc = Boolean(process.env.SIGO_TEST_HC);
const KEYS = Number(process.env.SIGO_TEST_KEYS ?? 200);
/** Independent timer inspects only the top ~3 lines of the canvas (canvas-probes): the probe's KEYS string wraps past that after this many keys. */
const INDEPENDENT_KEYS = 100;

const evidence = (root: string, name: string, body: unknown) => {
  const directory = process.env.SIGO_EVIDENCE_DIR ?? root;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), JSON.stringify(body, null, 2));
  console.info(name, JSON.stringify(body));
};

interface Sample {
  path: "local" | "relay";
  hops: Record<string, number>;
  total: number;
}

interface DevHudReport {
  summary: { count: number; maxSumError: number; hops: Record<string, unknown>; total: unknown };
  samples: Sample[];
}

const block = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

/**
 * One foreground Tab holds the probe; flooding terminals (if any) are grouped four per background Tab. When `front` is true,
 * one flooding terminal is stacked below the probe in the foreground Tab (background Tabs do not subscribe to terminal streams,
 * so background flooding cannot load the main thread; see SIGO-176 report).
 */
async function writeLayout(socketPath: string, floods: readonly string[], front = false) {
  const beside = front ? floods[0] : undefined;
  const background = front ? floods.slice(1) : floods;
  const floodTabs = Array.from({ length: Math.ceil(background.length / 4) }, (_, tab) => ({
    id: `flood-${tab}`,
    name: `刷屏 ${tab + 1}`,
    root: {
      id: `flood-${tab}-root`,
      type: "row",
      children: background
        .slice(tab * 4, tab * 4 + 4)
        .map((address, index) => block(`flood-${tab}-${index}`, address)),
    },
  }));
  const { version } = (await layoutRpc(socketPath, "doc.get")).result as { version: number };
  await layoutRpc(socketPath, "doc.set", {
    version,
    value: {
      spaces: [
        {
          id: "latency",
          name: "延迟",
          folder: "",
          tabs: [
            {
              id: "front",
              name: "前台",
              root: beside
                ? {
                    id: "front-root",
                    // Stacked vertically: probe keeps full width so the KEYS string stays on row 0 for the independent timer.
                    type: "column",
                    children: [block("front-pane", "t7"), block("front-flood", beside)],
                  }
                : block("front-pane", "t7"),
            },
            ...floodTabs,
          ],
        },
      ],
    },
  });
}

/** Enables the Dev HUD switch (read once on page load). */
const enableHud = (page: Page) =>
  page.addInitScript(() => localStorage.setItem("sigo:dev-hud", "1"));

/**
 * Sends keys one by one: arms the independent timer first (keydown event timestamp -> new KEYS appearing on canvas row 0),
 * presses the key, and waits for the tracker to add one sample. Returns the tracker report and independent timings.
 */
async function typeAndTrace(
  page: Page,
  count: number,
  probeKeys: () => Promise<string>,
  /** Filename suffix for HUD screenshot. */
  shot: string,
) {
  await requireScreenText(page);
  const front = page.getByRole("region", { name: "Terminal screen" }).first();
  const canvas = front.locator("canvas");
  await expect.poll(() => rowZero(canvas), { timeout: 30_000 }).toContain("KEYS[");
  await front.click();
  await expect(page.getByRole("complementary", { name: "Dev HUD" })).toBeVisible();
  // Wait until take control finishes after clicking before counting: the first key should not pay for take control (covered by its own test).
  await page.waitForTimeout(500);
  await page.evaluate(() => (Reflect.get(window, "sigoDevHud") as { reset: () => void }).reset());
  let keys = await probeKeys();
  const independent: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const char = String.fromCharCode(97 + (index % 26));
    keys += char.charCodeAt(0).toString(16);
    const timed = index < INDEPENDENT_KEYS;
    if (timed)
      await canvas.evaluate((element, expected) => {
        const text = Reflect.get(window, "__rowZero") as (canvas: HTMLCanvasElement) => string;
        let start = 0;
        const done = new Promise<number>((resolve, reject) => {
          const deadline = performance.now() + 5000;
          // Read canvas each frame after the render step (setTimeout queued after all rAF callbacks finish):
          // reading directly inside rAF runs before the view's own draw callback and is consistently one frame late.
          function check() {
            if (
              start &&
              text(element as HTMLCanvasElement)
                .replace(/\s+/g, "")
                .includes(expected)
            )
              resolve(performance.now() - start);
            else if (performance.now() > deadline) reject(new Error(`回显超时：${expected}`));
            else requestAnimationFrame(() => setTimeout(check));
          }
          requestAnimationFrame(() => setTimeout(check));
        });
        document.addEventListener(
          "keydown",
          (event) => {
            start = event.timeStamp;
          },
          { capture: true, once: true },
        );
        Reflect.set(window, "__echo", done);
      }, `KEYS[${keys}]`);
    await page.keyboard.press(char);
    if (timed)
      independent.push(await page.evaluate(() => Reflect.get(window, "__echo") as Promise<number>));
    // Wait for the tracker to finish recording this key (core receipt may arrive after paint).
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (Reflect.get(window, "sigoDevHud") as { latency: () => DevHudReport }).latency().summary
              .count,
        ),
      )
      .toBe(index + 1);
  }
  const report = await page.evaluate(() => {
    const hud = Reflect.get(window, "sigoDevHud") as {
      latency: () => DevHudReport;
      longFrames: () => unknown;
    };
    return { ...hud.latency(), longFrames: hud.longFrames() };
  });
  // Capture HUD screenshot as evidence (as seen by developers).
  if (process.env.SIGO_EVIDENCE_DIR)
    await page
      .getByRole("complementary", { name: "Dev HUD" })
      .screenshot({ path: join(process.env.SIGO_EVIDENCE_DIR, `dev-hud-${shot}.png`) });
  /** Independent timing minus tracker total latency: positive means independent timing is later (it reads the canvas in a task after the render step). */
  const signed = independent.map(
    (value, index) => value - (report.samples[index]?.total ?? Number.NaN),
  );
  const diffs = signed.map(Math.abs);
  return {
    keys: count,
    summary: report.summary,
    longFrames: report.longFrames,
    paths: [...new Set(report.samples.map(({ path }) => path))],
    /** First INDEPENDENT_KEYS keypresses: independent timing (rAF canvas polling) and per-key difference vs tracker total latency. */
    independent: {
      keys: independent.length,
      p50: quantile(independent, 0.5),
      p95: quantile(independent, 0.95),
      p99: quantile(independent, 0.99),
      maxDiffFromTrace: Math.max(...diffs),
      p95DiffFromTrace: quantile(diffs, 0.95),
      minSignedDiff: Math.min(...signed),
      p50SignedDiff: quantile(signed, 0.5),
    },
  };
}

function quantile(values: number[], q: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))]!;
}

/**
 * `crossCheck`: strictness of per-key comparison between independent timing and tracker. With foreground flooding,
 * stream events from the flooding terminal queue ahead of the post-render task, delaying the independent timer (always a positive
 * offset), so we only require the tracker not to be later than the pixels.
 */
function check(
  report: Awaited<ReturnType<typeof typeAndTrace>>,
  crossCheck: "strict" | "lower-bound" = "strict",
) {
  expect(report.summary.count).toBe(report.keys);
  expect(report.paths).toEqual(["local"]);
  // Acceptance: sum of hops matches end-to-end total latency within <= 1ms.
  expect(report.summary.maxSumError).toBeLessThanOrEqual(1);
  expect(Object.keys(report.summary.hops).sort()).toEqual(["core", "input", "paint", "uplink"]);
  // Tracker's key -> paint aligns with the external independent timer (which reads after the render step, slightly later than the paint point).
  expect(report.independent.minSignedDiff).toBeGreaterThanOrEqual(-1);
  if (crossCheck === "strict")
    expect.soft(report.independent.p95DiffFromTrace).toBeLessThanOrEqual(2);
}

test.describe("按键端到端延迟追踪 @key-latency @perf", () => {
  test.skip(!hc, "Requires SIGO_TEST_HC for a real PTY echo round trip.");
  test.skip(!perfLane, PERF_LANE_SKIP);

  const LOADS = { idle: "空闲", flood: "后台刷屏", "front-flood": "前台叠放刷屏" } as const;
  for (const load of ["idle", "flood", "front-flood"] as const) {
    test(`${LOADS[load]}：${KEYS} 次按键的逐跳分布与长帧`, async ({ browser, browserName }) => {
      test.setTimeout(240_000);
      const root = mkdtempSync(`/tmp/sigo-key-latency-${load}-`);
      const floods =
        load !== "idle"
          ? Array.from({ length: 8 }, (_, index) => ({
              name: `f${index}`,
              history: 2000,
              rate: Number(process.env.SIGO_TEST_FLOOD_RATE ?? 32 * 1024),
            }))
          : [];
      let linked: LinkedEnvironment | undefined;
      let core: Awaited<ReturnType<typeof startCore>> | undefined;
      try {
        core = await startCore(join(root, "core"), "echo-probe", undefined, { floods });
        await writeLayout(core.socketPath, core.floodAddresses, load === "front-flood");
        linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await context.newPage();
        try {
          await enableHud(page);
          await markRowZero(page);
          await page.goto(await linked.signInLocal(page));
          const report = await typeAndTrace(
            page,
            KEYS,
            async () => (await core!.probe()).keys,
            `${load}-${browserName}`,
          );
          evidence(root, `key-latency-${load}-${browserName}.json`, {
            browser: browserName,
            load:
              load === "idle"
                ? {}
                : {
                    floods: floods.length,
                    front: load === "front-flood" ? 1 : 0,
                    bytesPerSecond: floods[0]!.rate,
                  },
            ...report,
          });
          check(report, load === "front-flood" ? "lower-bound" : "strict");
        } finally {
          await context.close();
        }
      } finally {
        await cleanUp(
          () => linked?.dispose(),
          () => core?.stop(),
          () => rmSync(root, { recursive: true, force: true }),
        );
      }
    });
  }

  test(`Electron：${KEYS} 次按键的逐跳分布 @desktop`, async () => {
    test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要图形会话。");
    test.setTimeout(240_000);
    const root = mkdtempSync("/tmp/sigo-key-latency-desk-");
    mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
    let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    try {
      core = await startCore(
        join(root, "core"),
        "echo-probe",
        join(root, "herdr-core", "default.sock"),
      );
      await writeLayout(core.socketPath, []);
      app = await launchDesktop(root);
      const page = await app.firstWindow({ timeout: 10_000 });
      await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined);
      await enableHud(page);
      await markRowZero(page);
      await page.reload();
      const report = await typeAndTrace(
        page,
        KEYS,
        async () => (await core!.probe()).keys,
        "idle-electron",
      );
      evidence(root, "key-latency-idle-electron.json", { browser: "electron", ...report });
      check(report);
    } finally {
      await cleanUp(
        () => app?.close(),
        () => core?.stop(),
        () => rmSync(root, { recursive: true, force: true }),
      );
    }
  });
});
