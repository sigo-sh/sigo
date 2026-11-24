import { registerRootComponent } from "expo";
import { LogBox } from "react-native";
import "./global.css";
import { Herdbeat } from "./src/herdbeat";

// NativeWind v4 的 css-interop 在启动时 remapProps(ImageBackground) 会触发 RN 0.88 的弃用警告；
// App 不使用 ImageBackground，屏蔽这一条以免 LogBox 覆盖底部操作区。
LogBox.ignoreLogs(["ImageBackground is deprecated"]);

registerRootComponent(Herdbeat);
