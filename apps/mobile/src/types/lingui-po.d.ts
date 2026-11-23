// @lingui/metro-transformer 把 `.po` import 编译为 { messages }（对称 apps/web 的 vite-plugin）。
// 用 inline import 类型，保持本文件 script 形态（避免 wildcard declare module 退化为 augmentation）。
declare module "*.po" {
  export const messages: import("@lingui/core").Messages;
}
