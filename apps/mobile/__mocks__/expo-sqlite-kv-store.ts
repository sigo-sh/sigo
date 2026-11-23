/**
 * `expo-sqlite/kv-store` 的测试替身（SIGLA-667）——由 `vitest.config.ts` 的 alias **无条件**装上，
 * 与 `expo-haptics` / `react-native-keyboard-controller` 两个替身同一治法。
 *
 * 为什么必须替换而不是直接用真身：包内 `build/Storage.js` 是 ESM 产物但写的是**无扩展名**相对
 * import（`from './index'`），node 的 ESM 解析器不补 `.js` ⇒ 裸 import 在 vitest 下直接抛
 * `Cannot find module …/expo-sqlite/build/index`，与被测逻辑无关。存储在 boot 路径上（偏好 /
 * 主题 / 语言 / 收藏），import 链够到它的测试遍布全仓。
 *
 * 替的是**后端那一层**，不是 adapter：各 adapter 的分桶前缀、JSON 编解码、版本校验、降级分支在
 * 测试里跑的仍是真代码。要对读写做断言的测试各自 `vi.mock("expo-sqlite/kv-store", …)` 传自己的
 * 替身（alias 只决定「没人 mock 时 import 到什么」）。
 *
 * 面只铺本仓真用到的那几个方法（YAGNI）；名字写错会先被 tsc 拦住——类型检查用的是真包，alias
 * 只在 vitest 生效。
 *
 * 只导出 named `Storage`（真身的 default 与 `AsyncStorage` 两个别名不铺）：全仓消费点一律走
 * `import { Storage as kvStore }`，default 导出会撞 `import-x/no-default-export` 闸。
 *
 * ⚠️ 内存库是**模块级、不自动清**的：跨用例可见。这一份只兜「没人 mock 时 import 到什么」，要对
 * 读写做断言的用例都自带 `vi.mock`（那才是隔离的）；真要靠这一份跨用例读写，自己在 `beforeEach`
 * 里清干净。
 */
const store = new Map<string, string>();

export const Storage = {
  getItem(key: string): Promise<string | null> {
    return Promise.resolve(store.get(key) ?? null);
  },
  getItemSync(key: string): string | null {
    return store.get(key) ?? null;
  },
  setItem(key: string, value: string): Promise<void> {
    store.set(key, value);
    return Promise.resolve();
  },
  setItemSync(key: string, value: string): void {
    store.set(key, value);
  },
  removeItemSync(key: string): boolean {
    return store.delete(key);
  },
  removeItem(key: string): Promise<void> {
    store.delete(key);
    return Promise.resolve();
  },
  getAllKeys(): Promise<string[]> {
    return Promise.resolve([...store.keys()]);
  },
  multiGet(keys: string[]): Promise<[string, string | null][]> {
    return Promise.resolve(keys.map((key) => [key, store.get(key) ?? null]));
  },
};
