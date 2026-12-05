import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import type { TestService } from "../../apps/relay/test/service.ts";
import { normalizeComputerName } from "../../contexts/environment/src/contract.ts";
import {
  routeGitHub,
  startAccountSite,
  startLocalService,
  type AccountSite,
} from "./account-fixture.ts";
import { runCompanion, runLogin } from "./companion-fixture.ts";
import { captureScreen, startCore } from "./core-fixture.ts";

// Sign-in page "Official / Custom server" switch: a local Worker acts as the self-hosted Service and a fake acts as GitHub without real OAuth.

const cleanups: (() => unknown)[] = [];
test.afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

async function site(options: Parameters<typeof startAccountSite>[0] = {}) {
  const started: AccountSite = await startAccountSite(options);
  cleanups.push(() => started.dispose());
  return started;
}

async function selfHosted(options: Parameters<typeof startLocalService>[0]) {
  const started = await startLocalService(options);
  cleanups.push(() => started.service.dispose());
  return started;
}

async function tryService(page: Page, address: string) {
  await page.getByLabel("Service address").fill(address);
  await page.getByRole("button", { name: "Connect" }).click();
}

test("invalid service URLs explain why and stay on the current server sign-in page", async ({
  page,
}) => {
  const current = await site();
  const misdeclared = await selfHosted({
    webOrigin: current.webOrigin,
    declaredOrigin: "https://relay.example.com",
  });
  // Start and immediately stop a server to get an unreachable address.
  const closed = await startLocalService({ webOrigin: current.webOrigin });
  const closedAddress = closed.address.origin;
  await closed.service.dispose();

  await page.goto(current.entry);
  await expect(page.getByRole("contentinfo")).toContainText(
    `Server · ${current.service.origin.host}`,
  );
  // Test build has no official service configured, so the current server displays as custom.
  await page.getByRole("button", { name: "Change server" }).click();
  const problem = page.getByRole("alert");

  await tryService(page, "http://relay.example.com");
  await expect(problem).toHaveText("Service URL must start with https:// and have no path.");
  await tryService(page, "https://relay.example.com/sigo");
  await expect(problem).toHaveText("Service URL must start with https:// and have no path.");

  await tryService(page, closedAddress);
  await expect(problem).toHaveText("Could not reach this address. Check the URL and network.");

  // Static web origin is not a Sigo service (/.well-known/sigo 404).
  await tryService(page, current.webOrigin);
  await expect(problem).toHaveText("This address is not a Sigo service.");

  await tryService(page, misdeclared.address.origin);
  await expect(problem).toHaveText(
    "This server declares its address as relay.example.com, which doesn't match the URL entered. Check its SIGO_SERVICE_ORIGIN.",
  );

  // web_not_allowed is covered in apps/relay/test/service-switch.test.ts because test Web runs on loopback.

  // Never left the current service.
  expect(new URL(page.url()).searchParams.get("service")).toBe(current.service.origin.origin);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Service address")).toHaveCount(0);
});

test("misconfigured service explains why on sign-in and allows switching servers", async ({
  page,
}) => {
  const current = await site();
  const empty = await selfHosted({
    webOrigin: current.webOrigin,
    bindings: {
      GITHUB_CLIENT_ID: "",
      GITHUB_CLIENT_SECRET: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    },
  });
  const entry = new URL(current.entry);
  entry.searchParams.set("service", empty.address.origin);
  await page.goto(entry.href);
  await expect(page.getByRole("alert")).toHaveText(
    "This server has no sign-in providers configured.",
  );
  await expect(page.getByRole("button", { name: "Continue with GitHub" })).toHaveCount(0);
  await page.getByRole("button", { name: "Change server" }).click();
  await tryService(page, current.service.origin.origin);
  await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("service")).toBe(current.service.origin.origin);
});

test("switching to a self-hosted service signs in, lists the computer, and opens a terminal", async ({
  page,
}) => {
  test.setTimeout(90_000);
  // Real core socket paths are limited to 104 bytes; macOS TMPDIR is too long, so use /tmp.
  const root = mkdtempSync("/tmp/sigo-sh-");
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const official = await site();
  const github = fakeGitHub();
  const own: { service: TestService; address: URL } = await selfHosted({
    webOrigin: official.webOrigin,
    github,
    persistRoot: join(root, "service"),
  });
  // Place core inside the isolated HOME's XDG runtime directory; `sigo start` omits HC_SOCKET and finds it via local scan.
  const runtime = join(root, "run");
  mkdirSync(join(runtime, "herdr-core"), { recursive: true, mode: 0o700 });
  const core = await startCore(
    join(root, "core"),
    "self-host-probe",
    join(runtime, "herdr-core", "c.sock"),
  );
  cleanups.push(() => core.stop());
  const screen = await captureScreen(page);
  await routeGitHub(page, github);

  await page.goto(official.entry);
  await page.getByRole("button", { name: "Change server" }).click();
  // Users often omit https://; local dev services need http://.
  await tryService(page, own.address.origin + "/");
  await expect(page.getByRole("heading", { name: "Sign in to Sigo" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toContainText(`Server · ${own.address.host}`);
  expect(new URL(page.url()).searchParams.get("service")).toBe(own.address.origin);

  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page.getByRole("heading", { name: "My computers" })).toBeVisible();

  // Link this computer via `sigo login` to the same account on the self-hosted service.
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: root,
    XDG_RUNTIME_DIR: runtime,
    SIGO_STATE_DIR: join(root, "companion"),
    SIGO_SERVICE_ORIGIN: own.address.origin,
  };
  const login = runLogin(env);
  cleanups.push(() => login.stop());
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "Confirm sign-in" }).click();
  const linked = await login.exit;
  expect(linked.code, linked.output).toBe(0);
  const companion = runCompanion(env);
  cleanups.push(() => companion.stop());
  await companion.origin;
  await expect.poll(companion.output).toContain("Connected to core (local scan).");

  const home = new URL(official.entry);
  home.searchParams.set("service", own.address.origin);
  // "My computers" refreshes periodically and automatically becomes openable once the computer connects to the Relay.
  await page.goto(home.href);
  const computer = page
    .getByRole("listitem", { name: normalizeComputerName(hostname()) })
    .getByRole("link");
  await expect(computer).toBeVisible({ timeout: 20_000 });
  await computer.click();
  await page.getByRole("link", { name: "self-host-probe" }).click();
  await expect.poll(screen).toContain("KEYS[]");
});
