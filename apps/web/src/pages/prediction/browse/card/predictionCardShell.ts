/**
 * 四种卡（binary / multi / updown / game）共用的外壳类：定高 186 + 面色 + hover 抬升。
 *
 * hover 走 `fill-3` / `shadow-card-hover` 令牌（uikit `theme.css`）——亮色下**不是**灰底：
 * 白卡上压灰读起来像 disabled，稿改成 primary 4% 微染色 + 轻投影；暗色仍走 surface 抬升、无投影。
 * 四张卡此前逐字重复这串类，加 hover 时抽到一处，免下次再漂。
 */
export const PREDICTION_CARD_SHELL =
  "bg-card hover:bg-fill-3 hover:shadow-card-hover flex h-[186px] flex-col gap-3 rounded-container p-[15px] transition-[background-color,box-shadow] duration-[120ms]";
