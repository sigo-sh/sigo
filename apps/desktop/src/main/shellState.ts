/** 与 electron `Rectangle` 同形；纯逻辑层不 import electron，单测跑在 node。 */
export type Bounds = { x: number; y: number; width: number; height: number };

/** 跨启动持久化的壳状态（userData 下一个 JSON 文件）。 */
export type ShellState = {
  window?: { bounds: Bounds; isMaximized: boolean };
  /** 上次停留的路由（path + search + hash），启动时恢复（ADR-0210 §3）。 */
  lastRoute?: string;
};

export const MIN_WINDOW_SIZE = { width: 1024, height: 640 } as const;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseBounds(value: unknown): Bounds | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { x, y, width, height } = value as Record<string, unknown>;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height)
  ) {
    return undefined;
  }
  return { x, y, width, height };
}

/** 磁盘上的内容不可信（手改、版本漂移、写一半崩溃）：逐字段校验，坏字段丢弃而不是整份报错。 */
export function parseShellState(raw: unknown): ShellState {
  if (typeof raw !== "object" || raw === null) return {};
  const record = raw as Record<string, unknown>;
  const state: ShellState = {};

  const windowRecord = record["window"];
  if (typeof windowRecord === "object" && windowRecord !== null) {
    const bounds = parseBounds((windowRecord as Record<string, unknown>)["bounds"]);
    if (bounds) {
      state.window = {
        bounds,
        isMaximized: (windowRecord as Record<string, unknown>)["isMaximized"] === true,
      };
    }
  }

  const lastRoute = record["lastRoute"];
  // 只认站内绝对路径；`//host` 是协议相对 URL，拼到 origin 后会变成别的 host。
  if (typeof lastRoute === "string" && lastRoute.startsWith("/") && !lastRoute.startsWith("//")) {
    state.lastRoute = lastRoute;
  }
  return state;
}

/** 窗口至少露出这么多才算「还在屏幕上」，否则拖不回来。 */
const MIN_VISIBLE = 100;

/**
 * 上次的窗口位置是否仍可用：显示器拔掉 / 分辨率变了时，旧坐标可能整个落在屏外。
 * 与任一显示器工作区交叠够大则沿用（尺寸压到最小值以上），否则返回 `undefined` 让窗口按默认居中。
 */
export function restoreBounds(saved: Bounds, workAreas: readonly Bounds[]): Bounds | undefined {
  const width = Math.max(saved.width, MIN_WINDOW_SIZE.width);
  const height = Math.max(saved.height, MIN_WINDOW_SIZE.height);
  const visible = workAreas.some((area) => {
    const overlapX = Math.min(saved.x + width, area.x + area.width) - Math.max(saved.x, area.x);
    const overlapY = Math.min(saved.y + height, area.y + area.height) - Math.max(saved.y, area.y);
    return overlapX >= MIN_VISIBLE && overlapY >= MIN_VISIBLE;
  });
  return visible ? { x: saved.x, y: saved.y, width, height } : undefined;
}
