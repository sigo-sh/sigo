// `@sigla/model-access/copy` 门：key 失效的用户文案（lingui macro 编译期展开，两壳的 babel 才认）。单独成门，免得纯函数的 `/shell` 与 `/server`
// 把 lingui macro 拖进 Worker 图（Worker 不跑 macro 展开）。
export {
  botRowKeyReason,
  chatKeyNoticeCopy,
  keyFailureNoticeCopy,
  statusSinceText,
} from "./headless/keyFailureCopy";
export type { ChatKeyBlockInput, KeyNoticeCopy } from "./headless/keyFailureCopy";
