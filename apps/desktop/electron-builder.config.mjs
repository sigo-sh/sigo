// electron-builder 打包配置（ADR-0210 §1 / §7）。
//
// 按 HL 网络出两个 App：bundle id / 产品名不同，可同机并存。网络取构建期 `NETWORK`，
// 必须与 `pnpm -F web build:desktop` 出产物时的 `NETWORK` 一致（一份构建只对应一个网络）。
// 第一版只发 testnet（ADR-0210 §8），缺省即 testnet。
//
// 本地 `pnpm -F desktop package` 出**未签名**包；CI 发版（.github/workflows/desktop-release.yml）经 env 注入
// 版本号与签名凭据（releaseConfig.mjs），产物由 CI 上传 R2，这里只 `--publish never`。
import { createRequire } from "node:module";

import { desktopAppIdentity } from "./appIdentity.mjs";
import { PACKAGED_FUSES } from "./packagedHardening.mjs";
import { desktopReleaseConfig } from "./releaseConfig.mjs";

const { appId, productName, packageName, artifactSlug, deepLinkScheme, updateFeedUrl } =
  desktopAppIdentity();
const release = desktopReleaseConfig();
// 显式给 Electron 版本：extraMetadata 改了包名后，electron-builder 在 hoisted monorepo 里推断不出它。
const electronVersion = createRequire(import.meta.url)("electron/package.json").version;

/** @type {import("electron-builder").Configuration} */
export default {
  appId,
  productName,
  electronVersion,
  // 写进包内 package.json：Electron 以 `productName` 命名 userData 目录（shell-state、SIGLA-1765 的 agent 私钥）。
  // 不写则两个网络的 App 都落到 `desktop/`，同机并存时互相覆盖状态。
  // `name`：electron-updater 的下载缓存目录按它命名（`<name>-updater`），两网 App 同机并存不能共用一份。
  // `version` = CI 发版序号（releaseConfig.mjs）；本地不设则沿用 package.json。
  extraMetadata: {
    name: packageName,
    productName,
    ...(release.version ? { version: release.version } : {}),
  },
  // 产物名不带空格，便于 CI 与下载链接引用。
  artifactName: `${artifactSlug}-\${version}-\${os}-\${arch}.\${ext}`,
  directories: {
    output: "dist",
    buildResources: "resources",
  },
  // main / preload 已由 electron-vite 全量内联（externalizeDeps: false），包内不需要 node_modules。
  // 渲染层 = apps/web build:desktop 产物，进 asar 的 `renderer/`，由 `app://sigla/` 协议读取（与
  // src/main/rendererSource.ts 的 WEB_DESKTOP_BUILD_DIR / PACKAGED_RENDERER_DIR 对应）。🔒 不放 extraResources：
  // 那样改 `Resources/renderer` 里的 JS 就能在渲染层主 frame 跑代码、经 IPC 拿 agent 私钥，asar 完整性校验管不到
  // （ADR-0265 §3，修订 ADR-0210 §3）。
  files: [
    "out/**",
    "package.json",
    "!**/*.map",
    { from: "../web/dist-desktop", to: "renderer", filter: ["**/*", "!**/*.map"] },
    // 加固确认窗原生 addon（ADR-0275 §2，`pnpm -F desktop build` 编出 universal 的 .node）；只有 macOS 有。
    ...(process.platform === "darwin"
      ? [
          {
            from: "native/build",
            to: "native",
            // 加固确认窗 addon（main）+ 节点密钥 Keychain addon（执行器）+ relay（Chrome Native Messaging 宿主）
            // + 沙箱启动器的原生一跳与文件 helper（SIGLA-2254，沙箱里 exec，必须是独立可执行文件）。
            filter: [
              "hardened-confirm.node",
              "keychain.node",
              "sigla-relay",
              "sigla-sandbox-spawn",
              "sigla-files",
              "sigla-procs",
            ],
          },
        ]
      : []),
  ],
  // `.node` 不能在 asar 里 dlopen：解包到 app.asar.unpacked，Electron 的 asar 补丁按原路径找到它。
  // 🔴 实测 `native/*.node` 不命中（.node 仍进了 asar 本体，scripts/assert-packaged-hardening.mjs 抓到），须 `**/*.node`。
  // 解包文件由 electron-builder 用同一 Developer ID + hardened runtime 签名（库验证要求同一 Team ID）。
  // relay 由 Chrome 直接 exec，也得在 asar 外（main 在 userData 里放指向它的启动链接）。
  // 沙箱启动器与文件 helper 同理：要被 exec（helper 是 H2 profile 里 Sigla.app 内唯一放行 exec 的文件）。
  // 🔴 匹配的是**源路径**（`native/build/<名>`），不是包内的 `native/<名>`：`native/sigla-relay` 与 `**/native/sigla-relay` 都不命中，
  // 三个可执行文件全进了 asar 本体（SIGLA-2254 公证包实测，assert-packaged-hardening 抓到）。按文件名匹配。
  asarUnpack: [
    "**/*.node",
    "**/sigla-relay",
    "**/sigla-sandbox-spawn",
    "**/sigla-files",
    "**/sigla-procs",
  ],
  asar: true,
  // 打包加固（ADR-0265 §3）：两个平台都翻；只作用于打包产物，e2e 起的未打包 Electron 不受影响。
  // CI 读产物逐条断言（scripts/assert-packaged-hardening.mjs，与这里共用 PACKAGED_FUSES）。
  // `resetAdHocDarwinSignature`：翻 fuse 改了 Electron 二进制，原 ad-hoc 签名随之失效；未签名的本地包在 Apple Silicon
  // 上会被内核直接 SIGKILL。发版包随后由 Developer ID 重签，不受影响。
  electronFuses: { ...PACKAGED_FUSES, resetAdHocDarwinSignature: true },
  // 深链（ADR-0210 §6）：macOS 写进 Info.plist 的 CFBundleURLTypes，Windows 由 NSIS 安装器写注册表。
  protocols: [{ name: productName, schemes: [deepLinkScheme] }],
  // 全部依赖都是 devDependencies 且已打进 bundle；唯一的原生模块是自己编的 N-API addon（ABI 稳定，不随 Electron 重编）。
  npmRebuild: false,
  // 自动更新 feed（ADR-0210 §7）：写进包内 `app-update.yml` 供 electron-updater 读，并在 dist 生成
  // `latest-mac.yml` / `latest.yml`。上传由 CI 做（R2 走 S3 API），不用 electron-builder 的 publisher。
  publish: [{ provider: "generic", url: updateFeedUrl }],
  mac: {
    category: "public.app-category.finance",
    target: [
      { target: "dmg", arch: ["universal"] },
      { target: "zip", arch: ["universal"] },
    ],
    // 本地 null = 不签名；CI 发版自动发现 CSC_LINK 导入的 Developer ID 身份并 notarize。
    identity: release.mac.identity,
    notarize: release.mac.notarize,
    // notarize 要求 hardened runtime；V8 JIT 需要的最小 entitlements 见文件头注。
    hardenedRuntime: true,
    // universal 合并 arm64 / x64 两份 app 时，已是 universal 的同一份原生件（.node 与解包的可执行文件）在两边一致，按 x64 文件放行。
    x64ArchFiles: "**/native/*",
    entitlements: "resources/entitlements.mac.plist",
    entitlementsInherit: "resources/entitlements.mac.plist",
  },
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    // Azure Trusted Signing（ADR-0210 §7，不用 EV 硬件 token）。publisherName 同时写进 `app-update.yml`：
    // electron-updater 装更新前校验新安装包的签名发布者与它一致，防 feed 被替换。
    ...(release.win.azureSignOptions ? { azureSignOptions: release.win.azureSignOptions } : {}),
  },
  nsis: {
    oneClick: true,
    perMachine: false,
  },
};
