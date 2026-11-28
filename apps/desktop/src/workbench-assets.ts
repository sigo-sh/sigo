import { WebAssets } from "@sigo/companion/web-assets";

import { WORKBENCH_HEADERS } from "./workbench-headers.ts";

/** 桌面工作台的静态资源（ADR-0011）：协议 handler 直接从 web 产物目录返回文件，不经本机监听。 */
export class WorkbenchAssets extends WebAssets {
  constructor(directory: string) {
    super(directory, { headers: WORKBENCH_HEADERS });
  }
}
