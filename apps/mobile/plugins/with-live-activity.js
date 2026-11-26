// Sigo 自写的 config plugin：给 iOS 加锁屏实时活动的 Widget Extension（SigoActivityWidget；
// 不能叫 SigoLiveActivity，否则扩展的 Swift 模块会遮住同名的原生模块 pod）。
// 实时活动由服务端网关经 APNs push-to-start 启动，Widget 渲染时用 App Group 文件里的展示密钥
// 解密最前一条等你处理（Widget 读不到钥匙串，SIGO-73）。主 App 声明支持实时活动；
// App Group 由 with-notification-service.js 加。重复 prebuild 时不重复添加 target。
const fs = require("node:fs");
const path = require("node:path");

const { withDangerousMod, withInfoPlist, withXcodeProject } = require("expo/config-plugins");

const TARGET = "SigoActivityWidget";
const SOURCE = path.join(__dirname, "live-activity");
const SWIFT = ["SigoLiveActivityWidget.swift", "SigoActivityAttributes.swift"];
const FILES = [...SWIFT, "Info.plist", `${TARGET}.entitlements`];
/** push-to-start 需要 iOS 17.2；扩展单独设部署版本，主 App 不受影响。 */
const DEPLOYMENT_TARGET = "17.2";

function withLiveActivitySupport(config) {
  return withInfoPlist(config, (mod) => {
    mod.modResults.NSSupportsLiveActivities = true;
    return mod;
  });
}

function withExtensionFiles(config) {
  return withDangerousMod(config, [
    "ios",
    (mod) => {
      const directory = path.join(mod.modRequest.platformProjectRoot, TARGET);
      fs.mkdirSync(directory, { recursive: true });
      for (const file of FILES)
        fs.copyFileSync(path.join(SOURCE, file), path.join(directory, file));
      return mod;
    },
  ]);
}

function withExtensionTarget(config) {
  return withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    if (project.pbxTargetByName(TARGET)) return mod;
    const bundleId = `${config.ios.bundleIdentifier}.LiveActivity`;
    const group = project.addPbxGroup(FILES, TARGET, TARGET);
    project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
    const target = project.addTarget(TARGET, "app_extension", TARGET, bundleId);
    project.addBuildPhase(SWIFT, "PBXSourcesBuildPhase", "Sources", target.uuid);
    project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
    // WidgetKit / SwiftUI / ActivityKit 由 Swift 的 import 自动链接。
    project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);

    const configurations = project.pbxXCBuildConfigurationSection();
    const appSettings = Object.values(configurations).find(
      (entry) => entry?.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER === config.ios.bundleIdentifier,
    )?.buildSettings;
    for (const entry of Object.values(configurations)) {
      const settings = entry?.buildSettings;
      if (!settings || settings.PRODUCT_NAME !== `"${TARGET}"`) continue;
      Object.assign(settings, {
        INFOPLIST_FILE: `${TARGET}/Info.plist`,
        CODE_SIGN_ENTITLEMENTS: `${TARGET}/${TARGET}.entitlements`,
        CODE_SIGN_STYLE: "Automatic",
        IPHONEOS_DEPLOYMENT_TARGET: DEPLOYMENT_TARGET,
        SWIFT_VERSION: "5.0",
        TARGETED_DEVICE_FAMILY: '"1,2"',
        MARKETING_VERSION: "1.0",
        CURRENT_PROJECT_VERSION: "1",
        GENERATE_INFOPLIST_FILE: "NO",
        ...(appSettings?.DEVELOPMENT_TEAM && { DEVELOPMENT_TEAM: appSettings.DEVELOPMENT_TEAM }),
      });
    }
    return mod;
  });
}

module.exports = function withLiveActivity(config) {
  return withExtensionTarget(withExtensionFiles(withLiveActivitySupport(config)));
};
