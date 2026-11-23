// A5 spike 探针（SIGLA-2250，规格 §12 A5）：`chrome.debugger` 附着 / 脱离对用户正在用的标签的干扰。
// 真 Chromium（headed）+ unpacked 扩展；不碰外网，服务本地 fixture。
//
// 量什么：附着前后与脱离后的 document.hasFocus / activeElement / 选区 / 滚动位置；附着期间真键盘输入是否照常落字；
// 标签 active 是否被抢；5 s 空闲后是否自动脱离且页面不重载、不回到顶部。
//
// 跑法（仓库根）：node docs/spikes/desktop-extension/probe/a5.mjs
// 前提：`pnpm -F desktop build:extension`（产物 extension/dist）。
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(new URL("../../../../apps/desktop/package.json", import.meta.url));
// eslint-disable-next-line import-x/no-extraneous-dependencies -- 一次性 spike 探针：运行环境是 apps/desktop 的依赖
const { chromium } = require("@playwright/test");

const extensionDir = join(here, "../../../../apps/desktop/extension/dist");
const fixture = `<!doctype html><html><head><meta charset="utf-8"><title>A5 probe</title></head>
<body style="font: 16px system-ui">
  <h1 style="height: 1200px">Top</h1>
  <input id="comment" placeholder="Comment" style="font-size: 16px" />
  <div style="height: 3000px">Filler</div>
  <p id="tail">Tail</p>
</body></html>`;

const server = createServer((_request, response) => {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(fixture);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${String(server.address().port)}`;

const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: false,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
});
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const page = await context.newPage();
await page.goto(`${origin}/a5`);
const tabId = await worker.evaluate(async (url) => {
  const api = globalThis.chrome;
  return (await api.tabs.query({ url }))[0].id;
}, `${origin}/a5`);

/** 页面侧状态：焦点 / 选区 / 滚动 / 激活元素。 */
const probe = () =>
  page.evaluate(() => {
    const input = document.getElementById("comment");
    return {
      hasFocus: document.hasFocus(),
      visibility: document.visibilityState,
      activeElement: document.activeElement?.id || document.activeElement?.tagName || null,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
      scrollY: Math.round(window.scrollY),
      value: input.value,
      /** 页面没重载才有同一个 timeOrigin（导航会换掉它）。 */
      timeOrigin: Math.round(performance.timeOrigin),
    };
  });

/** 从扩展 service worker 调 chrome.debugger（与生产同一组 API）。 */
const debuggerCall = (method, arg) =>
  worker.evaluate(
    async (input) => {
      const api = globalThis.chrome;
      try {
        if (input.method === "attach") await api.debugger.attach({ tabId: input.tabId }, "1.3");
        else if (input.method === "detach") await api.debugger.detach({ tabId: input.tabId });
        else
          await api.debugger.sendCommand({ tabId: input.tabId }, "Runtime.evaluate", {
            expression: "1 + 1",
            returnByValue: true,
          });
        return { ok: true };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    },
    { method, tabId, arg },
  );

const tabState = () =>
  worker.evaluate(async (id) => {
    const tab = await globalThis.chrome.tabs.get(id);
    return { active: tab.active, status: tab.status, url: tab.url };
  }, tabId);

const report = { at: new Date().toISOString(), steps: [] };

// 1) 用户正在用这一页：聚焦输入框、打好字、滚到中间。
await page.click("#comment");
await page.keyboard.type("user-typing");
await page.evaluate(() => window.scrollTo(0, 800));
await page.click("#comment");
await page.evaluate(() => {
  const input = document.getElementById("comment");
  input.setSelectionRange(4, 6);
});
const before = await probe();
const tabBefore = await tabState();
report.steps.push({ step: "before-attach", page: before, tab: tabBefore });

// 2) 附着调试。
const attach = await debuggerCall("attach");
const afterAttach = await probe();
const tabAttached = await tabState();
report.steps.push({ step: "after-attach", attach, page: afterAttach, tab: tabAttached });

// 3) 附着期间真键盘输入：文字应照常落进当前输入框。
await page.keyboard.press("End");
await page.keyboard.type("-while-attached");
const typed = await probe();

// 4) 附着期间滚轮：页面照常滚动。
await page.mouse.wheel(0, 400);
await expectPoll(
  async () => (await probe()).scrollY,
  (value) => value > typed.scrollY,
);
// 等平滑滚动落定再取快照，免得把动画尾巴当成脱离的影响。
await new Promise((resolve) => setTimeout(resolve, 800));
const scrolled = await probe();
report.steps.push({ step: "while-attached", typed, scrolled });

// 5) 脱离，观察是否回到原状（焦点 / 选区 / 滚动 / 不重载）。
const detach = await debuggerCall("detach");
const afterDetach = await probe();
report.steps.push({ step: "after-detach", detach, page: afterDetach });

// 6) 生产路径的 5 s 空闲自动脱离是执行器侧计时（执行器单测覆盖）；这里量的是「附着自己是否改状态」。
report.summary = {
  focusKept: before.hasFocus === afterAttach.hasFocus && before.hasFocus === afterDetach.hasFocus,
  activeElementKept:
    before.activeElement === afterAttach.activeElement &&
    before.activeElement === afterDetach.activeElement,
  selectionKept:
    before.selectionStart === afterAttach.selectionStart &&
    before.selectionEnd === afterAttach.selectionEnd,
  /** 附着自己不动滚动位置（用户滚到哪就停在哪）。 */
  attachDidNotMove: before.scrollY === afterAttach.scrollY,
  /** 脱离后停在用户最后的位置，不回到顶部。 */
  detachDidNotRescroll: afterDetach.scrollY === scrolled.scrollY,
  pageNotReloaded:
    before.timeOrigin === afterAttach.timeOrigin && before.timeOrigin === afterDetach.timeOrigin,
  tabStayedActive: tabBefore.active === tabAttached.active,
  typingWorksWhileAttached: typed.value.includes("-while-attached") && typed.value !== before.value,
  scrollingWorksWhileAttached: scrolled.scrollY > typed.scrollY,
  attachOk: attach.ok,
  detachOk: detach.ok,
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
await context.close();
server.close();

async function expectPoll(check, done) {
  const deadline = Date.now() + 1_000;
  while (Date.now() < deadline) {
    if (done(await check())) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("poll timed out");
}
