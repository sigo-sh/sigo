// `expo-application` 测试替身：真身顶层拖进 `expo`（winter runtime 的 HMR 模块在 node 下解析即炸）。
// 只给 observability / 版本相关逻辑用到的两项；测试要别的值自己 `vi.mock("expo-application")`。
export const nativeApplicationVersion: string | null = "0.0.0";
export const nativeBuildVersion: string | null = "0";
