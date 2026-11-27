export function readViewportPreference(key: string | undefined, fallback: number) {
  if (!key) return fallback;
  try {
    const stored = localStorage.getItem(key);
    const value = stored === null ? fallback : Number(stored);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

export function saveViewportPreference(key: string | undefined, value: number) {
  if (!key) return;
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // 存储不可用时，仍可在当前视图调整显示。
  }
}

export function removeViewportPreference(key: string | undefined) {
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // 存储不可用时，仍可在当前视图调整显示。
  }
}
