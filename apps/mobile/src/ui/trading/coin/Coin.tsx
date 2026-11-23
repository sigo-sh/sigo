// 自建原语 · 资产标识图；未审核、离线或加载失败时保留原生成头像。
import { useState } from "react";
import { Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { Image } from "expo-image";

import {
  useAssetLogo,
  type AssetLogoIdentity,
} from "../../../platform/asset-branding/useAssetLogo";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { fixedColors } from "../../foundation/fixedColors";
import { motionDurations } from "../../foundation/motionTokens";

interface CoinProps {
  /** 币种符号（coin），如 "BTC" / "HYPE"。 */
  sym: string;
  /** 圆直径（px），默认 34（对齐设计稿行内尺寸）。 */
  size?: number;
  /** 稳定协议身份；缺省时禁止按 sym 猜真实 logo。 */
  identity?: AssetLogoIdentity;
}

function RemoteAssetLogo({
  sym,
  url,
  size,
  onError,
}: {
  readonly sym: string;
  readonly url: string;
  readonly size: number;
  readonly onError: () => void;
}) {
  // expo-image 的 `transition` 是原生过渡（iOS SDWebImage / Android Coil 层），不读系统
  // 「减弱动效」开关（SIGLA-694，见 docs/spikes/mobile-rn-libs/reduce-motion-FINDINGS.md §4.2）。
  // 只能在这里读 reanimated 的 `useReducedMotion()` 显式关掉，别指望它自带 reduce-motion 支持。
  const reduceMotion = useReducedMotion();
  return (
    <Image
      source={{ uri: url }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: "absolute",
        width: size,
        height: size,
        borderRadius: size,
      }}
      contentFit="contain"
      // 默认 `'disk'` 不给内存层，而本次迁移的收益恰在内存层（ADR-0123 决策 4）。
      cachePolicy="memory-disk"
      transition={reduceMotion ? 0 : motionDurations.imageFade}
      // FlashList v2 始终回收视图（ADR-0124 决策 6-2）：缺 recyclingKey 时行被复用会让 expo-image
      // 拿旧币的位图当新币的起始帧渲染（串图）。键取 coin symbol —— 行的稳定身份。
      // 🔒 这是**唯一**的重置口：调用点刻意不挂 `key`（官方 usage「Scan your `renderItem` hierarchy
      //    for explicit `key` prop definitions and remove them」），别再加回去——加了就是整件重挂，
      //    recyclingKey 变成永不生效的死 prop，回收的收益也一起丢。
      recyclingKey={sym}
      onError={onError}
    />
  );
}

export function Coin({ sym, size = 34, identity }: CoinProps) {
  const colors = useThemeColors();
  const bg = fixedColors.coinBrand[sym] ?? fixedColors.coinFallback;
  // ≥4 字符取前 2、否则取首字母；字号按 size 比例（长名缩小），对齐设计稿。
  const long = sym.length >= 4;
  const label = long ? sym.slice(0, 2) : sym.slice(0, 1);
  const fontSize = long ? size * 0.3 : size * 0.36;
  const logo = useAssetLogo(identity);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = logo.status === "ready" ? logo.url : null;
  const hasFailed = url !== null && failedUrl === url;
  const showFallback = logo.status === "missing" || logo.status === "error" || hasFailed;

  return (
    <View
      className="relative items-center justify-center overflow-hidden"
      style={{
        width: size,
        height: size,
        borderRadius: size,
        backgroundColor: showFallback ? bg : colors.fill2,
      }}
    >
      {showFallback ? (
        <Text
          className="font-bold text-white"
          style={{ fontSize, letterSpacing: -0.02 * fontSize }}
          numberOfLines={1}
        >
          {label}
        </Text>
      ) : null}
      {url !== null && !hasFailed ? (
        <RemoteAssetLogo sym={sym} url={url} size={size} onError={() => setFailedUrl(url)} />
      ) : null}
    </View>
  );
}
