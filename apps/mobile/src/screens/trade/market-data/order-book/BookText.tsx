// 盘口内所有文字的统一出口（SIGLA-592）——档位行、表头、中缝、买卖比条共用。
import type { ReactNode } from "react";
import { Text } from "react-native";

/**
 * 一律单行不折行 + 关掉系统字体缩放（交易界面锁尺寸，与 CEX 一致）。
 *
 * RN 0.81 已无 `Text.defaultProps` 逃生口，盘口内每处文字都必须走这个包装，别再想全局改
 * `Text` 默认值。`lineHeight` 钉死该行文字的高度：字号会随价格长度降，行高不许跟着降——
 * 行高是 SIGLA-591「按可用高度推导档数」的输入量。
 */
export function BookText({
  className,
  lineHeight,
  fontSize,
  testID,
  children,
}: {
  className: string;
  lineHeight?: number;
  fontSize?: number;
  testID?: string;
  children: ReactNode;
}) {
  return (
    <Text
      testID={testID}
      className={className}
      // `fontSize: undefined` 不能进 style —— 它会盖掉 className 里的字号，让文字回落
      // RN 默认 14pt。两个键各自按需 spread，避免出现「只给字号不给行高」的无效组合。
      style={{
        ...(lineHeight === undefined ? {} : { lineHeight }),
        ...(fontSize === undefined ? {} : { fontSize }),
      }}
      numberOfLines={1}
      allowFontScaling={false}
    >
      {children}
    </Text>
  );
}
