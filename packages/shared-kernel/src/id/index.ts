// id — 仓内新业务 ID 的唯一实现：ULID 品牌类型 + 生成器 + 守卫（SIGLA-1931）。
export { isUlid, newUlid } from "./ulid";
export type { Ulid } from "./ulid";
