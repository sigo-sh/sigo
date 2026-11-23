// Web kit 板的生成标记与手写板名单（ADR-0228 决策 3）。
// 纯 .mjs：生成器（kit.ts）与 scripts/design-lint.mjs（裸 node，不经 tsx）共用这一份，不再各抄一遍。
import { createHash } from "node:crypto";

export const MARKER_PREFIX = "<!-- @generated:web-kit ";
export const KIT_MARKER = /^<!-- @generated:web-kit sha256=([0-9a-f]{64}) [^\n]*-->\n/;

/** `web-kit-theme` 是手写的全画布主题开关板，不是生成物 */
export const HANDWRITTEN_KIT_BOARDS = new Set(["web-kit-theme.dc.html"]);

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** `web-kit-*` 里除手写板外都是生成物 */
export const isGeneratedKitBoard = (file) =>
  file.startsWith("web-kit-") && !HANDWRITTEN_KIT_BOARDS.has(file);
