import { markLocalEnvironment, WebAssets } from "@sigo/companion/web-assets";

import { workbenchHeaders } from "./workbench-headers.ts";

export interface WorkbenchAssetsOptions {
  /** 账号服务：页面 CSP 放行它的中继 WebSocket（SIGO-167）。 */
  service?: URL;
  /**
   * 本机环境 id：写进 SPA 壳的本机环境标记，与 Companion 托管的本机页面同一种（ADR-0014），
   * Web 据此判定「有本机环境连接」，不从 Host 接口读。
   */
  environmentId?: string;
}

/** 桌面工作台的静态资源（ADR-0011）：协议 handler 直接从 web 产物目录返回文件，不经本机监听。 */
export class WorkbenchAssets extends WebAssets {
  constructor(directory: string, options: WorkbenchAssetsOptions = {}) {
    const { service, environmentId } = options;
    super(directory, {
      headers: workbenchHeaders(service),
      ...(environmentId !== undefined && {
        transformShell: (html: string) => markLocalEnvironment(html, environmentId),
      }),
    });
  }
}
