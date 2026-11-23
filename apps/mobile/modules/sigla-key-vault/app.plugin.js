/* eslint-disable @typescript-eslint/no-require-imports -- config plugin 由 expo prebuild 以 Node CommonJS 加载（非 app bundle），require 是生态强制约定 */
// Sigla Key Vault config plugin（ADR-0177 存储决议 / SIGLA-1479）。原生模块本身走 autolinking，不需要 plugin；
// 这里只写 App 级配置：
//   - iOS：NSFaceIDUsageDescription（确认档条目带 .userPresence，读时弹 Face ID；缺这条 Face ID 设备直接崩）。
//   - iOS：云备份的 iCloud Documents 容器 `iCloud.<bundle id>`（SIGLA-1486）——entitlements 三项 + Info.plist
//     `SiglaICloudContainer`（Swift 读这一个键，与 entitlements 同源）。容器在 Apple Developer 侧要随 App ID 开 iCloud
//     能力（EAS 构建按 entitlements 同步 capability）。
//   - iOS：Info.plist `SiglaUserAuthEnvironment`（SIGLA-1630）/ Android：manifest `<meta-data
//     pro.sigla.keyvault.USER_AUTH_ENVIRONMENT>`（SIGLA-1702）= 构建期 `EXPO_PUBLIC_HL_NETWORK`（eas.json profile env /
//     本地 .env.local，与 JS bundle 同一个源）。Sigla 用户登录的 SIWE 原文只按这个环境的可信配置放行；值写进包，
//     运行期 JS 改不了。未配 / 非法 ⇒ 不写这个键，原生登录签名失败关闭（不猜环境）。切网后要重 prebuild。
//   - Android：allowBackup=false + dataExtractionRules 全域排除——金库密文落 noBackupFilesDir 本就不进备份，
//     但已保存账户等元数据若随云备份 / 设备迁移过去，新设备会出现「有账户、无密钥」的悬空本地钱包；
//     与「卸载重装 = 新设备」同一口径，整 App 不迁移。
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
} = require("expo/config-plugins");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const FACE_ID_USAGE = "Sigla uses Face ID to confirm signatures made with your on-device wallet.";
const RULES_RESOURCE = "sigla_data_extraction_rules";
const DOMAINS = ["root", "file", "database", "sharedpref", "external"];
const excludeAll = DOMAINS.map((domain) => `    <exclude domain="${domain}" path="." />`).join(
  "\n",
);
const DATA_EXTRACTION_RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${excludeAll}
  </cloud-backup>
  <device-transfer>
${excludeAll}
  </device-transfer>
</data-extraction-rules>
`;

const withFaceIdUsage = (config) =>
  withInfoPlist(config, (cfg) => {
    cfg.modResults.NSFaceIDUsageDescription =
      cfg.modResults.NSFaceIDUsageDescription ?? FACE_ID_USAGE;
    return cfg;
  });

const iCloudContainerOf = (config) => {
  const bundleIdentifier = config.ios?.bundleIdentifier;
  if (!bundleIdentifier)
    throw new Error("[sigla-key-vault] ios.bundleIdentifier is required for iCloud backup");
  return `iCloud.${bundleIdentifier}`;
};

const withICloudBackupContainer = (config) => {
  const container = iCloudContainerOf(config);
  const withPlist = withInfoPlist(config, (cfg) => {
    cfg.modResults.SiglaICloudContainer = container;
    return cfg;
  });
  return withEntitlementsPlist(withPlist, (cfg) => {
    cfg.modResults["com.apple.developer.icloud-container-identifiers"] = [container];
    cfg.modResults["com.apple.developer.ubiquity-container-identifiers"] = [container];
    cfg.modResults["com.apple.developer.icloud-services"] = ["CloudDocuments"];
    return cfg;
  });
};

const USER_AUTH_ENVIRONMENTS = ["testnet", "mainnet"];

const USER_AUTH_ENVIRONMENT_META = "pro.sigla.keyvault.USER_AUTH_ENVIRONMENT";

const userAuthEnvironment = () => {
  const network = process.env.EXPO_PUBLIC_HL_NETWORK;
  return USER_AUTH_ENVIRONMENTS.includes(network) ? network : undefined;
};

const withUserAuthEnvironment = (config) => {
  const withPlist = withInfoPlist(config, (cfg) => {
    const environment = userAuthEnvironment();
    if (environment) cfg.modResults.SiglaUserAuthEnvironment = environment;
    else delete cfg.modResults.SiglaUserAuthEnvironment;
    return cfg;
  });
  return withAndroidManifest(withPlist, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    const environment = userAuthEnvironment();
    if (environment)
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(
        app,
        USER_AUTH_ENVIRONMENT_META,
        environment,
      );
    else
      AndroidConfig.Manifest.removeMetaDataItemFromMainApplication(app, USER_AUTH_ENVIRONMENT_META);
    return cfg;
  });
};

const withDataExtractionRulesFile = (config) =>
  withDangerousMod(config, [
    "android",
    (cfg) => {
      const xmlDir = join(cfg.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
      mkdirSync(xmlDir, { recursive: true });
      writeFileSync(join(xmlDir, `${RULES_RESOURCE}.xml`), DATA_EXTRACTION_RULES);
      return cfg;
    },
  ]);

const withNoBackupManifest = (config) =>
  withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    app.$["android:allowBackup"] = "false";
    app.$["android:dataExtractionRules"] = `@xml/${RULES_RESOURCE}`;
    return cfg;
  });

module.exports = (config) => {
  // Expo 自带的 allowBackup mod 读这个字段；同时置位，免得它在本 plugin 之后把 manifest 改回 true
  config.android = { ...config.android, allowBackup: false };
  return withNoBackupManifest(
    withDataExtractionRulesFile(
      withUserAuthEnvironment(withICloudBackupContainer(withFaceIdUsage(config))),
    ),
  );
};
/* eslint-enable @typescript-eslint/no-require-imports -- 与文件头 disable 配对 */
