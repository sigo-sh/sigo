// Routine 提议（`propose_routine` / `propose_routine_update`）的线上形状：批准后的执行结果，作为回执回到模型、渲染确认卡。零运行时依赖。

/** 提议新建一条 Routine 的 tool 名。 */
export const PROPOSE_ROUTINE_TOOL = "propose_routine";
/** 提议改一条 Routine 的 tool 名（SIGLA-2018）。 */
export const PROPOSE_ROUTINE_UPDATE_TOOL = "propose_routine_update";

/**
 * `propose_routine` 批准后的执行结果：建成（开着）/ 被拒（原因码同表单，模型与回执卡同读这一份）。
 * `error` 取 `RoutineWriteError` 的子集里会在建时出现的那几个。
 */
export type RoutineProposalResult =
  | {
      readonly ok: true;
      readonly routineId: string;
      readonly name: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error:
        | "active_routine_limit"
        | "interval_too_short"
        | "unknown_coin"
        | "market_data_unavailable"
        | "desktop_node_not_found"
        /** 「Edit first」里改出的 connector 条件，批准时引用的连接不可用（断开 / 授予为关 / 发布闸关，SIG-21）。 */
        | "connection_unavailable";
      readonly message: string;
    };

/**
 * `propose_routine_update`（SIGLA-2018，ADR-0242 §11）批准后的执行结果：已改 / 被拒。`routine_changed` = 提议之后这条 Routine
 * 的 task 或触发器已被改过（确认卡上的「改前」不再是真的），不覆盖；其余原因码同表单改 Routine。
 */
export type RoutineUpdateProposalResult =
  | {
      readonly ok: true;
      readonly routineId: string;
      readonly name: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly error: RoutineUpdateRejection;
      readonly message: string;
    };

export const ROUTINE_UPDATE_REJECTIONS = [
  "routine_not_found",
  "routine_changed",
  "interval_too_short",
  "unknown_coin",
  "market_data_unavailable",
] as const;
export type RoutineUpdateRejection = (typeof ROUTINE_UPDATE_REJECTIONS)[number];
