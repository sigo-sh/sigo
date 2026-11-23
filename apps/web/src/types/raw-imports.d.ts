// 为 Vite/Rsbuild 的 `?raw` 后缀 import 提供 TS 类型声明。
// 注意：本文件必须保持 script 形态（不写 import/export），否则 wildcard `declare module`
// 会变成 module augmentation 而不再生效（src/index.d.ts 因为 import 了 ts-reset 已是 module）。

declare module "*.css?raw" {
  const content: string;
  export default content;
}
