// 组件 Gallery 可见性（ADR-0185 决策 7，SIGLA-1592）：只看构建期网络，testnet 包可见、mainnet 包不可见。
// `EXPO_PUBLIC_HL_NETWORK` 由 eas.json 各 profile 构建期钉死（见 `platform/network/hlNetwork.ts`），运行期不切。
//
// 🔒 本函数只管「渲染不渲染」（About 入口行）。产物剔除另靠 `UiGalleryRoutes.tsx` 里**字面量三元**的动态
// import——metro 的常量折叠只认字面量比较、不展开函数调用，写成 `isGalleryVisible(...) ? import() : …`
// 会让 mainnet 包照样把故事打进去。两处判据同义，由 `galleryGate.test.ts` 对 stubEnv 的两种网络一起钉。
export function isGalleryVisible(buildNetwork: string | undefined): boolean {
  return buildNetwork === "testnet";
}
