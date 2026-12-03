// 中文字面预热（SIGO-290）：界面字体（Inter、系统字体）没有中文字形，中文按字重、字号回退到系统字体。某个组合第一次
// 出现时，浏览器在那次排版里同步做字体回退与整形——Inbox 首次点开 agent 时「等你回复」条和「⌘J 下一个」就让点击
// 处理里的强制排版多了几十毫秒。启动后空闲时把界面用到的组合离屏排一次，回退字体与整形缓存先就位。
// 只预热字体，不改后台标签的排版语义。

/** 界面用到的字号与字重（Tailwind 类，与组件同一套 token）。 */
const SIZES = ["text-caption", "text-label", "text-body"] as const;
const WEIGHTS = ["font-normal", "font-medium", "font-semibold"] as const;
/** 正文继承页面字体；`font-sans` 是 Kbd 等组件用的系统字体栈。 */
const FAMILIES = ["", "font-sans"] as const;

/** agent 底栏与常见界面文案（覆盖常用字即可，回退字体按组合加载一次）。 */
export const WARMUP_TEXT =
  "等你回复 · 刚刚 分钟 还有个在等你 下一个 终端 标签 空间 收件箱 输入 接管 本机 电脑";

/** 等空闲的上限：一直忙也在这之后做。 */
const IDLE_TIMEOUT_MS = 2000;

let started = false;

/** 页面启动后调用一次：字体就绪后、空闲时离屏排版一次再移除。 */
export function startFontWarmup(): void {
  if (started || typeof document === "undefined") return;
  started = true;
  const fonts = document.fonts?.ready ?? Promise.resolve();
  void fonts.then(() => whenIdle(warmFonts));
}

function whenIdle(run: () => void) {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    return;
  }
  // WebKit 没有 requestIdleCallback：退回一个宏任务。
  setTimeout(run, 0);
}

/** 同一任务里挂上、排版、移除：页面上看不到，也不会被查询到。 */
export function warmFonts(): void {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText =
    "position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;white-space:nowrap";
  for (const family of FAMILIES)
    for (const size of SIZES)
      for (const weight of WEIGHTS) {
        const span = document.createElement("span");
        span.className = [family, size, weight].filter(Boolean).join(" ");
        span.textContent = WARMUP_TEXT;
        host.append(span);
      }
  document.body.append(host);
  host.getBoundingClientRect();
  host.remove();
}
