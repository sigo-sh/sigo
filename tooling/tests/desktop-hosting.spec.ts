import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { launchDesktop } from "./desktop-fixture.ts";

// 桌面协议直接托管 web 产物（SIGO-120、ADR-0011）：深层路径重新载入拿到 SPA 壳并在 CSP 下启动，
// `/api/` 下的未知路径返回 4xx 且不是 HTML，编码过的路径穿越读不到产物目录以外的文件。
// 期望值来自独立来源：CSP 原文抄自改动前的私有监听，产物目录外的文件取 `apps/web/package.json` 的真实内容。

const workbench = "sigo-local://workbench/";
const csp =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'";
// 产物目录（apps/web/dist）的上一级文件：穿越成功就会读到它。
const outside = readFileSync(
  fileURLToPath(new URL("../../apps/web/package.json", import.meta.url)),
  "utf8",
);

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
        body: await response.text(),
      };
    },
    { path, method },
  );
}

/**
 * 记下脚本被 CSP 拦下和脚本加载失败：新产物（含外链的 `/assets/shell-*.js`）在桌面 CSP 下要能执行。
 * 只看脚本：样式里的 data: 字体和内联 style 被 `default-src 'self'` 拦下是改动前就有的（CSP 原文没变），
 * React #418（预渲染壳与客户端首帧不一致，React 回退到客户端渲染）属于 SIGO-119 的 SPA 壳，都不归协议托管。
 */
function watchScriptFailures(page: Page) {
  const failures: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" && /script-src|Refused to (load|execute) .*script/i.test(text))
      failures.push(text);
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "";
    // 测试自己导航走时，还在加载的懒加载块被浏览器中止，不算加载失败。
    if (request.resourceType() === "script" && reason !== "net::ERR_ABORTED")
      failures.push(`${request.url()} 加载失败：${reason}`);
  });
  page.on("response", (response) => {
    if (response.request().resourceType() === "script" && response.status() !== 200)
      failures.push(`${response.url()} → ${response.status()}`);
  });
  return failures;
}

test("桌面协议直接托管产物：深层路径重新载入仍是工作台的 SPA 壳，/api/ 未知路径 4xx，穿越读不到产物外文件 @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(60_000);
  root = mkdtempSync("/tmp/sigo-hosting-");
  app = await launchDesktop(root);
  const page = await app.firstWindow({ timeout: 10_000 });
  const failures = watchScriptFailures(page);

  // 根路径：工作台起来（侧栏在），页面响应带与改动前相同的 CSP 和 nosniff。
  const home = await page.goto(workbench);
  expect(home?.status()).toBe(200);
  expect(await home?.headerValue("content-security-policy")).toBe(csp);
  expect(await home?.headerValue("x-content-type-options")).toBe("nosniff");
  await expect(page.getByRole("complementary", { name: "侧栏" })).toBeVisible({ timeout: 20_000 });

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
  const deep = `${workbench}computers/not-a-file/terminals/core-a/t1`;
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
  // 同一份壳回到根路径照常是工作台。
  await page.goto(workbench);
  await expect(page.getByRole("complementary", { name: "侧栏" })).toBeVisible({ timeout: 20_000 });
  expect(failures).toEqual([]);

  // `/api/` 是保留前缀：未知路径（含非法的电脑段、错误的方法）返回 4xx，响应体不是 HTML 壳。
  for (const [path, method] of [
    ["/api/not-a-route", "POST"],
    ["/api/not-a-route", "GET"],
    ["/api", "GET"],
    ["/api/computers/not..valid/terminals", "POST"],
    ["/api/computers/", "POST"],
  ] as const) {
    const reply = await probe(page, path, method);
    expect(reply.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
    expect(reply.status, `${method} ${path}`).toBeLessThan(500);
    expect(reply.type, `${method} ${path}`).not.toMatch(/html/);
    expect(reply.body, `${method} ${path}`).not.toMatch(/<html|<!doctype/i);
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
