// metro 把静态资产 import 编译为资产 id（number）——`assetExts` 里的扩展名都走这条路。
// RN 侧 `useFonts` / `Image` 的 source 直接吃这个 id。
// 有了它，字体资产就不必走 `require()`（其返回值是 any，会污染 no-unsafe-assignment）。
declare module "*.ttf" {
  const asset: number;
  export default asset;
}

declare module "*.png" {
  const asset: number;
  export default asset;
}

declare module "*.webp" {
  const asset: number;
  export default asset;
}
