// 渲染 Worker 入口（ADR-0018）：消息交给渲染模块（worker-core.ts），事件经 postMessage 回主线程。
// 主线程提交（SIGO-286）不起这个 Worker，同一套模块在页面里跑（见 client.ts）。
import { receive } from "./worker-core.ts";
import { scope } from "./worker-panes.ts";

scope.addEventListener("message", (event) => receive(event.data));
