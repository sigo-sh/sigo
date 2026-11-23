import { useId } from "react";

import { layerProps, MARK_BOX, markLayers, type Layer, type Tier } from "@sigla/brand";

/**
 * Sigla 品牌标 Twin Candles（双烛，ADR-0342）的挖空版：形体随 `currentColor`，眼睛与分隔缝是真透明，
 * 放在任何底上都成立。几何来自 `@sigla/brand`，这里不写任何坐标。
 *
 * `tier`：L 用于 ≥48px，M 用于 24–32px（默认），S 用于 16px。
 *
 * 暂住 web 壳：放进 `@sigla/uikit` 要同步把设计系统组件包发到 Design canvas（设计稿镜像闸），
 * canvas 可用时再挪过去并替换 uikit 的 `LogoLoading`。
 */
export interface SiglaMarkProps {
  readonly tier?: Tier;
  readonly className?: string;
  /** 无障碍名；不传 = 装饰性（aria-hidden） */
  readonly title?: string;
}

const MASK_COLORS = { fg: "#fff", bg: "#000" };
const LAYERS: Record<Tier, Layer[]> = {
  L: markLayers({ tier: "L", glint: false }),
  M: markLayers({ tier: "M" }),
  S: markLayers({ tier: "S" }),
};

function renderLayer(layer: Layer, key: number) {
  const props = layerProps(layer, MASK_COLORS);
  switch (layer.tag) {
    case "rect":
      return <rect key={key} {...props} />;
    case "ellipse":
      return <ellipse key={key} {...props} />;
    case "circle":
      return <circle key={key} {...props} />;
    case "path":
      return <path key={key} {...props} />;
  }
}

export function SiglaMark({ tier = "M", className, title }: SiglaMarkProps) {
  const id = useId();
  const { x, y, size } = MARK_BOX;
  return (
    <svg
      viewBox={`${x} ${y} ${size} ${size}`}
      fill="none"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <mask id={id} maskUnits="userSpaceOnUse" x={x} y={y} width={size} height={size}>
        {LAYERS[tier].map(renderLayer)}
      </mask>
      <rect x={x} y={y} width={size} height={size} fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}
