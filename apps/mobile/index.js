import "react-native-gesture-handler";
import { registerRootComponent } from "expo";

import "./global.css";
import { Herdbeat } from "./src/herdbeat.tsx";

// NativeWind v4 的 css-interop 在启动时 remapProps(ImageBackground) 会触发 RN 0.88 的弃用警告。
// App 不使用 ImageBackground；这是上游开发期噪音，不在此屏蔽，等 NativeWind 修复。
registerRootComponent(Herdbeat);
