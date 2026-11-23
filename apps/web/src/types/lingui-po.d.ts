// @lingui/vite-plugin 把 `.po` import 编译为 { messages }。
// 用 inline import 类型，保持本文件 script 形态（避免 wildcard declare module 退化为 augmentation，
// 参见 raw-imports.d.ts 同款注意事项）。
declare module "*.po" {
  export const messages: import("@lingui/core").Messages;
}
