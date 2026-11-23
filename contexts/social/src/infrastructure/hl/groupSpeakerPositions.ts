// 群发言者的持仓读路径（ADR-0278 §12，SIGLA-2295）：客户端按地址直连 HL 读 `clearinghouseState`（与「仓位权威 =
// HL 客户端直连」一致），每个地址 60 秒缓存、并发上限 4、同地址在途请求去重。读失败不抛给 UI（徽章藏起来即可），
// 也不缓存失败（下次滚动到该发言者再试）。
// 只做 wire 解码 + 取数节流；「显示谁的哪条仓位」是 domain 的 `groupPositionBadgeOf`，这里不判业务。
import type { GroupSpeakerPosition } from "../../domain/calculators/groupPositionBadge";

/** 读 `/info` 的 `clearinghouseState`（`InfoClient` 结构上满足；测试可给假实现）。 */
export interface GroupSpeakerInfoPort {
  clearinghouseState(params: { readonly user: string }): Promise<unknown>;
}

/** 每地址缓存 60 秒（PPRD §D / ADR-0278 §12）。 */
export const GROUP_SPEAKER_POSITION_TTL_MS = 60_000;
/** 同时在途的 HL 读上限：一屏几十个发言者也不会同时打出几十条请求。 */
export const GROUP_SPEAKER_POSITION_CONCURRENCY = 4;

export interface GroupSpeakerPositionReader {
  read(address: string): Promise<readonly GroupSpeakerPosition[]>;
}

interface SdkPosition {
  readonly coin?: unknown;
  readonly szi?: unknown;
  readonly entryPx?: unknown;
  readonly positionValue?: unknown;
  readonly leverage?: { readonly value?: unknown } | null;
}

/** 十进制串 / 数字都收；其它（undefined / null / 对象）当缺省。 */
function decimalOf(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/**
 * `clearinghouseState` 的响应 → 最小持仓投影。SDK 直接回状态对象；也容忍 `{ clearinghouseState }` 包一层
 * （WS 帧形状）。坏项（没有 coin / szi）直接丢，不让一条脏数据毁掉整屏徽章。
 */
export function groupSpeakerPositionsOf(raw: unknown): readonly GroupSpeakerPosition[] {
  const state =
    (raw as { readonly clearinghouseState?: unknown } | null)?.clearinghouseState ?? raw ?? {};
  const assetPositions = (state as { readonly assetPositions?: unknown }).assetPositions;
  if (!Array.isArray(assetPositions)) return [];
  const positions: GroupSpeakerPosition[] = [];
  for (const entry of assetPositions) {
    const position = (entry as { readonly position?: SdkPosition } | null)?.position;
    if (position === undefined || position === null) continue;
    const coin = typeof position.coin === "string" ? position.coin : null;
    const size = decimalOf(position.szi);
    if (coin === null || coin === "" || size === null) continue;
    const positionValue = decimalOf(position.positionValue) ?? decimalOf(position.entryPx) ?? "0";
    const leverageValue = position.leverage?.value;
    const leverage =
      typeof leverageValue === "number" && Number.isFinite(leverageValue) && leverageValue > 0
        ? leverageValue
        : null;
    positions.push({ coin, size, positionValue, leverage });
  }
  return positions;
}

export interface GroupSpeakerPositionReaderOptions {
  readonly now?: () => number;
  readonly ttlMs?: number;
  readonly concurrency?: number;
}

/**
 * 建一个带缓存 + 并发闸的读器（每个壳的装配根各建一份；换网络自然换一份）。地址按小写去重（同一钱包两种大小写）。
 */
export function createGroupSpeakerPositionReader(
  info: GroupSpeakerInfoPort,
  options: GroupSpeakerPositionReaderOptions = {},
): GroupSpeakerPositionReader {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? GROUP_SPEAKER_POSITION_TTL_MS;
  const concurrency = Math.max(1, options.concurrency ?? GROUP_SPEAKER_POSITION_CONCURRENCY);
  const cache = new Map<
    string,
    { readonly at: number; readonly value: readonly GroupSpeakerPosition[] }
  >();
  const inflight = new Map<string, Promise<readonly GroupSpeakerPosition[]>>();
  const queue: (() => void)[] = [];
  let active = 0;

  const acquire = (): Promise<void> =>
    new Promise((resolve) => {
      if (active < concurrency) {
        active += 1;
        resolve();
        return;
      }
      queue.push(() => {
        active += 1;
        resolve();
      });
    });
  const release = () => {
    active = Math.max(0, active - 1);
    queue.shift()?.();
  };

  const fetchPositions = async (address: string): Promise<readonly GroupSpeakerPosition[]> => {
    await acquire();
    try {
      const raw = await info.clearinghouseState({ user: address });
      const positions = groupSpeakerPositionsOf(raw);
      cache.set(address, { at: now(), value: positions });
      return positions;
    } catch {
      return [];
    } finally {
      release();
    }
  };

  return {
    read(address) {
      const key = address.toLowerCase();
      const cached = cache.get(key);
      if (cached !== undefined && now() - cached.at < ttlMs) return Promise.resolve(cached.value);
      const pending = inflight.get(key);
      if (pending !== undefined) return pending;
      const request = fetchPositions(key).finally(() => inflight.delete(key));
      inflight.set(key, request);
      return request;
    },
  };
}
