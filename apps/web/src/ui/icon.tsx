import * as React from "react";

interface IconSymbol {
  id: string;
  viewBox: string;
}

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  /** SVG 组件（Vite + vite-plugin-svgr 的 default import）或旧 sprite symbol `{ id, viewBox }`。 */
  icon: unknown;
  className?: string;
}

/**
 * 双形状图标出口：新代码给 SVG 组件，旧骨架给 sprite symbol。
 * Herdbeat 目前没有 svgr 插件，消费方可直接传 lucide 组件或 `{ id, viewBox }`。
 */
const Icon = React.forwardRef<SVGSVGElement, IconProps>(function Icon({ icon, ...rest }, ref) {
  const isComponent =
    typeof icon === "function" || (typeof icon === "object" && icon !== null && "$$typeof" in icon);
  if (isComponent) {
    const SvgComp = icon as React.ForwardRefExoticComponent<
      React.SVGProps<SVGSVGElement> & React.RefAttributes<SVGSVGElement>
    >;
    return <SvgComp ref={ref} {...rest} />;
  }
  const sym = icon as IconSymbol;
  return (
    <svg ref={ref} viewBox={sym.viewBox} {...rest}>
      <use xlinkHref={`#${sym.id}`} />
    </svg>
  );
});

export { Icon };
