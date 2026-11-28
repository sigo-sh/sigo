// Vite 的 `?url` 资源导入：构建时换成产出文件的地址。本包只给 Vite 构建的应用（Web、桌面）使用。
declare module "*?url" {
  const url: string;
  export default url;
}
