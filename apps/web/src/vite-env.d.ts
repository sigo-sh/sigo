// 构建期变量（`vite build` 时从环境读取，写进产物）。都可省略：同一份产物仍可用 `?service=` 对接任意服务。
interface ImportMetaEnv {
  /** 官方服务的 origin；设置后登录页显示「服务器 · 官方」并提供「切回官方」。 */
  readonly VITE_HERDBEAT_OFFICIAL_SERVICE?: string;
}
