#!/usr/bin/env node
/* eslint-disable no-console -- Node 前置闸脚本，console 即输出手段 */
/**
 * 本地 iOS 构建前置闸：由 `pnpm ship:build`（ship-testflight 步骤 3）调用，也可单独跑。
 *
 * 拦的两种失败都是**环境**、不是代码，且都能秒判，却在真实构建里各烧掉一整轮：
 *  1) `xcode-select` 指向 CommandLineTools ⇒ 没有 iOS SDK。Rust 金库
 *     （`modules/sigla-key-vault`）编 ios 目标时 `xcrun --sdk iphoneos` 报错，
 *     pod install 只抛一句 `ensure-ios.sh（指纹 / build-ios.sh）失败`，离真因很远。
 *  2) 卷上可用空间不足 ⇒ 编译十几分钟后才在 archive 阶段 `No space left on device`，
 *     并在 `$TMPDIR/eas-build-local-nodejs/` 留下 ~9 GB 临时目录（反过来加剧 2）。
 *     本仓实测 archive 峰值 ~14 GB。
 *
 * 用法：node scripts/mobile-build-preflight.mjs
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** archive 峰值实测 ~14 GB，留一倍余量吸收 Rust / pods / 中间产物波动 */
const MIN_FREE_GB = 25;

const run = (cmd, args, env) => spawnSync(cmd, args, { encoding: "utf8", env: env ?? process.env });

const firstLine = (text) => (text ?? "").trim().split("\n")[0];

/** 用给定 DEVELOPER_DIR（不传 = 沿用本机 xcode-select）问 iOS SDK 路径；问不到返回 null */
const iosSdkPath = (developerDir) => {
  const env = developerDir ? { ...process.env, DEVELOPER_DIR: developerDir } : process.env;
  const result = run("xcrun", ["--sdk", "iphoneos", "--show-sdk-path"], env);
  return result.status === 0 ? result.stdout.trim() : null;
};

/** /Applications 下的 Xcode，版本号大的在前（Xcode-27.1.0.app → Xcode-26.6.0.app） */
const installedXcodes = () =>
  readdirSync("/Applications")
    .filter((name) => /^Xcode[^/]*\.app$/.test(name))
    .sort((a, b) => {
      const version = (name) => name.match(/\d+(?:\.\d+)*/g)?.map(Number) ?? [];
      const [x = [], y = []] = [version(a), version(b)];
      for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
        if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
      }
      return 0;
    })
    .map((name) => join("/Applications", name));

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

// ① iOS SDK —— 本机 xcode-select 指向 CLT 是常态，先把可用的那支 Xcode 找出来再报错
const sdkPath = iosSdkPath();
if (!sdkPath) {
  const activeDir = firstLine(run("xcode-select", ["-p"]).stdout);
  const working = installedXcodes()
    .map((app) => ({ app, sdk: iosSdkPath(join(app, "Contents", "Developer")) }))
    .filter(({ sdk }) => sdk);
  const hint = process.env.DEVELOPER_DIR
    ? `  DEVELOPER_DIR 当前指向 ${process.env.DEVELOPER_DIR}，但那支 Xcode 没有可用 iOS SDK。`
    : `  xcode-select 当前指向 ${activeDir || "(未知)"}，其中没有 iOS SDK。`;
  const fix = working.length
    ? `  export DEVELOPER_DIR=${join(working[0].app, "Contents", "Developer")}   # 本机可用的一支（${working[0].sdk}）\n  或者：sudo xcode-select -s ${join(working[0].app, "Contents", "Developer")}`
    : `  /Applications 下没有一支 Xcode 带 iOS SDK：装完整 Xcode（App Store 或 developer.apple.com），别用 Command Line Tools 出 iOS 包。`;
  fail(
    `✖ 找不到 iOS SDK（xcrun --sdk iphoneos --show-sdk-path 失败）。\n${hint}\n${fix}\n` +
      `  设好后用同一条命令复核，再重跑。`,
  );
}

// ② 磁盘 —— 阈值打在 TMPDIR 所在卷（eas --local 的全部临时产物都落在那里）
const tempDir = process.env.TMPDIR || "/tmp";
const df = run("df", ["-k", tempDir]);
if (df.status !== 0) fail(`✖ 读不到 ${tempDir} 所在卷的可用空间：${firstLine(df.stderr)}`);
// df 末尾有换行，split 出的最后一格是空串 —— 先 trim 再取末行
const columns = df.stdout.trim().split("\n").pop().split(/\s+/);
const freeGb = Number(columns[3]) / 1024 / 1024;
if (!Number.isFinite(freeGb) || freeGb >= MIN_FREE_GB) {
  // 读不到数字时不拦（df 方言差异），拦住正常构建的代价比漏判大
} else {
  fail(
    `✖ 磁盘可用空间 ${freeGb.toFixed(1)} GB，低于出包所需的 ${MIN_FREE_GB} GB。\n` +
      `  archive 会在编译十几分钟后才撞 No space left on device，先清再跑。按回收优先级：\n` +
      `    1. rm -rf "$TMPDIR"/eas-build-local-nodejs          # 失败构建遗留，单次 ~9 GB\n` +
      `    2. rm -rf apps/mobile/modules/sigla-key-vault/rust/target   # Rust 构建缓存，可再生\n` +
      `    3. pod cache clean --all && rm -rf ~/Library/Caches/CocoaPods\n` +
      `    4. ~/Library/Developer/Xcode/Archives（历史 .xcarchive，体积最大，先确认不要了）`,
  );
}

// ③ Rust 金库 —— podspec 在 pod install 期就要编 ios 静态库
const cargo = run("cargo", ["--version"]);
if (cargo.status !== 0) {
  fail(
    `✖ 找不到 cargo（Rust 工具链）：modules/sigla-key-vault 的 podspec 会在 pod install 期编 iOS 库。\n` +
      `  装一次：curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh，然后重开 shell。`,
  );
}

// ④ fastlane —— eas build --local 的 iOS 打包驱动
if (run("/usr/bin/which", ["fastlane"]).status !== 0) {
  fail(`✖ 找不到 fastlane，eas build --local iOS 必需要它。\n  装一次：brew install fastlane`);
}

const xcodeVersion = firstLine(run("xcodebuild", ["-version"]).stdout).replace(/^Xcode\s+/, "");
console.log(
  `✔ iOS 构建前置通过：Xcode ${xcodeVersion || "(版本未知)"} · SDK ${sdkPath.split("/").pop()} · ` +
    `可用 ${freeGb.toFixed(1)} GB · ${firstLine(cargo.stdout)}`,
);
/* eslint-enable no-console -- 配对文件头 disable */
