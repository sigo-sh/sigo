// Expo 入口。bootstrap 必须最先 import（polyfill + HL 网络切换的副作用先于任何 HL SDK / React 树求值）。
// 之后交给 expo-router 的入口——它内部 registerRootComponent 并渲染 app/ 文件路由树。
import "./src/bootstrap";
// 私信已读同步的后台 task 必须在入口最早期注册：系统在后台唤醒时只加载 bundle（SIGLA-2143）。
import "./src/platform/notifications/dmBackgroundTask";
import "expo-router/entry";
