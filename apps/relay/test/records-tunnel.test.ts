import assert from "node:assert/strict";

import {
  MAX_RECORDS_PIECE,
  MAX_RELAY_RECORDS_MESSAGE,
  MAX_TUNNEL_FRAME,
  RecordsMessageAssembler,
  splitRecordsMessage,
} from "@sigo/relay/contract";
import { test } from "vitest";

// 经中继的终端数据通道（SIGO-293）：上行一条消息拆成若干后续请求帧（首字节 0 = 还有、1 = 最后一段），
// Companion 拼回原消息交给本机数据通道。每帧加上首字节与 16 字节 AES-GCM 标签后不超过一帧隧道帧。

function filled(length: number) {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) bytes[index] = index % 251;
  return bytes;
}

test("每段加首字节与 16 字节标签后正好放进一帧隧道帧", () => {
  assert.equal(MAX_RECORDS_PIECE + 1 + 16, MAX_TUNNEL_FRAME);
});

test("小消息一段发完，大消息按上限切段，拼回后与原消息逐字节相同", () => {
  const small = filled(10);
  const pieces = splitRecordsMessage(small);
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0]?.[0], 1);
  assert.deepEqual(new RecordsMessageAssembler().push(pieces[0] ?? new Uint8Array()), small);

  // 一条 64 KiB 输入记录（4 字节长度 + 类型 + 字段）比一段大：切成两段。
  const large = filled(64 * 1024 + 20);
  const split = splitRecordsMessage(large);
  assert.deepEqual(
    split.map((piece) => [piece[0], piece.byteLength - 1]),
    [
      [0, MAX_RECORDS_PIECE],
      [1, large.byteLength - MAX_RECORDS_PIECE],
    ],
  );
  const assembler = new RecordsMessageAssembler();
  assert.equal(assembler.push(split[0] ?? new Uint8Array()), undefined);
  assert.deepEqual(assembler.push(split[1] ?? new Uint8Array()), large);
  // 拼完一条后从头开始下一条。
  assert.deepEqual(assembler.push(Uint8Array.of(1, 7)), Uint8Array.of(7));
});

test("首字节不对、空段、超过单条上限都拒绝", () => {
  assert.throws(() => new RecordsMessageAssembler().push(Uint8Array.of(2, 1)));
  assert.throws(() => new RecordsMessageAssembler().push(Uint8Array.of(1)));
  assert.throws(() => new RecordsMessageAssembler().push(new Uint8Array()));
  assert.throws(() => splitRecordsMessage(new Uint8Array(MAX_RELAY_RECORDS_MESSAGE + 1)));
  const assembler = new RecordsMessageAssembler();
  const piece = new Uint8Array(MAX_RECORDS_PIECE + 1);
  assert.throws(() => {
    for (let index = 0; index < 20; index += 1) assembler.push(piece);
  }, /too large/u);
  assert.deepEqual(splitRecordsMessage(new Uint8Array()), []);
});
