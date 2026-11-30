// Metro 静态收集首页路由；路由只负责标签切换，账号、终端和扫码深链继续由应用外壳处理。
export const homeTabRoutes = require.context("./routes", false, /\.tsx?$/);
