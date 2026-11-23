/**
 * main → preload 传只读启动参数的通道：`webPreferences.additionalArguments` 进渲染进程的 `process.argv`。
 * 比同步 IPC 便宜，也不必为常量开一个 IPC channel。
 */
export const APP_VERSION_ARG = "--sigla-app-version=";
