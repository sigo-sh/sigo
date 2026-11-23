/**
 * 实现方回包的类型放宽成深只读：领域类型普遍是 `readonly` 字段 / `readonly T[]`，而 `z.input` 推出的是可变形状；
 * 回包只被序列化、不被改，深只读让两者直接对上。
 */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer U)[]
    ? readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;
