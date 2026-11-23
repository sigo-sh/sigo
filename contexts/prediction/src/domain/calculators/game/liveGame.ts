/**
 * liveGame — sports/esports「正在进行的比赛」谓词（ADR-0078 D5）。
 *
 * `live` 是 Gamma 一等布尔字段（crypto 无此、靠 endDate 推窗口，findings/03；两者判据不同），但 `live=true`
 * 集**不纯**——混僵尸（`endDate` 早于 `startTime` 的 stale MLB）+ 预开赛单（`startTime` 在未来）。官网 Live
 * 页额外套时间窗闸只渲真 in-progress。稳健判据故 = `live && !ended && startTime<=now && endDate>now`
 * （与 crypto `selectLiveMarkets` 剔僵尸同构：都要 `endDate>now` 兜 stale）。
 *
 * 纯函数、React-free（domain 铁律）——`now` 注入（BFF/hook 提供），与其余时间判定共用同一时刻。
 */
import type { FacetDef } from "../browse/facetSurface";

/** Live 谓词档的 slug（= URL path 段 + 计数键 + 侧栏标识）。非 gamma tag，走 predicate facet（ADR-0078 D2）。 */
export const LIVE_FACET_SLUG = "live";

/** ISO 串 → 毫秒；缺失 / 非法 → null（无法证伪，保守保留，交给调用方按缺失兜底）。 */
function toMs(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * `isLiveGame` 的四个分量——**结构化入参而非 `PredictionEvent`**：同一个谓词既要判 event（侧栏 Live 档、
 * BFF 计数），也要判已投影出来的 game 卡（卡 footer 印 live 标记还是开赛时间）。收成结构类型让两者共用
 * **同一份定义**，不必为卡再造第二套 live 判据（ADR-0078 D5 的唯一真相源）。
 */
export interface LiveGameFields {
  readonly live: boolean;
  readonly ended: boolean;
  readonly startTimeIso: string | null;
  readonly endDateIso: string | null;
}

/**
 * 该赛事此刻是否为「正在进行的比赛」。判据 = `live===true && !ended && startTime<=now && endDate>now`。
 *
 * **有正证据才否决**（同 crypto 保守哲学）：缺 `startTime` → 不因「预开赛」剔（无法证伪未开赛）；缺 `endDate`
 * → 不因「已过期」剔（无法证伪已结束）。即缺时间字段时只要 `live && !ended` 就保留。
 */
export function isLiveGame(game: LiveGameFields, now: Date): boolean {
  if (!game.live || game.ended) return false;
  const nowMs = now.getTime();
  const startMs = toMs(game.startTimeIso);
  if (startMs !== null && startMs > nowMs) return false; // 预开赛（startTime 在未来）
  const endMs = toMs(game.endDateIso);
  if (endMs !== null && endMs <= nowMs) return false; // 僵尸（endDate 已过）
  return true;
}

/**
 * `Live` 谓词档的脊柱 `FacetDef`（predicate facet，ADR-0078 D2）——`now` 闭包进 `matches`，让脊柱
 * `projectFacetSurface`（只吃 `(event)=>boolean`）无需改签名即可承载时间相关档。sports/esports 用。
 */
export function liveFacetDef(now: Date): FacetDef {
  return { slug: LIVE_FACET_SLUG, matches: (event) => isLiveGame(event, now) };
}
