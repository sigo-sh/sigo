/**
 * 共享 vitest 全局 setup —— 给 jsdom 补齐部分缺失的 DOM / Web Storage API。
 *
 * 这些 stub 原散落在 apps/web 自己的 vitest.setup.ts，现集中到 @sigla/vitest-config
 * 作单一事实源，供 feature 包 / 横向包统一消费（见 .scratch/unit-test-infra）。
 * 所有 stub 用 `typeof X === "undefined"` 守卫，幂等、不覆盖真实现。
 */

// uikit `useIsMobile` 走 matchMedia，jsdom 未实现 → 无补丁抛 "matchMedia is not a function"。
// 返回固定 false（桌面端）；addEventListener/removeEventListener 存根成 no-op。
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

// localStorage 存根 —— 无条件安装，不做 `typeof globalThis.localStorage` 探测。
//
// 为什么 jsdom 自带的那份到不了测试里：vitest 的 `getWindowKeys` 规则是「globalThis 上
// 已存在的 key，除非在它自己的 KEYS 白名单里，否则不从 jsdom window 拷过来」，而
// localStorage 不在白名单。Node 22+ 起它是内建全局 → 判定为「已存在」→ jsdom 那份真
// Storage 被整个丢弃，留给测试的是 Node 自己的实现：没有 `--localstorage-file` 时它是个
// 空对象，连 setItem/clear 都没有（读 getter 还会打一条 ExperimentalWarning）。
// 于是旧的 `typeof === "undefined"` 守卫在 Node 22+ 上判「已有实现」而跳过存根 →
// zustand persist store（如 sigla-theme / sigla-trade-settings）setState 触发 setItem
// 时炸 "storage.setItem is not a function"。改成无条件装内存版 Storage。
// 同样的修法见 apps/web/vitest.setup.ts。
{
  const store = new Map<string, string>();
  const memoryStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key) => (store.has(key) ? store.get(key)! : null),
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => void store.delete(key),
    setItem: (key, value) => void store.set(key, String(value)),
  };
  const descriptor: PropertyDescriptor = {
    writable: true,
    configurable: true,
    value: memoryStorage,
  };
  Object.defineProperty(globalThis, "localStorage", descriptor);
  // jsdom 环境下 vitest 把 window 指向 globalThis 本身，这里再定义一次只为非 jsdom
  // 环境（若有）保持两处同源；同 descriptor → 同一个 storage 实例。
  if (typeof window !== "undefined" && window !== (globalThis as unknown as Window)) {
    Object.defineProperty(window, "localStorage", descriptor);
  }
}
