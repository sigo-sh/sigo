import { deviceTimeZone } from "../../domain/calculators/routine/routineSchedule";
import { createBotRoutineApi, type FromTemplateInput } from "./botRoutineApi";
import { BotRoutineError, routineFailureOf } from "./routineWire";

// 模板实例化的客户端（SIG-234）：`POST /bots/from-template` 的 Routine 那一半——请求与回包解码、会话错误的形状、失败归一（Routine 写入失败码）、设备
// 时区。核心的 `useStartTemplate` 只认这份形状（结构化满足核心的 `TemplateInstantiationClient`），壳把它交进去。

export const TEMPLATE_INSTANTIATION_CLIENT = {
  instantiate: <TBot>(
    origin: string,
    accessToken: string,
    input: FromTemplateInput,
    decodeBot: (value: unknown) => TBot | null,
  ) => createBotRoutineApi(origin, accessToken).fromTemplate(input, decodeBot),
  sessionError: (kind: "unavailable" | "session_invalid" | "superseded") =>
    new BotRoutineError(kind === "session_invalid" ? "session_invalid" : "unknown"),
  isSessionInvalid: (error: unknown) =>
    error instanceof BotRoutineError && error.failure === "session_invalid",
  failureOf: routineFailureOf,
  deviceTimeZone,
};
