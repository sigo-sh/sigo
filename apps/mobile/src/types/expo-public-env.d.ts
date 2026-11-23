// Expo 构建期注入的 `EXPO_PUBLIC_*` 环境变量（给 ESLint projectService 用）。
//
// `@types/node` 的 `ProcessEnv` 只有索引签名；ESLint 类型服务对「仅靠索引命中」的
// `process.env.FOO` 会落成 `any`，触发 `no-unsafe-argument`（tsc 本身仍是
// `string | undefined`）。显式挂名后与 `NODE_ENV` 一样有具名类型，闸就安静了。
// 键集合 = 本壳源码里字面量读到的全集；新增 `EXPO_PUBLIC_*` 字面量读时同步补这里。
declare namespace NodeJS {
  interface ProcessEnv {
    EXPO_PUBLIC_HL_NETWORK?: string;
    EXPO_PUBLIC_SIGLA_API_BASE_URL?: string;
    EXPO_PUBLIC_SIGLA_BOT_BASE_URL?: string;
    EXPO_PUBLIC_SIGLA_STRATEGY_BASE_URL?: string;
    EXPO_PUBLIC_SIGLA_EXECUTION_BASE_URL?: string;
    EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS?: string;
    EXPO_PUBLIC_FILL_NOTIFICATIONS_ANDROID?: string;
    EXPO_PUBLIC_STARTUP_TRACE?: string;
  }
}
