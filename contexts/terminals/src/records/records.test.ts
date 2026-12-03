import { describe, expect, test } from "vitest";

import {
  decodeTerminalRecords,
  encodeTerminalRecord,
  encodeTerminalRecords,
  MAX_TERMINAL_INPUT_CHUNK_BYTES,
  MAX_TERMINAL_OUTPUT_CHUNK_BYTES,
  MAX_TERMINAL_RECORD_BYTES,
  TerminalRecordError,
  TerminalRecordReader,
  decodeDownstreamRecord,
  type DownstreamRecord,
  type UpstreamRecord,
} from "../contract.ts";

// 二进制记录契约（ADR-0028）：每条记录 = u32 LE 长度（其后字节数）+ u8 类型 + 字段（整数一律小端）。
// 期望字节按 docs 里的格式手写（十六进制字面量），不用编码器反推。

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
/** 去掉便于阅读的空格。 */
const wire = (value: string) => value.replace(/\s+/g, "");
const bytes = (value: string) => new Uint8Array(Buffer.from(value.replace(/\s+/g, ""), "hex"));

const reference = { environmentId: "env-1", coreId: "core-1", address: "t7" };

const upstream: UpstreamRecord[] = [
  { kind: "mount", mountId: 1, visible: true, reference },
  { kind: "mount", mountId: 2, visible: false, reference: { ...reference, address: "dev/t3" } },
  { kind: "mount", mountId: 3, visible: true, reference, screenOnly: true },
  { kind: "unmount", mountId: 1 },
  { kind: "visibility", mountId: 7, visible: false },
  { kind: "take", mountId: 1, takeId: 9, cols: 120, rows: 40 },
  { kind: "resize", mountId: 1, epoch: 3, cols: 80, rows: 24 },
  {
    kind: "input",
    mountId: 1,
    epoch: 3,
    seq: 12,
    data: Uint8Array.of(0x41, 0x0d, 0xe4, 0xbd, 0xa0),
  },
  {
    kind: "image",
    mountId: 1,
    pasteId: 5,
    epoch: 3,
    seq: 13,
    imageType: "image/png",
    total: 6,
    offset: 2,
    last: true,
    bracketed: true,
    data: Uint8Array.of(1, 2, 3, 4),
  },
  { kind: "paste_cancel", mountId: 1, pasteId: 5 },
  { kind: "budget", bytesPerSecond: 2 * 1024 * 1024 },
  { kind: "budget", bytesPerSecond: 0 },
];

const downstream: DownstreamRecord[] = [
  { kind: "hello", version: 1, maxRecordBytes: MAX_TERMINAL_RECORD_BYTES },
  { kind: "mounted", mountId: 4 },
  { kind: "unmounted", mountId: 4, reason: "terminal_ended" },
  { kind: "output", mountId: 4, data: Uint8Array.from({ length: 256 }, (_, index) => index) },
  { kind: "size", mountId: 4, cols: 200, rows: 50 },
  { kind: "control", mountId: 4, epoch: 1, takeId: 0, take: "none", owner: "none", viewers: [] },
  {
    kind: "control",
    mountId: 4,
    epoch: 2,
    takeId: 9,
    take: "taken",
    owner: "self",
    viewers: [{ kind: "device", name: "Ada 的 iPhone" }, { kind: "computer" }],
  },
  {
    kind: "control",
    mountId: 4,
    epoch: 3,
    takeId: 10,
    take: "conflict",
    owner: "other",
    holder: { kind: "device", name: null },
    viewers: [],
  },
  { kind: "paste", mountId: 4, pasteId: 5, result: "unsupported" },
  { kind: "paste", mountId: 4, pasteId: 6, result: "path_invalid" },
  { kind: "input_receipt", mountId: 4, seq: 12, result: "accepted" },
  { kind: "input_receipt", mountId: 4, seq: 13, result: "rejected", reason: "stale_epoch" },
  { kind: "input_receipt", mountId: 4, seq: 14, result: "rejected", reason: "unmounted" },
  { kind: "end", reason: "access_revoked" },
];

describe("往返编解码", () => {
  test.each(upstream)("上行 $kind", (record) => {
    expect(decodeTerminalRecords(encodeTerminalRecord(record), "up")).toEqual([record]);
  });

  test.each(downstream)("下行 $kind", (record) => {
    expect(decodeTerminalRecords(encodeTerminalRecord(record), "down")).toEqual([record]);
  });

  test("一段字节可连续承载多条记录，顺序不变", () => {
    expect(decodeTerminalRecords(encodeTerminalRecords(downstream), "down")).toEqual(downstream);
  });

  test("线上字节与格式定义一致", () => {
    // 长度 0x19 = 类型 1 + mountId 4 + flags 1 + 三段 str16（2+5、2+6、2+2），逐字段手写。
    expect(hex(encodeTerminalRecord({ kind: "mount", mountId: 1, visible: true, reference }))).toBe(
      wire("19000000 01 01000000 01 0500656e762d31 0600636f72652d31 02007437"),
    );
    // SIGO-294：flags bit1 = 只要当前屏幕（手机）。
    expect(
      hex(
        encodeTerminalRecord({
          kind: "mount",
          mountId: 1,
          visible: false,
          reference,
          screenOnly: true,
        }),
      ),
    ).toBe(wire("19000000 01 01000000 02 0500656e762d31 0600636f72652d31 02007437"));
    // SIGO-300：输入带客户端序号（epoch 之后）。
    expect(
      hex(
        encodeTerminalRecord({
          kind: "input",
          mountId: 2,
          epoch: 3,
          seq: 5,
          data: Uint8Array.of(0x41),
        }),
      ),
    ).toBe(wire("0e000000 06 02000000 03000000 05000000 41"));
    // 通道级的流量上限声明 0x09（没有 mountId）：每秒字节数，0 为不限。
    expect(hex(encodeTerminalRecord({ kind: "budget", bytesPerSecond: 2 * 1024 * 1024 }))).toBe(
      wire("05000000 09 00002000"),
    );
    // 图片分片同样带序号（epoch 之后），逐片回执（review B6）。
    expect(
      hex(
        encodeTerminalRecord({
          kind: "image",
          mountId: 2,
          pasteId: 7,
          epoch: 3,
          seq: 6,
          imageType: "image/png",
          total: 2,
          offset: 0,
          last: true,
          bracketed: false,
          data: Uint8Array.of(0x89, 0x50),
        }),
      ),
    ).toBe(wire("1d000000 07 02000000 07000000 03000000 06000000 01 01 02000000 00000000 8950"));
    // 输入回执 0x49：结果 1 已写入（原因 0）、2 被拒（原因 1 代次过期 … 4 挂载已不在）。
    expect(
      hex(encodeTerminalRecord({ kind: "input_receipt", mountId: 2, seq: 5, result: "accepted" })),
    ).toBe(wire("0b000000 49 02000000 05000000 01 00"));
    expect(
      hex(
        encodeTerminalRecord({
          kind: "input_receipt",
          mountId: 2,
          seq: 6,
          result: "rejected",
          reason: "not_held",
        }),
      ),
    ).toBe(wire("0b000000 49 02000000 06000000 02 02"));
    expect(hex(encodeTerminalRecord({ kind: "size", mountId: 1, cols: 80, rows: 24 }))).toBe(
      wire("09000000 45 01000000 5000 1800"),
    );
    expect(hex(encodeTerminalRecord({ kind: "end", reason: "access_revoked" }))).toBe(
      wire("02000000 48 02"),
    );
    // SIGO-288：取消图片粘贴 0x08，结果码按追加顺序（已写入 1 … 路径无法粘贴 6）。
    expect(hex(encodeTerminalRecord({ kind: "paste_cancel", mountId: 2, pasteId: 7 }))).toBe(
      wire("09000000 08 02000000 07000000"),
    );
    expect(
      hex(encodeTerminalRecord({ kind: "paste", mountId: 2, pasteId: 7, result: "invalid" })),
    ).toBe(wire("0a000000 47 02000000 07000000 04"));
  });

  test("流式读取：记录被拆在任意位置也能拼回", () => {
    const wire = encodeTerminalRecords(downstream);
    const reader = new TerminalRecordReader(decodeDownstreamRecord);
    const got: DownstreamRecord[] = [];
    for (let offset = 0; offset < wire.length; offset += 7)
      got.push(...reader.push(wire.subarray(offset, offset + 7)));
    reader.finish();
    expect(got).toEqual(downstream);
  });
});

function failure(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof TerminalRecordError) return error.code;
    throw error;
  }
  return "accepted";
}

describe("非法输入一律失败，不跳过继续", () => {
  test("截断：长度头不全、正文不全、记录内字段不全", () => {
    expect(failure(() => decodeTerminalRecords(bytes("0500"), "down"))).toBe("truncated");
    expect(failure(() => decodeTerminalRecords(bytes("09000000 45 01000000 5000"), "down"))).toBe(
      "truncated",
    );
    // 长度声称 3 字节，但 size 记录要 9 字节字段：记录内截断。
    expect(failure(() => decodeTerminalRecords(bytes("03000000 45 0100"), "down"))).toBe(
      "truncated",
    );
    // 第一条完整、第二条截断：整段失败，不交出第一条。
    const wire = Buffer.concat([
      encodeTerminalRecord({ kind: "mounted", mountId: 1 }),
      bytes("09000000 45"),
    ]);
    expect(failure(() => decodeTerminalRecords(wire, "down"))).toBe("truncated");
    const reader = new TerminalRecordReader(decodeDownstreamRecord);
    reader.push(bytes("09000000 45 01"));
    expect(failure(() => reader.finish())).toBe("truncated");
  });

  test("超长：长度超过单条上限即失败，不等正文到齐", () => {
    const length = Buffer.alloc(4);
    length.writeUInt32LE(MAX_TERMINAL_RECORD_BYTES + 1);
    expect(failure(() => new TerminalRecordReader(decodeDownstreamRecord).push(length))).toBe(
      "too_large",
    );
    expect(failure(() => decodeTerminalRecords(length, "up"))).toBe("too_large");
    expect(
      failure(() =>
        encodeTerminalRecord({
          kind: "output",
          mountId: 1,
          data: new Uint8Array(MAX_TERMINAL_OUTPUT_CHUNK_BYTES + 1),
        }),
      ),
    ).toBe("too_large");
    expect(
      failure(() =>
        decodeTerminalRecords(
          encodeTerminalRecord({
            kind: "input",
            mountId: 1,
            epoch: 1,
            seq: 1,
            data: new Uint8Array(MAX_TERMINAL_INPUT_CHUNK_BYTES),
          }),
          "up",
        ),
      ),
    ).toBe("accepted");
  });

  test("未知类型：没登记的类型码，以及另一方向的类型", () => {
    expect(failure(() => decodeTerminalRecords(bytes("01000000 7f"), "up"))).toBe("unknown_type");
    expect(failure(() => decodeTerminalRecords(bytes("01000000 00"), "down"))).toBe("unknown_type");
    // 下行的 mounted 出现在上行里。
    const mounted = encodeTerminalRecord({ kind: "mounted", mountId: 1 });
    expect(failure(() => decodeTerminalRecords(mounted, "up"))).toBe("unknown_type");
    const input = encodeTerminalRecord({
      kind: "input",
      mountId: 1,
      epoch: 1,
      seq: 1,
      data: bytes("41"),
    });
    expect(failure(() => decodeTerminalRecords(input, "down"))).toBe("unknown_type");
  });

  test.each([
    ["mountId 为 0", "up", "05000000 02 00000000"],
    ["尺寸为 0 列", "down", "09000000 45 01000000 0000 1800"],
    [
      "mount 的未定义标志位",
      "up",
      "19000000 01 01000000 04 0500656e762d31 0600636f72652d31 02007437",
    ],
    ["可见性不是 0/1", "up", "06000000 03 01000000 02"],
    ["结束原因越界", "down", "02000000 48 ff"],
    ["卸载原因越界", "down", "06000000 43 01000000 ff"],
    ["终端地址不是合法引用", "up", "17000000 01 01000000 01 0500656e762d31 0600636f72652d31 0000"],
    ["字符串不是 UTF-8", "up", "19000000 01 01000000 01 0500656e762dff 0600636f72652d31 02007437"],
    ["定长记录尾部多余字节", "up", "06000000 02 01000000 00"],
    ["空的输出", "down", "05000000 44 01000000"],
    ["空的输入", "up", "0d000000 06 01000000 01000000 01000000"],
    ["输入序号为 0", "up", "0e000000 06 01000000 01000000 00000000 41"],
    ["回执结果越界", "down", "0b000000 49 01000000 01000000 03 00"],
    ["已写入的回执带拒绝原因", "down", "0b000000 49 01000000 01000000 01 01"],
    ["被拒的回执没有原因", "down", "0b000000 49 01000000 01000000 02 00"],
    ["拒绝原因越界", "down", "0b000000 49 01000000 01000000 02 05"],
    ["回执序号为 0", "down", "0b000000 49 01000000 00000000 01 00"],
    ["接管 takeId 为 0", "up", "0d000000 04 01000000 00000000 5000 1800"],
    // control：takeId 为 0 却带接管结果。
    ["无 takeId 的接管结果", "down", "10000000 46 01000000 01000000 00000000 01 00 00"],
    // control：owner 为 other 却没有 holder（下一字节是 viewers 计数 0，被当成 holder 种类 0）。
    ["持有者种类越界", "down", "10000000 46 01000000 01000000 00000000 00 02 00"],
  ] as const)("越界：%s", (_name, direction, wire) => {
    expect(failure(() => decodeTerminalRecords(bytes(wire), direction))).toBe("out_of_range");
  });

  test("图片分片越过声明的总长即失败", () => {
    const chunk = {
      kind: "image",
      mountId: 1,
      pasteId: 1,
      epoch: 1,
      seq: 1,
      imageType: "image/png",
      total: 4,
      offset: 2,
      last: false,
      bracketed: false,
      data: Uint8Array.of(1, 2, 3),
    } as const;
    expect(failure(() => encodeTerminalRecord(chunk))).toBe("out_of_range");
    // 末片没有正好结束在总长上。
    expect(
      failure(() => encodeTerminalRecord({ ...chunk, offset: 0, last: true, data: bytes("01") })),
    ).toBe("out_of_range");
  });
});
