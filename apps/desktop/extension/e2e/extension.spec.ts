// 场景：真 Chromium 载 unpacked Sigla 扩展，读 / 动作 / 截图本地 fixture 页（SIGLA-2248 / 2250 接缝 D）。
// 断言：快照剥掉不可见内容（含 jsdom 测不了的零尺寸 / content-visibility）、可交互元素编号 `⟦ref⟧`；给 url 时新开标签
//       收进「Sigla」组、Run 结束关掉；六种 act 经 `chrome.debugger` 派发可信事件；截图出 jpeg；H1 在扩展侧拦截。
// 前提：`pnpm -F desktop build:extension`（产物 extension/dist）。没有 Native Messaging 宿主：经后台钩子直接调路由。
// 不覆盖：relay / 执行器（归 executor 单测与手动 QA）。
// 数据：本机 http 服务的静态 fixture，不打外网。
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const extensionDir = join(here, "..", "dist");
const fixture = readFileSync(join(here, "fixtures", "page.html"), "utf8");

let server: Server;
let origin: string;
let context: BrowserContext;
let worker: Worker;

test.beforeAll(async () => {
  server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(fixture);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
});

test.afterAll(async () => {
  await context.close();
  server.close();
});

type Handle = (message: unknown) => Promise<unknown>;
type RelayReply<T> =
  | { readonly ok: true; readonly result: T }
  | {
      readonly ok: false;
      readonly error: string;
      readonly reason?: string;
      readonly host?: string;
    };

const call = <T>(message: unknown) =>
  worker.evaluate(
    (input) => (globalThis as unknown as { siglaRelayHandle: Handle }).siglaRelayHandle(input),
    message,
  ) as Promise<RelayReply<T>>;

type Snapshot = {
  tabId: string;
  url: string;
  title: string;
  capturedAt: string;
  text: string;
};

/** 回包断言：失败就抛出（避免测试里写 if）。 */
function unwrap<T>(reply: RelayReply<T>): T {
  if (reply.ok) return reply.result;
  throw new Error(`relay failed: ${reply.error}`);
}

/** 新开一个 fixture 标签，返回 tabId。 */
async function openFixture(path: string): Promise<{ page: Page; tabId: string }> {
  const page = await context.newPage();
  const url = `${origin}${path}`;
  await page.goto(url);
  const tabId = await worker.evaluate(async (target) => {
    const api = (
      globalThis as unknown as {
        chrome: { tabs: { query(q: { url: string }): Promise<{ id?: number }[]> } };
      }
    ).chrome;
    return String((await api.tabs.query({ url: target }))[0]?.id ?? -1);
  }, url);
  return { page, tabId };
}

/** 读一次页面（顺便把 ref 表灌进扩展）。 */
async function read(tabId: string, id = 1): Promise<Snapshot> {
  const reply = await call<Snapshot>({ id, type: "read", tabId, runId: null });
  if (!reply.ok) throw new Error(`read failed: ${reply.error}`);
  return reply.result;
}

/** 从快照正文里挑某个可读名的 ref（`⟦3⟧ button "Follow"`）。 */
function refOf(snapshot: Snapshot, role: string, name: string): string {
  const match = new RegExp(`⟦(\\d+)⟧ ${role} "${name}"`).exec(snapshot.text);
  if (match === null)
    throw new Error(`no ref for ${role} "${name}" in ${snapshot.text.slice(0, 400)}`);
  return match[1]!;
}

test("read { url }：新开标签进「Sigla」组，快照剥不可见内容、可交互元素编号；Run 结束关标签", async () => {
  const response = unwrap(
    await call<Snapshot>({
      id: 1,
      type: "read",
      url: `${origin}/page`,
      runId: "run-1",
    }),
  );
  const { text, tabId } = response;
  expect(text).toContain("Fixture heading");
  expect(text).toMatch(/⟦\d+⟧ link "post link" → /);
  expect(text).toContain(`${origin}/post/1`);
  expect(text).toContain("Last line");
  // 可交互元素带角色 + 可读名
  expect(text).toMatch(/⟦\d+⟧ button "Follow"/);
  expect(text).toMatch(/⟦\d+⟧ textbox "Comment"/);
  expect(text).toMatch(/⟦\d+⟧ combobox "Pick one"/);
  for (const hidden of [
    "SCRIPT_TEXT",
    "NOSCRIPT_TEXT",
    "TEMPLATE_TEXT",
    "DISPLAY_NONE_TEXT",
    "VISIBILITY_HIDDEN_TEXT",
    "ZERO_SIZE_TEXT",
    "ARIA_HIDDEN_TEXT",
    "CONTENT_VISIBILITY_TEXT",
  ])
    expect(text).not.toContain(hidden);
  expect(response.title).toBe("Sigla fixture");

  const group = await worker.evaluate(async (id) => {
    const api = (
      globalThis as unknown as {
        chrome: {
          tabs: { get(id: number): Promise<{ groupId: number }> };
          tabGroups: { get(id: number): Promise<{ title: string }> };
        };
      }
    ).chrome;
    const tab = await api.tabs.get(id);
    return (await api.tabGroups.get(tab.groupId)).title;
  }, Number(tabId));
  expect(group).toBe("Sigla");

  await call({ id: 2, type: "close_run_tabs", runId: "run-1" });
  await expect
    .poll(() => context.pages().some((page) => page.url().startsWith(`${origin}/page`)))
    .toBe(false);
});

test("read { tabId }：读用户已有的标签，读完不关", async () => {
  const page = await context.newPage();
  await page.goto(`${origin}/mine`);
  const tabId = await worker.evaluate(async (url) => {
    const api = (
      globalThis as unknown as {
        chrome: { tabs: { query(q: { url: string }): Promise<{ id: number }[]> } };
      }
    ).chrome;
    return (await api.tabs.query({ url }))[0]?.id;
  }, `${origin}/mine`);
  const response = await call<Snapshot>({
    id: 3,
    type: "read",
    tabId: String(tabId),
    runId: "run-2",
  });
  expect(response.ok && response.result.url).toBe(`${origin}/mine`);
  await call({ id: 4, type: "close_run_tabs", runId: "run-2" });
  expect(page.isClosed()).toBe(false);
});

test("chrome.debugger 与 Playwright 自带 CDP 能共存", async () => {
  const page = await context.newPage();
  await page.goto(`${origin}/debugger`);
  const outcome = await worker.evaluate(async (url) => {
    type Debuggee = { tabId: number };
    const api = (
      globalThis as unknown as {
        chrome: {
          tabs: { query(q: { url: string }): Promise<{ id: number }[]> };
          debugger: {
            attach(target: Debuggee, version: string): Promise<void>;
            sendCommand(
              target: Debuggee,
              method: string,
              params: object,
            ): Promise<{ result: { value: unknown } }>;
            detach(target: Debuggee): Promise<void>;
          };
        };
      }
    ).chrome;
    const tabId = (await api.tabs.query({ url }))[0]?.id ?? -1;
    try {
      await api.debugger.attach({ tabId }, "1.3");
      const evaluated = await api.debugger.sendCommand({ tabId }, "Runtime.evaluate", {
        expression: "1 + 1",
        returnByValue: true,
      });
      await api.debugger.detach({ tabId });
      return { ok: true, value: evaluated.result.value };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }, `${origin}/debugger`);
  expect(outcome).toEqual({ ok: true, value: 2 });
  // Playwright 这一侧照常可用
  expect(await page.evaluate(() => 40 + 2)).toBe(42);
});

test("tabs：列出标签（含当前用户标签）", async () => {
  const { tabId } = await openFixture("/list");
  const tabs = unwrap(
    await call<{ tabId: string; url: string; title: string; active: boolean }[]>({
      id: 10,
      type: "tabs",
    }),
  );
  const mine = tabs.find((tab) => tab.tabId === tabId);
  expect(mine).toMatchObject({ url: `${origin}/list`, title: "Sigla fixture" });
});

test("act：click / type / press / select / scroll 五种元素动作都真生效", async () => {
  const { page, tabId } = await openFixture("/act");
  const snapshot = await read(tabId);
  const follow = refOf(snapshot, "button", "Follow");
  const comment = refOf(snapshot, "textbox", "Comment");
  const pick = refOf(snapshot, "combobox", "Pick one");

  const click = await call<{ tabId: string; url: string }>({
    id: 20,
    type: "act",
    tabId,
    action: { type: "click", ref: follow },
    financeSites: [],
  });
  expect(click.ok).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { clicks: number }).clicks)).toBe(1);

  const type = await call({
    id: 21,
    type: "act",
    tabId,
    action: { type: "type", ref: comment, text: "hello@example.com" },
    financeSites: [],
  });
  expect(type.ok).toBe(true);
  await expect(page.locator("#comment")).toHaveValue("hello@example.com");

  const press = await call({
    id: 22,
    type: "act",
    tabId,
    action: { type: "press", key: "Enter" },
    financeSites: [],
  });
  expect(press.ok).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { lastKey: string }).lastKey)).toBe(
    "Enter",
  );

  const select = await call({
    id: 23,
    type: "act",
    tabId,
    action: { type: "select", ref: pick, value: "b" },
    financeSites: [],
  });
  expect(select.ok).toBe(true);
  await expect(page.locator("#pick")).toHaveValue("b");

  const scroll = await call({
    id: 24,
    type: "act",
    tabId,
    action: { type: "scroll", dy: 600 },
    financeSites: [],
  });
  expect(scroll.ok).toBe(true);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
});

test("act：navigate 到新地址；旧 ref 失效 → element_not_found", async () => {
  const { page, tabId } = await openFixture("/nav");
  const snapshot = await read(tabId);
  const follow = refOf(snapshot, "button", "Follow");

  const navigate = await call<{ tabId: string; url: string }>({
    id: 30,
    type: "act",
    tabId,
    action: { type: "navigate", url: `${origin}/nav-2` },
    financeSites: [],
  });
  expect(navigate).toMatchObject({ ok: true, result: { url: `${origin}/nav-2` } });
  expect(page.url()).toBe(`${origin}/nav-2`);

  // 导航后页面换了：旧编号的 DOM 属性没了，扩展的 ref 表也还是旧快照 → element_not_found
  const stale = await call({
    id: 31,
    type: "act",
    tabId,
    action: { type: "click", ref: follow },
    financeSites: [],
  });
  expect(stale).toEqual({ id: 31, ok: false, error: "element_not_found" });
});

test("screenshot：可见区 jpeg", async () => {
  const { tabId } = await openFixture("/shot");
  const shot = unwrap(
    await call<{ mediaType: string; data: string; url: string }>({
      id: 40,
      type: "screenshot",
      tabId,
    }),
  );
  expect(shot.mediaType).toBe("image/jpeg");
  expect(shot.url).toBe(`${origin}/shot`);
  // JPEG 的 base64 头（FF D8 FF）
  expect(shot.data.startsWith("/9j/")).toBe(true);
  expect(shot.data.length).toBeGreaterThan(1_000);
});

test("H1 在扩展侧拦截：命中资金类名单（含 KV 追加）→ blocked_finance_site，不派发", async () => {
  const { page, tabId } = await openFixture("/finance");
  const snapshot = await read(tabId);
  const follow = refOf(snapshot, "button", "Follow");
  const blocked = await call({
    id: 50,
    type: "act",
    tabId,
    action: { type: "click", ref: follow },
    // fixture 跑在 127.0.0.1：把它当作 KV 追加的资金类站点
    financeSites: ["127.0.0.1"],
  });
  expect(blocked).toEqual({
    id: 50,
    ok: false,
    error: "blocked_finance_site",
    reason: "finance",
    host: "127.0.0.1",
  });
  expect(await page.evaluate(() => (window as unknown as { clicks: number }).clicks)).toBe(0);
});
