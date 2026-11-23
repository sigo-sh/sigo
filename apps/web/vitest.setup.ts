import { format } from "node:util";

import { afterEach, beforeEach } from "vitest";

/**
 * vitest 全局 setup —— 给 jsdom 补齐部分 DOM API。
 *
 * - `window.matchMedia`：uikit `useIsMobile` 走 matchMedia，jsdom 未实现，无补丁会抛
 *   "matchMedia is not a function"。返回固定 false（桌面端）即可，组件渲染需要的
 *   addEventListener/removeEventListener 也存根成 no-op。
 */
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

// Radix Slider / 部分 uikit 组件依赖 ResizeObserver，jsdom 未实现 → 渲染抛
// "ResizeObserver is not defined"。存根成 no-op 观察者即可。
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Web Storage 存根 —— 无条件安装，不做 `typeof globalThis.localStorage` 探测。
//
// 为什么 jsdom 自带的那份到不了测试里：vitest 的 `getWindowKeys` 规则是「globalThis 上
// 已存在的 key，除非在它自己的 KEYS 白名单里，否则不从 jsdom window 拷过来」，而
// localStorage / sessionStorage 都不在白名单。Node 22+ 起这两个是内建全局 → 判定为
// 「已存在」→ jsdom 27 那份真 Storage 被整个丢弃。留给测试的是 Node 自己的实现：
//   - localStorage：没有 `--localstorage-file` 就恒为 undefined（读 getter 还会打一条
//     ExperimentalWarning）→ zustand persist store（sigla-theme 等）setState 触发
//     setItem 时炸 "reading 'setItem'"。
//   - sessionStorage：可用，但那是**进程级**实现，同一 worker 内跨测试文件共享，没有隔离。
// 两者都换成本文件自己的内存实现，再靠下面的 beforeEach 保证用例间干净。
const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => (store.has(key) ? store.get(key)! : null),
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => void store.delete(key),
    setItem: (key, value) => void store.set(key, String(value)),
  };
};

const installStorage = (name: "localStorage" | "sessionStorage") => {
  const storage = createMemoryStorage();
  const descriptor: PropertyDescriptor = { writable: true, configurable: true, value: storage };
  Object.defineProperty(globalThis, name, descriptor);
  // jsdom 环境下 vitest 把 window 指向 globalThis 本身，这里再定义一次只为非 jsdom
  // 环境（若有）保持两处同源；同 descriptor → 同一个 storage 实例。
  if (typeof window !== "undefined" && window !== (globalThis as unknown as Window)) {
    Object.defineProperty(window, name, descriptor);
  }
  return storage;
};

const localStorageStub = installStorage("localStorage");
const sessionStorageStub = installStorage("sessionStorage");

// 存储是进程级单例，不清就会跨用例串味（persist store 尤其明显：theme / locale /
// eventFavorites / withdrawalTracker 都会把上一个用例的状态带进下一个）。
beforeEach(() => {
  localStorageStub.clear();
  sessionStorageStub.clear();
});

// ---- console.error 闸 ----------------------------------------------------
//
// 用例期间任何 console.error 都判定为失败。挡的主要是 React 的 dev 警告——
// "not wrapped in act(...)"、缺 key、重复 key、无效 prop 等：它们只写 stderr、不影响
// 用例结果，会长期潜伏（更糟的是 vitest 默认 reporter 在非 TTY 下压根不打 stderr 块，
// CI 日志里连看都看不见）。
//
// 断言放在 afterEach：setup 的 after 钩子按 LIFO 最后跑，用例体结束后才结算的异步更新
// （promise / timer 里的 setState）也能收进来。
//
// 需要故意触发 console.error 的用例（断言错误上报、错误边界等）在用例内自己接管即可：
//   vi.spyOn(console, "error").mockImplementation(() => {});
// 那会替换掉下面的包装，本闸自动让路。
const capturedConsoleErrors: string[] = [];
let originalConsoleError: typeof console.error = console.error;

beforeEach(() => {
  capturedConsoleErrors.length = 0;
  originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    // 走 util.format 把 React 的 "%s" 占位符替换掉，报错里才看得到具体组件名。
    capturedConsoleErrors.push(format(...args));
    originalConsoleError(...args);
  };
});

afterEach(() => {
  console.error = originalConsoleError;
  if (capturedConsoleErrors.length === 0) return;
  const count = capturedConsoleErrors.length;
  const messages = capturedConsoleErrors.map((m) => m.split("\n")[0]).join("\n  - ");
  capturedConsoleErrors.length = 0;
  throw new Error(
    `用例期间出现 ${count} 条 console.error（多为 React dev 警告，须修而非忽略）：\n  - ${messages}`,
  );
});
