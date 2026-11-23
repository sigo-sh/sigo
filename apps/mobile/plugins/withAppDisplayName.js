/* eslint-disable @typescript-eslint/no-require-imports -- config plugin 由 expo prebuild 以 Node CommonJS 加载（非 app bundle），require 是生态强制约定 */
// 主屏显示名的 config plugin（ADR-0303 §1，SIGLA-2411）：Sigla / Sigla Testnet 按网络分，由 `app.config.ts` 传入。
//
// 为什么不直接改 `expo.name`：Expo 拿 `name` 生成 CNG 原生工程名（`ios/SiglaMobile.xcworkspace`、scheme / .app 名），
// `scripts/ios-sim.sh`、`ios-device.sh` 与 `tooling/mobile-performance` 都按 `SiglaMobile` 找产物。两个网络共用一个工程名、只换显示名，
// 工具链不用跟着网络分叉。这里覆盖 iOS `CFBundleDisplayName` / `CFBundleName` 与 Android `app_name`。
const { AndroidConfig, withInfoPlist, withStringsXml } = require("expo/config-plugins");

/** @type {import("expo/config-plugins").ConfigPlugin<{ displayName: string }>} */
const withAppDisplayName = (config, { displayName }) => {
  if (typeof displayName !== "string" || displayName === "") {
    throw new Error("[withAppDisplayName] displayName is required");
  }
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.CFBundleDisplayName = displayName;
    // 系统授权框（ASWebAuthenticationSession「"…" Wants to Use … to Sign In」）读的是 CFBundleName，缺省是工程名 `SiglaMobile`，
    // 两个 App 在这里分不出来；覆盖成显示名（≤ 15 字符），工程 / 产物名不变。
    cfg.modResults.CFBundleName = displayName;
    return cfg;
  });
  return withStringsXml(config, (cfg) => {
    cfg.modResults = AndroidConfig.Strings.setStringItem(
      [AndroidConfig.Resources.buildResourceItem({ name: "app_name", value: displayName })],
      cfg.modResults,
    );
    return cfg;
  });
};

module.exports = withAppDisplayName;
/* eslint-enable @typescript-eslint/no-require-imports -- 配对 file-level disable（disable-enable-pair） */
