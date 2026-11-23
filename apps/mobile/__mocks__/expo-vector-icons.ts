/**
 * `@expo/vector-icons` 的测试替身（SIGLA-1607）——由 `vitest.config.ts` 的 alias **无条件**装上，
 * 与 `expo-image` 同一治法。
 *
 * 为什么必须替换：包内 `build/*.js` 是 ESM 产物却写**无扩展名**相对 import（`from './createIconSet'`），
 * node 的 ESM 解析直接抛 `Cannot find module …/build/createIconSet`。`Button` / `Chip` 自 SIGLA-1607 起
 * 自己渲染图标槽，任何经真 `Button` 渲染的测试都会在 import 期炸，报错与被测逻辑无关。
 *
 * 替身退化成 host 字符串元素（与各测试自写的 `{ Ionicons: "Ionicons" }` 同形），断言可读 `name` / `color`。
 * 测试文件自己 `vi.mock("@expo/vector-icons", …)` 照常盖过本替身。
 * SIGLA-1692 起全仓只有 `ui/primitives/icon/Icon.tsx` 渲染它（图标单门）；不再 import 真身的类型——
 * 那会撞上图标单门的 lint 闸，而 alias 只换运行时，测试的类型面本就解析到真身。
 */
export const Ionicons = "Ionicons";
