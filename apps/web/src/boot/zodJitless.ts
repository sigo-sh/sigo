/**
 * 关掉 zod 4 的 JIT（`jitless`），给强制 CSP 让路（SIGLA-1397）。
 *
 * zod 4 解析 object schema 前会用 `new Function("")` 探测能不能 eval；script-src 不放 `'unsafe-eval'`
 * 时探针被拦、zod 自己吞掉异常退回解释执行——功能无损，但**每页都产出一条 CSP 违规报告**
 * （testnet Report-Only 实测，来源 web Bot 拉进来的 `@sigla/bot` schema），把真违规淹没在噪音里。
 * 开 `jitless` 后 zod 直接跳过探针（zod `v4/core/util.js` 的 `allowsEval`）。
 *
 * 直接配置 globalThis，让本壳与 contexts 的 zod 4.x 副本共享 jitless 设置。
 * 只改字段不换对象：zod 先加载时已持有该对象的引用。
 *
 * 必须在任何 schema 首次 parse 之前执行（`allowsEval` 惰性求值、结果缓存），故由 `boot/router.tsx`
 * 第一行副作用 import。
 */
const holder = globalThis as { __zod_globalConfig?: { jitless?: boolean } };
(holder.__zod_globalConfig ??= {}).jitless = true;
