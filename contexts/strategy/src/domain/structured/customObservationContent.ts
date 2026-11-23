import { z } from "zod";

// 自定义观察点（SIG-202）库里一个修订的内容形状：纯 zod，不带代码检查（`customObservation.ts` 的 `checkCustomObservationCode`
// 要 `@babel/parser` 与脚本编译器）。结构化定义的 schema 与两壳会跑的校验只依赖这一份，免得把编译器拖进壳的包（SIG-210）。

export const CUSTOM_OBSERVATION_OUTPUTS = ["number", "boolean"] as const;
export type CustomObservationOutput = (typeof CUSTOM_OBSERVATION_OUTPUTS)[number];

/** 一个自定义观察点的代码上限：一个策略可以引用好几个，编译出的脚本合计仍受 64 KB 限制。 */
export const MAX_CUSTOM_OBSERVATION_CODE_BYTES = 16 * 1024;
export const MAX_CUSTOM_OBSERVATION_INPUTS = 8;

/** 生成源码里作对象字面量键，碰原型链的名字不能用（静态校验同样会拒绝）。 */
const RESERVED_INPUT_NAMES = new Set(["constructor", "prototype", "__proto__"]);

const InputNameSchema = z
  .string()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]{0,31}$/,
    "Use a JavaScript identifier of at most 32 letters, digits or _",
  )
  .refine((name) => !RESERVED_INPUT_NAMES.has(name), "This input name is reserved");

export const CustomObservationInputSchema = z.strictObject({
  name: InputNameSchema,
  label: z.string().trim().min(1).max(80),
  kind: z.enum(CUSTOM_OBSERVATION_OUTPUTS),
});

const uniqueInputNames = (inputs: readonly { readonly name: string }[]) =>
  new Set(inputs.map(({ name }) => name)).size === inputs.length;

const contentFields = {
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(1000),
  output: z.enum(CUSTOM_OBSERVATION_OUTPUTS),
  inputs: z
    .array(CustomObservationInputSchema)
    .max(MAX_CUSTOM_OBSERVATION_INPUTS)
    .refine(uniqueInputNames, "Input names must be unique"),
  code: z.string().min(1).max(MAX_CUSTOM_OBSERVATION_CODE_BYTES),
};

/** 库里一个修订的内容（也是策略版本里钉住的副本的主体）。 */
export const CustomObservationContentSchema = z.strictObject(contentFields);
export type CustomObservationContent = z.output<typeof CustomObservationContentSchema>;
export type CustomObservationInput = z.output<typeof CustomObservationInputSchema>;
