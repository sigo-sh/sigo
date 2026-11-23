// `@sigla/notifications` 的 `.` 门：两壳要的 headless（目前没有）。门恒在，只导出两壳可能用到的类型（ADR-0323 §5 包根形态）；
// 推送意图形状走 `/contract`，用例与仓储走 `/server`。

export type { PushKind, PushLane } from "./domain/pushKinds";
