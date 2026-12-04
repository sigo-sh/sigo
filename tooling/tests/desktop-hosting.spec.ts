import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { launchDesktop } from "./desktop-fixture.ts";

// 桌面协议直接托管 web 产物（SIGO-120、ADR-0011）：深层路径重新载入拿到 SPA 壳并在 CSP 下启动，
// `/api/` 下的未知路径返回 4xx 且不是 HTML，编码过的路径穿越读不到产物目录以外的文件。
// 期望值来自独立来源：CSP 原文抄自改动前的私有监听，产物目录外的文件取 `apps/web/package.json` 的真实内容。

const workbench = "sigo-local://workbench/";
const apiCsp =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'";
// SIGO-289：页面与静态文件另放行数据通道的回环 WebSocket（Companion 不由桌面托管时 worker 直连它），并跨源隔离；
// `/api/` 回复仍是原来的安全头。
const csp = `${apiCsp}; connect-src 'self' ws://127.0.0.1:*;`;
// 产物目录（apps/web/dist）的上一级文件：穿越成功就会读到它。
const outside = readFileSync(
  fileURLToPath(new URL("../../apps/web/package.json", import.meta.url)),
  "utf8",
);

/** 这个进程自己在监听的 TCP 端口（lsof 一行一个 `n<地址>`）；没有时为空数组。 */
function listeningTcp(pid: number) {
  const result = spawnSync(
    "lsof",
    ["-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN", "-nP", "-Fn"],
    {
      encoding: "utf8",
    },
  );
  if (result.error) throw result.error;
  // lsof 什么都没找到时退出码是 1、没有输出；其余非零退出是真的出错。
  if (result.status !== 0 && (result.status !== 1 || result.stdout.trim()))
    throw new Error(`lsof failed: ${result.stderr}`);
  return result.stdout.split("\n").filter((line) => line.startsWith("n"));
}

let root: string | undefined;
let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  if (root) rmSync(root, { recursive: true, force: true });
  app = undefined;
  root = undefined;
});

/** 页面里发一次协议请求，读回状态、类型和响应体。 */
function probe(page: Page, path: string, method = "GET") {
  return page.evaluate(
    async ({ path, method }) => {
      const response = await fetch(path, { method });
      return {
        status: response.status,
        type: response.headers.get("content-type") ?? "",
        etag: response.headers.get("etag"),
        csp: response.headers.get("content-security-policy"),
        nosniff: response.headers.get("x-content-type-options"),
        body: await response.text(),
      };
    },
    { path, method },
  );
}

/**
 * 记下脚本被 CSP 拦下、脚本加载失败和页面异常：新产物（含外链的 `/assets/shell-*.js`）在桌面 CSP 下要能执行，
 * 预渲染壳与客户端首帧一致（没有 React #418）。样式里的 data: 字体和内联 style 被 `default-src 'self'` 拦下
 * 是改动前就有的（CSP 原文没变），不归协议托管，不算失败。
 */
function watchLoadFailures(page: Page) {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" && /script-src|Refused to (load|execute) .*script/i.test(text))
      failures.push(text);
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "";
    // 测试自己导航走时，还在加载的懒加载块被浏览器中止，不算加载失败。
    if (request.resourceType() === "script" && reason !== "net::ERR_ABORTED")
      failures.push(`${request.url()} failed to load: ${reason}`);
  });
  page.on("response", (response) => {
    if (response.request().resourceType() === "script" && response.status() !== 200)
      failures.push(`${response.url()} → ${response.status()}`);
  });
  return failures;
}

test("desktop protocol serves built web assets directly: deep-link reload keeps workbench SPA shell, unknown /api/ paths return 4xx, and traversal cannot escape dist @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1",
    "Requires a graphical session able to run Electron.",
  );
  test.setTimeout(60_000);
  root = mkdtempSync("/tmp/sigo-hosting-");
  app = await launchDesktop(root);
  const page = await app.firstWindow({ timeout: 10_000 });
  const failures = watchLoadFailures(page);

  // 根路径：工作台起来（侧栏在），页面响应带与改动前相同的 CSP 和 nosniff。
  const home = await page.goto(workbench);
  expect(home?.status()).toBe(200);
  expect(await home?.headerValue("content-security-policy")).toBe(csp);
  expect(await home?.headerValue("x-content-type-options")).toBe("nosniff");
  expect(await home?.headerValue("cross-origin-opener-policy")).toBe("same-origin");
  expect(await home?.headerValue("cross-origin-embedder-policy")).toBe("require-corp");
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible({
    timeout: 20_000,
  });

  // 主进程不监听任何本机 TCP 端口：工作台 API 由协议 handler 转给 utility process 里 Companion 的 loopback 监听（ADR-0014）。
  // 托管的 Companion 跑在单独的 utility process 里，不在主进程的 pid 下。
  // Playwright 启动 Electron 时带 `--inspect=0 --remote-debugging-port=0`：这两个调试端口属于测试夹具，从结果里排除；
  // 端口号从 Node inspector 的地址和 Chromium 写的 DevToolsActivePort 读出，其余监听一律算失败。
  const main = await app.evaluate(({ app: electronApp }) => {
    const inspector = process.getBuiltinModule("node:inspector").url() ?? "";
    const devtools = process
      .getBuiltinModule("node:fs")
      .readFileSync(`${electronApp.getPath("userData")}/DevToolsActivePort`, "utf8");
    return {
      pid: process.pid,
      harness: [new URL(inspector).port, devtools.split("\n")[0] ?? ""],
    };
  });
  expect(main.harness.every((port) => /^\d+$/.test(port))).toBe(true);
  const listening = listeningTcp(main.pid).filter(
    (line) => !main.harness.some((port) => line.endsWith(`:${port}`)),
  );
  expect(listening).toEqual([]);

  // 静态资源由协议 handler 直接读文件：JS 类型正确，不再带私有监听（sirv）加的 ETag。
  const script = await page.evaluate(
    () => document.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]')?.src,
  );
  expect(script).toBeTruthy();
  const asset = await probe(page, new URL(script!).pathname);
  expect(asset.status).toBe(200);
  expect(asset.type).toMatch(/^text\/javascript/);
  expect(asset.etag).toBeNull();

  // 深层路径：产物里没有对应文件，导航和重新载入都拿到 SPA 壳，壳里的脚本在 CSP 下执行、React 挂上根节点。
  // 用合法格式的环境 id（终端路由 `/computers/<id>/terminals/<core>/<终端>`）：非法 id 会被守卫转回根路径。
  const deep = `${workbench}computers/00000000-0000-4000-8000-000000000000/terminals/core-a/t1`;
  const shell = await page.goto(deep);
  expect(shell?.status()).toBe(200);
  expect(await shell?.headerValue("content-type")).toMatch(/^text\/html/);
  expect(await shell?.headerValue("content-security-policy")).toBe(csp);
  const reloaded = await page.reload();
  expect(reloaded?.status()).toBe(200);
  expect(page.url()).toBe(deep);
  await expect(page).toHaveTitle("Sigo");
  await expect
    .poll(() => page.evaluate(() => document.querySelector("#root")?.textContent?.trim() ?? ""))
    .not.toBe("");
  // 同一份壳回到根路径照常是工作台：根路径转到本机自己的环境工作台 `/computers/<本机环境 id>`。
  await page.goto(workbench);
  await expect(page).toHaveURL(/\/computers\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible({
    timeout: 20_000,
  });
  // 环境工作台这条深层路径：直接打开和重新载入都拿到 SPA 壳，显示的是同一台电脑的工作台本身（侧栏、Spaces 段），
  // 地址不变，不被送回根路径。
  const computer = page.url();
  const opened = await page.goto(computer);
  expect(opened?.status()).toBe(200);
  expect(await opened?.headerValue("content-security-policy")).toBe(csp);
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible({
    timeout: 20_000,
  });
  const again = await page.reload();
  expect(again?.status()).toBe(200);
  expect(page.url()).toBe(computer);
  await expect(page.getByRole("complementary", { name: "Sidebar" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator('[data-slot="sidebar-spaces"]')).toBeVisible();
  expect(failures).toEqual([]);

  // `/api/` 是保留前缀：未知路径（含非法的电脑段、错误的方法、编码或大写的首段、多余的前导斜杠、另一台电脑的未知接口）
  // 返回 4xx，响应体不是 HTML 壳，安全头照带。
  for (const [path, method] of [
    ["/api/not-a-route", "POST"],
    ["/api/not-a-route", "GET"],
    ["/api", "GET"],
    ["/api/computers/not..valid/terminals", "POST"],
    ["/api/computers/", "POST"],
    ["/api/computers/00000000-0000-4000-8000-000000000000/not-a-route", "POST"],
    ["/%61pi/not-a-route", "GET"],
    ["/%61pi/not-a-route", "POST"],
    ["/%61pi/terminals", "POST"],
    ["/API/not-a-route", "GET"],
    // 首段前多一个斜杠（`//api/…`）仍是接口路径，不拿 SPA 壳；写成绝对地址，免得被当成协议相对地址换了主机。
    [`${workbench}/api/terminals`, "GET"],
    [`${workbench}/api/terminals`, "POST"],
    [`${workbench}/api/not-a-route`, "GET"],
  ] as const) {
    const reply = await probe(page, path, method);
    expect(reply.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
    expect(reply.status, `${method} ${path}`).toBeLessThan(500);
    expect(reply.type, `${method} ${path}`).not.toMatch(/html/);
    expect(reply.body, `${method} ${path}`).not.toMatch(/<html|<!doctype/i);
    expect(reply.csp, `${method} ${path}`).toBe(apiCsp);
    expect(reply.nosniff, `${method} ${path}`).toBe("nosniff");
  }

  // 带扩展名的缺失文件不回退 SPA 壳：404、不是 HTML、安全头照带。
  for (const path of [
    "/assets/missing.js",
    "/assets/missing.css",
    "/assets/missing.woff2",
    "/missing.webp",
    "/computers/x/missing.mjs",
  ]) {
    const reply = await probe(page, path);
    expect(reply.status, path).toBe(404);
    expect(reply.type, path).not.toMatch(/html/);
    expect(reply.body, path).toBe("");
    expect(reply.csp, path).toBe(csp);
    expect(reply.nosniff, path).toBe("nosniff");
  }

  // 路径穿越：字面、%2e 点段会被 URL 规范化留在产物目录内；编码过的分隔符被拒绝。都读不到产物外的文件。
  for (const path of [
    "/../package.json",
    "/%2e%2e/package.json",
    "/assets/..%2fpackage.json",
    "/assets/%2e%2e%2fpackage.json",
    "/assets/..%5cpackage.json",
    "/assets/%2e%2e%5c%2e%2e%5capps%5cweb%5cpackage.json",
    "/%2fetc%2fpasswd",
    "/assets/%00",
  ]) {
    const reply = await probe(page, path);
    expect(reply.body, path).not.toBe(outside);
    expect(reply.body, path).not.toContain('"name": "@sigo/web"');
    expect(reply.body, path).not.toContain("root:");
  }
});
