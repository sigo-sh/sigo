import { getItemAsync, setItemAsync } from "expo-secure-store";
import { useSyncExternalStore } from "react";

// 设置页里存在这台手机上的偏好（SecureStore，与其他本机 key 同库，见存储数据字典）。
// 值只有 "1" / "0"；没写过或读不到时取默认值。

export interface Preferences {
  /** 输入组「接管前确认」：开着时，只读终端里的第一次输入先确认再接管。默认关（输入即接管）。 */
  confirmTakeover: boolean;
  /**
   * 通知组「完成 · 只在离开电脑时提醒」：随推送登记交给每台电脑，由电脑按自己的离开状态过滤。
   * 本机只留一份，下次登记时带上。默认开。
   */
  doneOnlyWhenAway: boolean;
}

export const PREFERENCE_KEYS = {
  confirmTakeover: "sigo.confirm-takeover",
  doneOnlyWhenAway: "sigo.push-done-only-when-away",
} as const satisfies Record<keyof Preferences, string>;

const DEFAULTS: Preferences = { confirmTakeover: false, doneOnlyWhenAway: true };

/** 存储里的值收窄成开关；其他内容（损坏、旧格式）按默认值处理。 */
export function readFlag(stored: string | null, fallback: boolean): boolean {
  if (stored === "1") return true;
  if (stored === "0") return false;
  return fallback;
}

let current: Preferences = DEFAULTS;
let loading: Promise<Preferences> | undefined;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

async function readStored(): Promise<Preferences> {
  const [confirmTakeover, doneOnlyWhenAway] = await Promise.all(
    [PREFERENCE_KEYS.confirmTakeover, PREFERENCE_KEYS.doneOnlyWhenAway].map((key) =>
      getItemAsync(key).catch(() => null),
    ),
  );
  return {
    confirmTakeover: readFlag(confirmTakeover ?? null, DEFAULTS.confirmTakeover),
    doneOnlyWhenAway: readFlag(doneOnlyWhenAway ?? null, DEFAULTS.doneOnlyWhenAway),
  };
}

/** 读一次存储（之后用内存里的值）；要按偏好做决定的路径先等它，不用读完前的默认值。 */
export async function loadPreferences(): Promise<Preferences> {
  loading ??= readStored().then((stored) => {
    current = stored;
    notify();
    return current;
  });
  await loading;
  // 读完之后可能又改过：返回内存里的当前值，不是首次读到的那份。
  return current;
}

/** 改一项偏好：先改内存（界面立即反映），再写存储；写失败时内存回到原值并继续抛出。 */
export async function setPreference(key: keyof Preferences, value: boolean): Promise<void> {
  await loadPreferences();
  const previous = current[key];
  current = { ...current, [key]: value };
  notify();
  try {
    await setItemAsync(PREFERENCE_KEYS[key], value ? "1" : "0");
  } catch (error) {
    // 只回滚这一项、且仅当期间没有再被改过，免得盖掉后来的改动。
    if (current[key] === value) {
      current = { ...current, [key]: previous };
      notify();
    }
    throw error;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void loadPreferences();
  return () => {
    listeners.delete(listener);
  };
}

/** 当前偏好；存储读完前是默认值。 */
export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribe, () => current);
}
