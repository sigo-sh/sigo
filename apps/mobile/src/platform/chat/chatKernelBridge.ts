// `src/ui` 不许直接 import 业务包（ADR-0331 §5，零白名单），统一界面要的 kernel 纯函数经这里中转。
// 实现仍只有 `@sigla/chat-kernel` 一份；本文件只是壳级适配，不复制逻辑。
export { chatTimeMarkLabel, hasMenuActions } from "@sigla/chat-kernel";
