import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  test as base,
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from "@playwright/test";

import { DESKTOP_APP_ORIGIN } from "@sigla/desktop-bridge";

import { desktopAppIdentity } from "../appIdentity.mjs";

/** `apps/desktop`：Electron 按 package.json `main`（`out/main/index.js`）起 main 进程。 */
const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** 冒烟只跑 testnet 产物（ADR-0210 §8）；scheme 唯一定义在 `appIdentity.mjs`。 */
export const DEEP_LINK_SCHEME = desktopAppIdentity("testnet").deepLinkScheme;

/** 首启 / 深链落地的 App 内路由带 locale 段：locale 随机器系统语言，不钉死。 */
export function appRoute(route: string): RegExp {
  return new RegExp(`^${DESKTOP_APP_ORIGIN}/[a-z]{2}(?:-[A-Z]{2})?${route}$`);
}

/**
 * Chromium 对每条 CSP 违规都打一条这样的 console error（文档、iframe 与 dedicated worker 都打）；
 * 每份文档另有 `securitypolicyviolation` 事件兜同一信号，两路任一命中即算违规。
 */
const CSP_CONSOLE_PATTERN = /violates the following Content Security Policy directive/;

export interface DesktopSession {
  readonly app: ElectronApplication;
  /** 主窗口（单窗口 App，ADR-0210 §3）。 */
  readonly mainWindow: Page;
  /**
   * 取走文本含 `blocked` 的 CSP 违规（其余留给 teardown 断言）；只给故意触发违规的探针自检用，
   * 免得自检把别处的真违规一起吞掉。
   */
  takeCspViolations(blocked: string): Promise<string[]>;
}

export interface LaunchOptions {
  /** 追加给 main 的命令行参数（如冷启动深链 `sigla-testnet://trade/BTC`）。 */
  readonly args?: readonly string[];
  /** 在每份文档（含 iframe）之前注入的脚本，用来钉死渲染层的随机分支。 */
  readonly initScript?: () => void;
}

interface DesktopFixtures {
  /** 起一个全新 Electron 进程：独占临时 userData（不碰本机真 App 的上次路由 / agent 私钥，也不抢单实例锁）。 */
  launchDesktop(options?: LaunchOptions): Promise<DesktopSession>;
}

/** 文档内的 CSP 违规收集器：每份新文档（含 iframe）都挂（`addInitScript`），由 teardown 读回。 */
function collectDocumentViolations(): void {
  const sink: string[] = [];
  Object.defineProperty(globalThis, "__siglaCspViolations", { value: sink });
  document.addEventListener("securitypolicyviolation", (event) => {
    sink.push(`${event.effectiveDirective} ← ${event.blockedURI || "inline"}`);
  });
}

/** 从 `list` 里摘出含 `needle` 的项（原地删除）；不给 `needle` 则全摘。 */
function takeMatching(list: string[], needle?: string): string[] {
  const taken = list.filter((item) => needle === undefined || item.includes(needle));
  list.splice(0, list.length, ...list.filter((item) => !taken.includes(item)));
  return taken;
}

/**
 * 逐 frame 摘文档收集器里的违规（页内逻辑同 `takeMatching`：evaluate 的函数体要自包含，
 * enforce 的 CSP 也不许 eval 一段传进去的源码）。主 frame 没挂上收集器 = 探针失效，宁可红也不假绿；
 * 子 frame 可能正在卸载，读不到就跳过（它的违规仍走 console 那一路）。
 */
async function takeDocumentViolations(page: Page, needle?: string): Promise<string[]> {
  const perFrame = await Promise.all(
    page.frames().map(async (frame) => {
      const taken = frame.evaluate((match) => {
        const sink = (globalThis as { __siglaCspViolations?: string[] }).__siglaCspViolations;
        if (!sink) return null;
        const hits = sink.filter((item) => match === undefined || item.includes(match));
        sink.splice(0, sink.length, ...sink.filter((item) => !hits.includes(item)));
        return hits;
      }, needle);
      if (frame !== page.mainFrame()) return (await taken.catch(() => null)) ?? [];
      const hits = await taken;
      if (!hits) throw new Error("CSP 收集器未注入主窗口");
      return hits;
    }),
  );
  return perFrame.flat();
}

/**
 * 等 TradingView 图表就绪（iframe 里的 loading indicator 被藏起）。交易页的大头懒加载（图表 iframe、
 * datafeed）在交易面板出现之后才到；落在交易页的用例先等它，teardown 的零违规断言才覆盖得到。
 */
export async function waitForChartReady(page: Page): Promise<void> {
  await expect
    .poll(() =>
      Promise.all(
        page
          .frames()
          .map((frame) =>
            frame
              .evaluate(
                () => document.querySelector<HTMLElement>(".loading-indicator")?.style.display,
              )
              .catch(() => undefined),
          ),
      ),
    )
    .toContain("none");
}

/** 热启动深链：macOS 由系统发 `open-url`（Windows 走 `second-instance` argv，用例里直接 emit）。 */
export async function emitOpenUrl(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    electronApp.emit("open-url", { preventDefault: () => undefined }, link);
  }, url);
}

/**
 * 每个用例结束时断言 CSP 零违规（ADR-0210 §4：桌面端 enforce，违规 = 功能坏掉）。
 * 违规在 teardown 引爆，用例本身只写装配断言。
 */
export const test = base.extend<DesktopFixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright 按首参解构名注入依赖；本 fixture 不依赖别的 fixture，只能空解构
  launchDesktop: async ({}, provide) => {
    const sessions: { app: ElectronApplication; mainWindow: Page; console: string[] }[] = [];
    const userDataDirs: string[] = [];

    await provide(async (options = {}) => {
      const userDataDir = mkdtempSync(join(tmpdir(), "sigla-desktop-e2e-"));
      userDataDirs.push(userDataDir);
      const app = await electron.launch({
        args: [APP_ROOT, `--user-data-dir=${userDataDir}`, ...(options.args ?? [])],
        cwd: APP_ROOT,
      });
      const consoleViolations: string[] = [];
      const context = app.context();
      context.on("console", (message) => {
        if (CSP_CONSOLE_PATTERN.test(message.text())) consoleViolations.push(message.text());
      });
      await context.addInitScript(collectDocumentViolations);
      if (options.initScript) await context.addInitScript(options.initScript);
      const mainWindow = await app.firstWindow();
      sessions.push({ app, mainWindow, console: consoleViolations });
      return {
        app,
        mainWindow,
        takeCspViolations: async (blocked) => [
          ...takeMatching(consoleViolations, blocked),
          ...(await takeDocumentViolations(mainWindow, blocked)),
        ],
      };
    });

    try {
      for (const session of sessions) {
        const violations = [
          ...session.console,
          ...(await takeDocumentViolations(session.mainWindow)),
        ];
        expect(violations, "CSP 违规（桌面端 enforce，ADR-0210 §4）").toEqual([]);
      }
    } finally {
      await Promise.all(sessions.map(({ app }) => app.close()));
      for (const dir of userDataDirs) rmSync(dir, { recursive: true, force: true });
    }
  },
});

export { expect };
