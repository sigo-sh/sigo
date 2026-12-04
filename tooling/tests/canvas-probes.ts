import type { Locator, Page } from "@playwright/test";

/** 区分工作台尚未挂载和已挂载的生产构建缺少画面埋点。 */
export async function requireScreenText(page: Page) {
  const missing = "此验收需要测试构建的画面与接管埋点，请先运行 pnpm build:test。";
  // 生产构建（`pnpm build`）根本不挂 sigoTerminalScreen：等不到就按缺埋点报，不留一个看不出原因的超时。
  const host = await page
    .waitForFunction(
      () => {
        const value: unknown = Reflect.get(window, "sigoTerminalScreen");
        if (!value || typeof value !== "object") return null;
        return { screenText: typeof Reflect.get(value, "screenText") === "function" };
      },
      undefined,
      { timeout: 10_000 },
    )
    .catch((error: unknown) => {
      throw new Error(missing, { cause: error });
    });
  try {
    if (!(await host.jsonValue())?.screenText) throw new Error(missing);
  } finally {
    await host.dispose();
  }
}

// 性能用例的轻量画布钩子：每次调用 O(1) 或 O(列数)，不像 captureScreen 逐格维护整屏，
// 免得钩子本身把切换和回显耗时放大。

/**
 * 按画布记「画过探针画面的字」和绘制次数，并累计隐藏树里画布的绘制次数。`KEYS[` 逐格 fillText 画出，
 * 见到 `K` 即认为探针画面已画上。同时把标签保留策略写进本页 localStorage。
 */
export async function markDraws(
  page: Page,
  retention: "prewarm" | "recent" | "default" = "prewarm",
) {
  await page.addInitScript((retention) => {
    if (retention !== "default") localStorage.setItem("sigo:debug:tab-retention", retention);
    const prototype = CanvasRenderingContext2D.prototype;
    const { fillText } = prototype;
    const state = new WeakMap<HTMLCanvasElement, { keys: boolean; draws: number }>();
    Reflect.set(window, "__drawState", (canvas: HTMLCanvasElement) => state.get(canvas));
    const counts = { hiddenDraws: 0 };
    Reflect.set(window, "__drawCounts", counts);
    prototype.fillText = function (text, x, y, maxWidth) {
      if (maxWidth === undefined) fillText.call(this, text, x, y);
      else fillText.call(this, text, x, y, maxWidth);
      const canvas = this.canvas;
      let entry = state.get(canvas);
      if (!entry) state.set(canvas, (entry = { keys: false, draws: 0 }));
      entry.draws += 1;
      if (text.includes("K")) entry.keys = true;
      if (canvas.closest("[hidden]")) counts.hiddenDraws += 1;
    };
  }, retention);
}

export const hiddenDraws = (page: Page) =>
  page.evaluate(() => (Reflect.get(window, "__drawCounts") as { hiddenDraws: number }).hiddenDraws);

/**
 * 只跟踪每块画布顶部几行画了什么（探针把 KEYS[…] 从第 0 行画起）：fillText 记横坐标和基线，
 * fillRect / clearRect 盖住某个字的位置时把它删掉。须在 markDraws 之后安装。
 */
export async function markRowZero(page: Page) {
  await page.addInitScript(() => {
    // 跟踪基线落在顶部 ROW 像素内的字（约前三行：KEYS 行变长后会折行）；擦除按字的实际坐标判断。
    const ROW = 60;
    const rows = new WeakMap<HTMLCanvasElement, Map<number, [number, string]>>();
    const prototype = CanvasRenderingContext2D.prototype;
    const { fillText, fillRect, clearRect } = prototype;
    const cells = (canvas: HTMLCanvasElement) => {
      let row = rows.get(canvas);
      if (!row) rows.set(canvas, (row = new Map()));
      return row;
    };
    const erase = (canvas: HTMLCanvasElement, x: number, y: number, w: number, h: number) => {
      const row = rows.get(canvas);
      if (!row) return;
      for (const [key, [baseline]] of row) {
        const left = key - baseline * 100_000;
        if (left >= x && left < x + w && baseline >= y && baseline <= y + h) row.delete(key);
      }
    };
    prototype.fillText = function (text, x, y, maxWidth) {
      if (maxWidth === undefined) fillText.call(this, text, x, y);
      else fillText.call(this, text, x, y, maxWidth);
      if (y < ROW) cells(this.canvas).set(y * 100_000 + x, [y, text]);
    };
    prototype.fillRect = function (x, y, w, h) {
      fillRect.call(this, x, y, w, h);
      erase(this.canvas, x, y, w, h);
    };
    prototype.clearRect = function (x, y, w, h) {
      clearRect.call(this, x, y, w, h);
      erase(this.canvas, x, y, w, h);
    };
    // Rust 渲染器（SIGO-187 起桌面默认）在 Worker 里画，拦不到 fillText：改读它画上的视口文字（常驻开发埋点
    // screenText，异步）。这里保持同步接口：返回上一次读回的前三行，并发起下一次读——比 2D 钩子晚约一次 Worker
    // 往返，性能用例在桌面上的回显耗时因此偏大一点（见 SIGO-187 证据偏差）。
    const remote = new WeakMap<HTMLCanvasElement, string>();
    const screenText = (canvas: HTMLCanvasElement) => {
      const host: unknown = Reflect.get(window, "sigoTerminalScreen");
      const read = host && typeof host === "object" ? Reflect.get(host, "screenText") : undefined;
      if (typeof read !== "function") return "";
      void (read(canvas) as Promise<string | undefined>).then((text) => {
        if (text !== undefined) remote.set(canvas, text.split("\n").slice(0, 3).join(""));
      });
      return remote.get(canvas) ?? "";
    };
    Reflect.set(window, "__rowZero", (canvas: HTMLCanvasElement) => {
      const own = rows.get(canvas);
      if (own?.size)
        return [...own.entries()]
          .sort(([a], [b]) => a - b)
          .map(([, [, text]]) => text)
          .join("");
      return screenText(canvas);
    });
  });
}

export const rowZero = (canvas: Locator) =>
  canvas
    .evaluate((element) =>
      (Reflect.get(window, "__rowZero") as (canvas: HTMLCanvasElement) => string)(
        element as HTMLCanvasElement,
      ),
    )
    .catch(() => "");
