// iOS 原生工程自检：`apps/mobile/ios/` 是 gitignored 的生成物，改名、改包名或先装 Pods
// 再下载 GhosttyKit 时不会自动更新，构建要么报找不到 libghostty，要么装出旧包名的 App。

/** 工程里出现的全部 PRODUCT_BUNDLE_IDENTIFIER。 */
function bundleIdentifiers(pbxproj) {
  const ids = pbxproj.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";\s]+)"?;/g);
  return [...new Set([...ids].map((match) => match[1]))];
}

/** 工程包名与 app.json 不一致时返回给人看的处理办法，一致时返回 undefined。 */
export function iosProjectProblem({ expected, pbxproj }) {
  const found = bundleIdentifiers(pbxproj);
  if (found.includes(expected)) return undefined;
  return [
    `apps/mobile/ios 的包名是 ${found.join("、") || "（未找到）"}，app.json 是 ${expected}。`,
    "原生工程是改名前生成的，深链和登录回跳会落到旧 App。先重新生成：",
    "  pnpm --filter @sigo/mobile exec expo prebuild --platform ios --clean",
  ].join("\n");
}

/** Pods 在 GhosttyKit.xcframework 之前装好时，工程里没有链接它，需要重新 pod install。 */
export function podsStale({ podfileLock, framework }) {
  return podfileLock < framework;
}
