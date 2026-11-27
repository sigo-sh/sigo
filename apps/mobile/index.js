// 必须最先执行：Hermes 默认没有 crypto.subtle，中继握手（@sigo/relay-tunnel 的 HPKE、ECDSA）
// 第一次调用时才读 globalThis.crypto，install() 把原生 quick-crypto 装成 WebCrypto。
import { install } from "react-native-quick-crypto";

install();

import "react-native-gesture-handler";
import { registerRootComponent } from "expo";

import "./global.css";
import { listenNotificationActions } from "./src/notification-actions.ts";
import { Sigo } from "./src/sigo.tsx";

// 锁屏通知动作可能在后台拉起 App：监听要在界面挂载前装上。
listenNotificationActions();

// NativeWind v4 的 css-interop 在启动时 remapProps(ImageBackground) 会触发 RN 0.88 的弃用警告。
// App 不使用 ImageBackground；这是上游开发期噪音，不在此屏蔽，等 NativeWind 修复。
// 开发构建才挂组件 Gallery（sigo://dev/gallery 或开发菜单）。生产打包时 Metro 把 __DEV__ 折叠成 false，
// 这条 require 连同 src/dev 不进 bundle；`bundle:check` 在 release bundle 里核对 Gallery 标识不存在。
const Root = __DEV__ ? require("./src/dev/dev-root.tsx").DevRoot : Sigo;

registerRootComponent(Root);
