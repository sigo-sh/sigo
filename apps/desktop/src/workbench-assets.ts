import { WebAssets } from "@sigo/companion/web-assets";

import { workbenchHeaders } from "./workbench-headers.ts";

/** 桌面工作台的静态资源（ADR-0011）：协议 handler 直接从 web 产物目录返回文件，不经本机监听。 */
export class WorkbenchAssets extends WebAssets {
  /** `service`：账号服务，页面 CSP 放行它的中继 WebSocket（SIGO-167）。 */
  constructor(directory: string, service?: URL) {
    super(directory, { headers: workbenchHeaders(service) });
  }
}
