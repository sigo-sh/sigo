# Sigla Key Vault（ADR-0177 决策 2）：Rust 核心经 UniFFI 出的 Swift 绑定 + Keychain / LocalAuthentication 薄壳。
#
# 源码构建、不提交二进制：xcframework 与生成的 Swift 绑定都 gitignored。「是否陈旧」只有一个判据：
# rust/scripts/ensure-ios.sh（fingerprint.sh 输出 vs ios/generated/.fingerprint），陈旧或缺失就跑 build-ios.sh release。
# 两处调用、与 Android gradle buildRustCore 同构：
#   ① 这里，podspec 求值期：CocoaPods 在 pod install 时就要解析 vendored_frameworks / source_files 的 glob，产物必须先在。
#      本地 prebuild / pod install、EAS 云端第 ⑩ 步都走这一条；本机没有 Rust toolchain 时直接失败并指路（不静默用旧产物）。
#   ② 下面的 script_phase，每次 xcodebuild：改了 src/*.rs 不跑 pod install 也会重编（SIGLA-1495，审计包 L-28）。
rust_dir = File.expand_path('../rust', __dir__)
unless system('bash', "#{rust_dir}/scripts/ensure-ios.sh")
  raise '[SiglaKeyVault] ensure-ios.sh（指纹 / build-ios.sh）失败：确认已装 Rust toolchain（https://rustup.rs）后重跑 pod install'
end

Pod::Spec.new do |s|
  s.name           = 'SiglaKeyVault'
  s.version        = '0.1.0'
  s.summary        = 'Sigla key vault: Rust secp256k1 / EIP-712 core with a Keychain-backed Swift shell'
  s.description    = 'Mnemonic, derivation and signing stay in native code; JS only receives addresses and signatures.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'LocalAuthentication', 'Security'

  # library 型 xcframework（.a + headers + module.modulemap），其 `SiglaKeyVaultFFI` C 模块供生成的 Swift 绑定 import。
  s.vendored_frameworks = 'SiglaKeyVaultCore.xcframework'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    # 下面的 script_phase 要写 modules/sigla-key-vault/{rust/target,ios}——沙箱只放行声明过的输入输出，显式关掉，不靠 Pods 工程当前默认值
    'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO',
  }

  # 增量重编（SIGLA-1495）：每次构建先过 ensure-ios.sh，指纹一致 ~0s no-op（EAS 干净 pod install 后必然一致），不一致才编。
  # 挂载点是 :before_headers 而不是 :before_compile——CocoaPods 先插 `[CP] Copy XCFrameworks`（把 xcframework 的 slice 拷进
  # PODS_XCFRAMEWORKS_BUILD_DIR，链接用的是那一份），再把 user script 挪到 Sources 下标处，:before_compile 就落在拷贝**之后**，
  # 本次构建链接的仍是旧 .a。:before_headers 挪到 Headers 下标处 = 本 target 第一个阶段，排在拷贝之前，第一次构建即生效。
  # 实测阶段顺序：[SiglaKeyVault] Build Rust core → Headers → [CP] Copy XCFrameworks → Sources → Frameworks。
  # always_out_of_date + 脚本内指纹早退，而不是 input_files：输入是 src/**/*.rs 的递归集合，Xcode 的输入清单不认 glob，
  # 手写清单加一个 .rs 就漏；fingerprint.sh 已是 pod install 求值期那一处的判据，两处共用同一个，不另造。
  # output_files 声明 xcframework = [CP] Copy XCFrameworks 的输入，让 Xcode 在依赖图上也把拷贝排在本阶段之后。
  # env -i：Xcode 给脚本阶段注入 SDKROOT / *_DEPLOYMENT_TARGET / ARCHS 等一整套 iOS 构建变量，会漏进 cargo 编宿主侧
  # build script / proc-macro 的链接（拿 iphonesimulator SDK 链 macOS 可执行文件）；只留最小环境，PATH 由 env.sh 补 rustup 位置。
  s.script_phase = {
    :name => '[SiglaKeyVault] Build Rust core',
    :execution_position => :before_headers,
    :shell_path => '/bin/bash',
    :always_out_of_date => '1',
    :output_files => ['${PODS_TARGET_SRCROOT}/SiglaKeyVaultCore.xcframework'],
    :script => <<~'SH',
      set -euo pipefail
      exec env -i HOME="$HOME" USER="${USER:-}" TMPDIR="${TMPDIR:-/tmp}" PATH="/usr/bin:/bin:/usr/sbin:/sbin" \
        DEVELOPER_DIR="$DEVELOPER_DIR" ${CARGO_HOME:+CARGO_HOME="$CARGO_HOME"} ${RUSTUP_HOME:+RUSTUP_HOME="$RUSTUP_HOME"} \
        bash "${PODS_TARGET_SRCROOT}/../rust/scripts/ensure-ios.sh"
    SH
  }

  # 壳 + UniFFI 生成的 Swift 绑定（同一 Swift module，壳直接调绑定的自由函数）
  s.source_files = '*.swift', 'generated/*.swift'
end
