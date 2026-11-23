/**
 * 扩展用到的 `chrome.*` 子集（MV3）。路由只依赖这个接口：真跑时传 `globalThis.chrome`，单测传伪造对象。
 * 不引 `@types/chrome`：用到的面很小，自己声明更清楚。
 */
export type ChromeTab = {
  readonly id?: number;
  readonly url?: string;
  readonly title?: string;
  readonly status?: "loading" | "complete" | "unloaded";
  readonly groupId?: number;
  readonly windowId?: number;
  readonly active?: boolean;
};

export type ChromeTabGroup = {
  readonly id: number;
  readonly title?: string;
  readonly windowId: number;
};

export interface NativePort {
  postMessage(message: unknown): void;
  disconnect(): void;
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(listener: () => void): void };
}

/** `chrome.debugger`：派生可信输入事件（`Input.dispatch*`）与截图（`Page.captureScreenshot`）的唯一途径。 */
export interface ChromeDebugger {
  attach(target: { tabId: number }, version: string): Promise<void>;
  detach(target: { tabId: number }): Promise<void>;
  /** 解出 CDP 的 result 本体（不同命令形状不同，调用方按命令自己收）。 */
  sendCommand(target: { tabId: number }, method: string, params?: object): Promise<unknown>;
  readonly onDetach: {
    addListener(listener: (source: { tabId?: number }) => void): void;
  };
}

export interface ChromeLike {
  readonly tabs: {
    get(tabId: number): Promise<ChromeTab>;
    query(query: { active?: boolean; currentWindow?: boolean }): Promise<ChromeTab[]>;
    create(properties: { url: string; active: boolean }): Promise<ChromeTab>;
    update(tabId: number, properties: { url: string }): Promise<ChromeTab>;
    remove(tabIds: number[]): Promise<void>;
    group(options: { tabIds: number[]; groupId?: number }): Promise<number>;
  };
  readonly tabGroups: {
    query(query: { title?: string; windowId?: number }): Promise<ChromeTabGroup[]>;
    update(
      groupId: number,
      properties: { title?: string; color?: string; collapsed?: boolean },
    ): Promise<unknown>;
  };
  readonly scripting: {
    executeScript<Args extends unknown[], Result>(injection: {
      target: { tabId: number };
      func: (...args: Args) => Result;
      args: Args;
    }): Promise<{ result?: Result }[]>;
  };
  readonly debugger: ChromeDebugger;
  readonly runtime: { connectNative(application: string): NativePort };
  readonly alarms: {
    create(name: string, info: { periodInMinutes: number }): Promise<void> | void;
    readonly onAlarm: { addListener(listener: (alarm: { name: string }) => void): void };
  };
}
