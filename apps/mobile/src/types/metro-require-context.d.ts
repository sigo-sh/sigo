// Metro / webpack `require.context`（gallery 注册表 SIGLA-1592 用）。
// tsconfig 显式 `"types": ["node"]`（SIGLA-630）后不再带 webpack-env，
// NodeRequire 上没有 context——补这一条，否则 registry.ts 在 typecheck 红。
// SIGLA-669 推送闸撞上这条存量红；声明与运行时一致，不改业务。
interface RequireContext {
  keys(): string[];
  <T = unknown>(id: string): T;
  resolve(id: string): string;
  id: string;
}

interface NodeRequire {
  context(directory: string, useSubdirectories?: boolean, regExp?: RegExp): RequireContext;
}
