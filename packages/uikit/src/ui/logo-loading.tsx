import { cn } from "@sigla/uikit/lib/utils";

interface LogoLoadingProps {
  className?: string | undefined;
}

// Sigla 品牌 loading：Depth Bars mark 海港青三色阶（较 logo 整体抬一档，保证最暗 bar 在
// 深色背景下也够对比度——loading 没有 logo 的白字标/深底 tile 衬底），三条 capsule
// 依次「变亮 + 从左满开」，水波自上而下循环。keyframe sigla-wave 定义在 ../styles/base.css。
const BARS = [
  { x: 9, y: 6.5, w: 16, fill: "#1fd6d6" },
  { x: 6, y: 13.2, w: 19, fill: "#16aeb0" },
  { x: 10, y: 19.9, w: 13, fill: "#0f8a8c" },
];

export function LogoLoading({ className }: LogoLoadingProps) {
  return (
    <div className={cn("flex size-24 items-center justify-center", className)}>
      <svg className="size-1/2" viewBox="0 0 32 32" fill="none" role="status" aria-label="Loading">
        <g transform="translate(2,0) skewX(-14)">
          {BARS.map((b, i) => (
            <rect
              key={b.y}
              x={b.x}
              y={b.y}
              width={b.w}
              height="4.6"
              rx="2.3"
              fill={b.fill}
              style={{
                transformBox: "fill-box",
                transformOrigin: "left center",
                animation: "sigla-wave 1.15s ease-in-out infinite",
                animationDelay: `${i * 0.13}s`,
              }}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
