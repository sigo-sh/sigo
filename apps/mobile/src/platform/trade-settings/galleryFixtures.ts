// `src/ui` 的 Gallery 演示要用到 trade-settings 的偏好表与长按计时，但 ui 不直接依赖业务包（SIG-152 / ADR-0331 §5），
// 经此处中转——ui 只认「platform 提供的东西」，换实现不动 ui。
export {
  COLOR_PREFERENCES,
  resolveFillTones,
  UP_TONES,
  useHoldToConfirm,
} from "@sigla/trade-settings";
