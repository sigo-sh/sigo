/**
 * jojo 稿（Trade.dc.html:502-545）下单区字段报错行：与输入框间距 6、12 / 16、左右各 2px。
 * 文案仍由 NumberField 的 `error` 渲染（role="alert" + aria-describedby 不丢），这里只在 Field 根上
 * 叠后代选择器改排版，uikit 底座不动。
 */
export const ORDER_FIELD_ERROR_CLASS =
  "gap-1.5 [&_[data-slot=field-error]]:px-0.5 [&_[data-slot=field-error]]:leading-4";
