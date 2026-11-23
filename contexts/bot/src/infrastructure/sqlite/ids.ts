// UUIDv7（RFC 9562 §5.7）：48 bit 毫秒时间戳 + 随机位。时间有序 → `ORDER BY id` ≈ 按时间，
// 索引局部性好（SIGLA-1648 §0）。只靠 Web Crypto，Workers / Node 通用。

export function uuidv7(now: Date = new Date()): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  let ms = BigInt(now.getTime());
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = Number(ms & 0xffn);
    ms >>= 8n;
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // variant 10

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
