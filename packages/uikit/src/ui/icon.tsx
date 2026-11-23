import * as React from "react";

interface IconSymbol {
  id: string;
  viewBox: string;
}

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  icon: unknown;
  className?: string;
}

const Icon = React.forwardRef<SVGSVGElement, IconProps>(function Icon({ icon, ...rest }, ref) {
  // Vite + vite-plugin-svgr：icon 是 React 组件（default import）。
  // ref:true 下 svgr 产出的是 forwardRef **对象**（含 $$typeof），非 function，
  // 故两种都认：function 组件 或 forwardRef/memo 对象。
  const isComponent =
    typeof icon === "function" || (typeof icon === "object" && icon !== null && "$$typeof" in icon);
  if (isComponent) {
    const SvgComp = icon as React.ForwardRefExoticComponent<
      React.SVGProps<SVGSVGElement> & React.RefAttributes<SVGSVGElement>
    >;
    return <SvgComp ref={ref} {...rest} />;
  }
  // 回退：sprite symbol（{id, viewBox}）—— 兼容旧 svg-sprite-loader 形状
  const sym = icon as IconSymbol;
  return (
    <svg ref={ref} viewBox={sym.viewBox} {...rest}>
      <use xlinkHref={`#${sym.id}`} />
    </svg>
  );
});

export { Icon };
