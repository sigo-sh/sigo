// Sigo 自写的 config plugin：给 iOS 加 Notification Service Extension（SigoNotificationService），
// 让锁屏提醒在显示前解密。主 App 与扩展共用 App Group「group.sh.sigo.app」作钥匙串访问组，
// 推送密钥存在那里；主 App 另加 time-sensitive 通知权限。重复 prebuild 时不重复添加 target。
const fs = require("node:fs");
const path = require("node:path");

const {
  withDangerousMod,
  withEntitlementsPlist,
  withXcodeProject,
} = require("expo/config-plugins");

const TARGET = "SigoNotificationService";
const APP_GROUP = "group.sh.sigo.app";
const SOURCE = path.join(__dirname, "notification-service");
const FILES = ["NotificationService.swift", "Info.plist", `${TARGET}.entitlements`];

function withAppEntitlements(config) {
  return withEntitlementsPlist(config, (mod) => {
    const groups = new Set(mod.modResults["com.apple.security.application-groups"] ?? []);
    groups.add(APP_GROUP);
    mod.modResults["com.apple.security.application-groups"] = [...groups];
    mod.modResults["com.apple.developer.usernotifications.time-sensitive"] = true;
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
    const bundleId = `${config.ios.bundleIdentifier}.NotificationService`;
    const group = project.addPbxGroup(FILES, TARGET, TARGET);
    project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup);
    const target = project.addTarget(TARGET, "app_extension", TARGET, bundleId);
    project.addBuildPhase(
      ["NotificationService.swift"],
      "PBXSourcesBuildPhase",
      "Sources",
      target.uuid,
    );
    project.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
    project.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);

    const configurations = project.pbxXCBuildConfigurationSection();
    // 跟随主 App 的部署版本与签名团队。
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
        IPHONEOS_DEPLOYMENT_TARGET: appSettings?.IPHONEOS_DEPLOYMENT_TARGET ?? "16.4",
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

module.exports = function withNotificationService(config) {
  return withExtensionTarget(withExtensionFiles(withAppEntitlements(config)));
};
