import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { runCompanion } from "./companion-fixture.ts";
import { cleanUp, startCore } from "./core-fixture.ts";
import { seedTerminalKeyboardCalibration } from "./terminal-keyboard-fixture.ts";

// SIGO-165: Environment capabilities in the local browser (ADR-0014). Core selection, connection log,
// Companion status, and first-run onboarding all come from the local Companion's local-owner API,
// sharing the same design boards (DeskCoreMissing, DeskStateCoreLost) and components as Desktop.
// Assert external outcomes: page accessible names, directory read via same-origin `/api`, and keys received by the core probe; do not inspect Companion internals.

test.setTimeout(150_000);

const hc = process.env.SIGO_TEST_HC;

/** A `sigo start` instance without HC_SOCKET: core is chosen by local scan (`$XDG_RUNTIME_DIR/herdr-core/*.sock`) and persisted selection. */
function companionEnv(root: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
}

async function printedUrl(companion: ReturnType<typeof runCompanion>) {
  const origin = await companion.origin;
  let url: URL | undefined;
  await expect
    .poll(() => {
      const match = new RegExp(`^(${origin}/\\?token=\\S+)$`, "m").exec(companion.output());
      url = match?.[1] ? new URL(match[1]) : undefined;
      return url;
    })
    .toBeDefined();
  return url!;
}

/** Page reads the directory via same-origin `/api` as the local owner: probe name for each core (both fixture and real core name the probe Terminal t7). */
async function probeNames(page: Page) {
  const directory = (await page.evaluate(async () => {
    const response = await fetch("/api/terminals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return response.json();
  })) as {
    environmentId: string;
    cores: { coreId: string; terminals: { address: string; name: string }[] }[];
  };
  return {
    environmentId: directory.environmentId,
    cores: directory.cores.map(({ coreId, terminals }) => ({
      coreId,
      probe: terminals.find(({ address }) => address === "t7")?.name,
    })),
  };
}

test("local browser runs onboarding, switches core, inspects connection log on disconnect, and shows Companion in General", async ({
  page,
}) => {
  const root = mkdtempSync("/tmp/hb-env-");
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const alpha = await startCore(
    join(root, "core-a"),
    "probe-alpha",
    join(root, "herdr-core", "alpha.sock"),
  );
  const beta = await startCore(
    join(root, "core-b"),
    "probe-beta",
    join(root, "herdr-core", "beta.sock"),
  );
  const companion = runCompanion(companionEnv(root));
  let betaRunning = true;
  try {
    const url = await printedUrl(companion);
    await page.goto(url.href);

    // First-run onboarding: local scan finds both cores and allows changing.
    const welcome = page.getByRole("main", { name: "Welcome to Sigo" });
    await expect(welcome).toBeVisible({ timeout: 20_000 });
    const coreCard = welcome.getByRole("region", { name: "Local core" });
    await expect(coreCard).toContainText("Connected to local herdr-core");
    await expect(coreCard).toContainText("2 cores");
    await expect(welcome.getByRole("listitem", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toHaveCount(0);

    // Switch to beta.
    await coreCard.getByRole("button", { name: "Change" }).click();
    const picker = page.getByRole("dialog", { name: "Choose core" });
    await picker
      .getByRole("listitem", { name: "beta" })
      .getByRole("button", { name: "Use" })
      .click();
    await expect(coreCard).toContainText("beta", { timeout: 20_000 });
    await expect(coreCard).not.toContainText("2 cores");
    const switched = await probeNames(page);
    expect(switched.cores.map(({ probe }) => probe)).toEqual(["probe-beta"]);

    // Complete onboarding to enter the workbench; reload goes straight to workbench.
    await welcome.getByRole("button", { name: "Not now, use on this computer only" }).click();
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toBeVisible({
      timeout: 20_000,
    });
    await page.reload();
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(welcome).toHaveCount(0);

    // Input reaches beta's probe: first input takes control, and alpha receives zero bytes.
    const [beta0] = switched.cores;
    await seedTerminalKeyboardCalibration(page, url.origin);
    await page.goto(
      new URL(`/computers/${switched.environmentId}/terminals/${beta0!.coreId}/t7`, page.url())
        .href,
    );
    const output = page.getByRole("region", { name: "Terminal screen" });
    await expect(output).toBeVisible({ timeout: 20_000 });
    await output.press("Enter");
    await page.keyboard.type("B");
    await expect.poll(async () => (await beta.probe()).keys, { timeout: 20_000 }).toBe("42");
    expect((await alpha.probe()).keys).toBe("");
    if (hc) expect((await beta.probe()).pid).not.toBe((await alpha.probe()).pid);

    // When beta stops: top banner "Can't reach local core" appears in main area, and connection log records the switch and unreachable entries.
    await page.goto(new URL(`/computers/${switched.environmentId}`, page.url()).href);
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toBeVisible({
      timeout: 20_000,
    });
    await beta.stop();
    betaRunning = false;
    const lost = page.getByRole("region", { name: "Can't reach local core" });
    await expect(lost).toBeVisible({ timeout: 30_000 });
    await expect(lost).toContainText("beta.sock is not responding");
    await page.getByRole("button", { name: "View connection log" }).click();
    const log = page
      .getByRole("dialog", { name: "Connection log" })
      .getByRole("list", { name: "Connection entries" });
    await expect(log).toContainText("Switched core");
    await expect(log).toContainText("Unreachable", { timeout: 20_000 });
    await page.keyboard.press("Escape");

    // Use another socket: switch to alpha.
    await lost.getByRole("button", { name: "Use another socket" }).click();
    await page
      .getByRole("dialog", { name: "Choose core" })
      .getByRole("listitem", { name: "alpha" })
      .getByRole("button", { name: "Use" })
      .click();
    await expect(page.getByRole("contentinfo", { name: "Status bar" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(lost).toHaveCount(0, { timeout: 30_000 });
    expect((await probeNames(page)).cores.map(({ probe }) => probe)).toEqual(["probe-alpha"]);

    // General section: local browser sees CLI-run Companion and local core.
    await page.goto(new URL("/?settings=general", page.url()).href);
    await expect(
      page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "General" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("status").filter({ hasText: "Companion" })).toContainText(
      "Companion is running from the CLI",
    );
    await expect(page.getByRole("region", { name: "Local core" })).toContainText("alpha");
  } finally {
    await cleanUp(
      () => companion.stop(),
      () => (betaRunning ? beta.stop() : undefined),
      () => alpha.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
