import type { SqlValue } from "./storage";

// 行 ⇄ 实体的公共编解码：SQLite 没有布尔与字节数组以外的二进制类型，DO 的 BLOB 收发是 ArrayBuffer。

export function toFlag(value: boolean): 0 | 1 {
  return value ? 1 : 0;
}

export function fromFlag(value: number): boolean {
  return value === 1;
}

export function toBlob(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}

export function fromBlob(value: SqlValue): Uint8Array<ArrayBuffer> {
  if (!(value instanceof ArrayBuffer)) throw new TypeError("expected BLOB column");
  return new Uint8Array(value);
}

export function toJson(value: unknown): string {
  return JSON.stringify(value);
}

export function fromJson(value: string): unknown {
  return JSON.parse(value) as unknown;
}

/** 时间一律服务端生成的定长 ISO（`YYYY-MM-DDTHH:mm:ss.sssZ`），可直接字典序比较（SIGLA-1648 §0）。 */
export function isoTime(date: Date): string {
  return date.toISOString();
}
