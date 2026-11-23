// 启动副作用：必须在任何 HL transport / React 树之前求值（被 index.js 第一行 import）。
//
// 1) polyfill —— Hermes/RN 缺失全局补丁。此清单是 prototype 的核心产出之一，
//    每加一项都在 FINDINGS.md 记下「为什么」。当前实测最小集：
//    - Event/EventTarget：Hermes 缺全局 `Event` 构造器，@nktkas WebSocketTransport 的事件机制
//      在模块求值期即引用 → 不补则崩在 AppRegistry 注册之前（"Property 'Event' doesn't exist"）。
//      必须先于任何 HL SDK import 求值。
import "event-target-polyfill";
//    - URL：RN 内置 URL 不完整（缺 searchParams 等），@nktkas HttpTransport 拼 endpoint 用得到。
import "react-native-url-polyfill/auto";
//    - crypto.getRandomValues：Hermes 没有 WebCrypto，而下单 cloid（shared-kernel `cryptoCloidGenerator`、
//      perps / spot Chase runner）与入金 nonce（funds `DepositExecutor`）都直接调 `globalThis.crypto.getRandomValues`。
//      Privy 三件套里唯一留下的一项（ADR-0182）：`TextEncoder` Hermes 自带、`TextDecoder` 由 Expo winter runtime 在
//      main module 之前装上（expo/src/winter/runtime.native.ts），ethers shims 随 Privy 一并退役。
import "react-native-get-random-values";
//    - Intl.PluralRules：见下方 `installPluralRules()`——它是本仓自己的模块，import 排序把它压在最后，
//      所以补丁清单的最后一项和它的调用都落在文件末尾。

// 2) HL 网络引导（SIGLA-712）：网络由构建期 env `EXPO_PUBLIC_HL_NETWORK` 决定（eas.json 各 profile 注入），
//    壳的平台运行时实例出生即定网（ADR-0323 §3，见 boot/platformRuntime.ts）。在这里提前求值它：
//    未配 / 非法值在任何 HL transport / React 树之前就抛（fail-fast，见 platform/network/hlNetwork.ts）；
//    根布局随后创建的壳级 realtime 与 Perps runtime 读到的已是对应网络。
import "./boot/platformRuntime";

import { installMessageEvent, installRandomUUID } from "./boot/chatRuntimeShims";
import type * as MetroSingletonSelfCheck from "./boot/metroSingletonSelfCheck";
import { installMobileClientVersion } from "./platform/client-version/mobileClientVersion";
import { installPluralRules } from "./platform/i18n/pluralRules";
// 3) 启动幕布（ADR-0240）：赶在首次渲染前接管原生启动屏，落点屏画好再收。
import { holdLaunchCurtain } from "./platform/launch-curtain/launchCurtain";
import { initMobileSentryFromEnv } from "./platform/observability/sentry";
import { markStartup } from "./platform/startup/startupTrace";

// 3) metro 单例收敛自检（SIGLA-716，__DEV__ only）：css-interop 在 bundle 里只许一份副本，
//    失配即抛并列出各副本路径（见 boot/metroSingletonSelfCheck.ts）。此刻全部模块已 define、尚未 init
//    业务模块，抛在这里最响。🔒 必须条件 require 而非静态 import：release 下 `__DEV__` 被内联为 false，
//    整个分支连同依赖边一并消除，自检模块不进产物（release 零开销、零抛出）。
if (__DEV__) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- 条件 require 才能让 release 产物不含自检模块（静态 import 会整份打进去）
  const selfCheck = require("./boot/metroSingletonSelfCheck") as typeof MetroSingletonSelfCheck;
  selfCheck.runMetroSingletonSelfCheck();
}

// Intl.PluralRules（Lingui i18n，ADR-0012 / ADR-0127）：Hermes 的 Intl 只有 Collator / DateTimeFormat /
// NumberFormat / getCanonicalLocales 四项（iOS 运行时实测；Android 侧为引擎源码 + 构建开关举证，未做
// 运行时实测），而 Lingui 的复数选择直接 `new Intl.PluralRules(...)`（@lingui/core/dist/index.mjs:79,82）
// ⇒ 必须先塞一个进全局。塞的是**本仓自带的最小实现**（规则表在 @sigla/i18n-locales，ADR-0094 单一语言
// 清单），不再是 @formatjs：后者连带 intl-locale / intl-getcanonicallocales / intl-localematcher /
// bigdecimal 整条链 = 23 模块 / 539.1 KiB（Atlas 实测），且其 GetOperands 对小数入参有 bug。账与引证见
// docs/spikes/mobile-rn-libs/plural-rules-FINDINGS.md。
// ⇒ Intl.Locale / Intl.getCanonicalLocales 两项自此**不再 polyfill**（前者随 @formatjs 一起走了，后者早在
// SIGLA-655 就改走 Hermes 原生）；Intl.NumberFormat / DateTimeFormat 同样靠 Hermes 原生：金额格式化沿用
// 既有 BigNumber 链路，日期走原生 DateTimeFormat 或 platform/format 的固定档手拼。
// 无条件覆盖（沿用被它替掉的 polyfill-force 语义，保证 iOS/Android 一致），必须先于 i18n.activate
// （platform/i18n/i18n.ts 模块求值即 activate）跑。
installPluralRules();

// Agents SDK 客户端（Bot 对话，SIGLA-1656）缺的 `MessageEvent` 与 `crypto.randomUUID`：缺了才补，
// 理由见 boot/chatRuntimeShims.ts。`crypto` 对象由上面的 react-native-get-random-values 先建好。
installMessageEvent();
installRandomUUID();

markStartup("bootstrapDone");

// 4) 最低客户端版本闸（ADR-0319 §6）：自家 api / bot / strategy 的请求带上原生版本头、WS 带 `sigla_app`；被 426 拒后
//    进强制升级页（ForcedUpgradeGate）。网络已由 boot/platformRuntime 导入期定好，须在任何业务请求之前装入。
installMobileClientVersion();

// 5) 错误上报（ADR-0317）：网络已由 boot/platformRuntime 导入期定好、任何业务请求之前初始化，自家 api / bot / strategy 的请求才带上 trace 头；
//    构建期没给 `EXPO_PUBLIC_SENTRY_DSN` = 不初始化。
initMobileSentryFromEnv();

holdLaunchCurtain();
