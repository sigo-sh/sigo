import { checkCustomObservationCode } from "./customObservation";
import {
  validateStructuredStrategyCore,
  type StructuredValidation,
} from "./validateDefinitionCore";

// 结构化定义的服务端校验入口：校验主体在 `validateDefinitionCore.ts`，这里接上钉住副本的代码检查（`@babel/parser` + 脚本
// 编译器）。两壳的规则编辑器直接用 core，不经这里（SIG-210）。

/** 先记录形状问题，再独立检查仍可定位的引用和范围，让模型能一次修完同一份定义。 */
export function validateStructuredStrategy(input: unknown): StructuredValidation {
  return validateStructuredStrategyCore(input, checkCustomObservationCode);
}
