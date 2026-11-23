// 脚本出错（信号层）：参数非法、指标调用顺序变了、下单参数非法、`state` 越界、脚本自己抛错。回测记成失败并带回 K 线与源码
// 位置，供 AI 修改后重跑（spec §4「出错」）。源码位置由转译产物的栈帧换算（`domain/script/compiledScript.ts`）。

export type ScriptErrorCode =
  | "invalid_argument"
  | "indicator_order_changed"
  | "invalid_param"
  | "invalid_order"
  | "invalid_state"
  | "state_too_large"
  | "runtime_error";

/** 源码里的位置：行、列都从 1 起。 */
export interface SourceLocation {
  readonly line: number;
  readonly column: number;
}

/** 保存时静态校验发现的问题（一次返回全部，供 AI 一起改）。 */
export interface ScriptIssue extends SourceLocation {
  readonly message: string;
}

export class ScriptError extends Error {
  // 字段定义而不是构造函数里赋值：沙箱冻结了 `Error.prototype`，赋值 `this.name` 会撞上只读的继承属性（SIGLA-1870）。
  override readonly name = "ScriptError";
  readonly code: ScriptErrorCode;
  /** 出错的源码位置；与源码无关（如 `state` 超限）或定位不到时为 null。 */
  readonly location: SourceLocation | null;

  constructor(code: ScriptErrorCode, message: string, location: SourceLocation | null = null) {
    super(message);
    this.code = code;
    this.location = location;
  }
}

// 脚本能 catch 到 ScriptError、顺着它摸到类和原型；这两个对象是模块级的，同一个 isolate 里所有版本、所有调用共用。冻结后
// 脚本没法借它们跨调用 / 跨版本存东西，也装不上 `Symbol.hasInstance` 让引擎的 `instanceof` 判断失灵（SIGLA-1870）。
Object.freeze(ScriptError.prototype);
Object.freeze(ScriptError);
