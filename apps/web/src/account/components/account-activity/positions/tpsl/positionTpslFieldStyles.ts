// 井本身的高度 / 圆角 / 底色 / 字重归 FlatNumberField 的 layout="inline" + size="md"
// （ADR-0061 §1：有对应件就用组件，别在壳里拿 className 复刻）。这里只剩后缀 chip 的排版。

// 币种后缀（Fixed Size 的 coin）：无底透明、muted 文字（稿 12/400）。
export const POSITION_TPSL_FIELD_CHIP_CLASS =
  "text-muted-foreground flex items-center pl-1 text-label font-normal";

// «$»/«%» 单位下拉触发：稿无底裸文字（高 24 / 12/400）+ chevron，gap 3。
export const POSITION_TPSL_FIELD_UNIT_CHIP_CLASS =
  "text-foreground flex h-6 items-center gap-0.75 text-label font-normal";
