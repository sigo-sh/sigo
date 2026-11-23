/**
 * twapTime —— TWAP 列表的时长格式化（纯函数，UI 展示用，非金融算术）。
 * - `formatElapsedHms`：秒数 → HH:MM:SS（Active 行每秒 tick 的已跑时长、History 的 Total Runtime）。
 * - Active 的 Total（`totalMinutes × 60`）与 History 的 Total Runtime 共用它（SIGLA-1132）。
 *
 * 落 apps/web 壳（ADR-0049 issue 05）：随 TWAP 表 JSX 回壳的展示 helper（Math.floor 用于时分秒
 * 切分，属时间格式化非金融算术，壳层不受 features 金融 lint 约束）。
 */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 已跑秒数 → HH:MM:SS（负数按 0；小时位不截顶，可 >24）。 */
export function formatElapsedHms(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
}
