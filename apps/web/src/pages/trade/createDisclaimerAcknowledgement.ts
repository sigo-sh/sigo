import { useSyncExternalStore } from "react";

const ACKNOWLEDGED = "true";

export interface DisclaimerAcknowledgement {
  readonly useAcknowledgement: () => readonly [boolean, () => void];
  /** 仅供测试：清掉模块级会话记忆。 */
  readonly resetSessionForTest: () => void;
}

/**
 * Deployer Disclaimer 的确认状态工厂（HIP-3 / HIP-4 共用）——per-viewer 便利状态，存浏览器本地。
 *
 * 记忆粒度 = **全局一次**（不按 venue / dex / 市场），对齐官方 discard key 的实测行为；
 * 两个 disclaimer 各用自己的 storage key，互不影响。
 *
 * Storage 读失败按「未确认」处理；写失败仍记在本会话内存里，弹窗照常可确认、本次会话不再弹。
 */
export function createDisclaimerAcknowledgement(storageKey: string): DisclaimerAcknowledgement {
  const listeners = new Set<() => void>();
  let sessionAcknowledged = false;

  function readAcknowledged(): boolean {
    if (sessionAcknowledged || typeof window === "undefined") return sessionAcknowledged;

    try {
      return window.localStorage.getItem(storageKey) === ACKNOWLEDGED;
    } catch {
      return false;
    }
  }

  function acknowledge(): void {
    sessionAcknowledged = true;

    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(storageKey, ACKNOWLEDGED);
      } catch {
        // Storage 被禁用时只在本会话内记住。
      }
    }

    for (const listener of listeners) listener();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);

    function handleStorage(event: StorageEvent): void {
      if (event.key === storageKey) listener();
    }

    window.addEventListener("storage", handleStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", handleStorage);
    };
  }

  return {
    useAcknowledgement: () => {
      const acknowledged = useSyncExternalStore(subscribe, readAcknowledged, () => false);
      return [acknowledged, acknowledge] as const;
    },
    resetSessionForTest: () => {
      sessionAcknowledged = false;
    },
  };
}
