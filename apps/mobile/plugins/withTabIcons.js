/* eslint-disable @typescript-eslint/no-require-imports -- config plugin 由 expo prebuild 以 Node CommonJS 加载（非 app bundle），require 是生态强制约定 */
// 底部 NativeTabs Android 图标资源的 config plugin（SIGLA-942 / ADR-0157 §3）。
//
// `android/` 是 CNG 产物、不入库，`Trigger.Icon` 的 `drawable` 引用的资源必须在 prebuild 时拷进原生工程：
// `assets/tab-icons/drawable/*.xml` → `android/app/src/main/res/drawable/`。
// iOS 自 SIGLA-1692（ADR-0203 决策 8）起用 SF Symbols，无资源可拷。
// 资源本身由 `scripts/gen-tab-icons.mjs` 生成（目录不叫 android/：该名字被本包 .gitignore 当 CNG 产物忽略）。改了资源要重跑 prebuild + 重编 native。
const { cpSync, mkdirSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { withDangerousMod } = require("expo/config-plugins");

const SOURCE = join(__dirname, "..", "assets", "tab-icons");

function copyEntries(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from)) {
    cpSync(join(from, entry), join(to, entry), { recursive: true });
  }
}

const withTabIconsAndroid = (config) =>
  withDangerousMod(config, [
    "android",
    (cfg) => {
      const res = join(cfg.modRequest.platformProjectRoot, "app", "src", "main", "res", "drawable");
      copyEntries(join(SOURCE, "drawable"), res);
      return cfg;
    },
  ]);

module.exports = withTabIconsAndroid;
/* eslint-enable @typescript-eslint/no-require-imports -- 与文件头 disable 配对 */
