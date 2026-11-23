/// <reference types="vite/client" />

// SVG 经 vite-plugin-svgr（exportType:default）→ default import 即 React 组件
declare module "*.svg" {
  import type * as React from "react";
  const ReactComponent: React.FC<React.SVGProps<SVGSVGElement> & { title?: string }>;
  export default ReactComponent;
}

interface ImportMetaEnv {
  /** 构建目标（vite.config 构建期 define，ADR-0210 §2）。只许 `boot/` 读，组合根以下经 ShellAdapter 取壳差异。 */
  readonly VITE_SIGLA_SHELL: "web" | "desktop";
  /** 对外链接的站点 origin（vite.config 恒注入，ADR-0210 §5）。经 `platform/shell/env` 的 `publicWebOrigin` 取用。 */
  readonly VITE_SIGLA_PUBLIC_WEB_ORIGIN: string;
}
