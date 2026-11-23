import { describe, expect, it } from "vitest";

import {
  GROUP_ARCHIVE_SEGMENT_MAX_SEQS,
  GROUP_ARCHIVE_SEGMENT_SPAN_MS,
  GROUP_HOT_WINDOW_MS,
  groupArchiveDueAt,
  groupArchiveSegmentKey,
  groupArchiveSegmentOf,
  redactGroupArchivedMessages,
  type GroupArchiveCandidate,
  type GroupArchivedMessage,
} from "./groupArchive";

const HOUR = 60 * 60_000;
const NOW = Date.parse("2026-11-11T12:00:00.000Z");

/** `count` 条连续消息，从 `startMs` 起每 `stepMs` 一条。 */
function candidates(count: number, startMs: number, stepMs: number, firstSeq = 1) {
  return Array.from({ length: count }, (_, index): GroupArchiveCandidate => ({
    seq: firstSeq + index,
    createdAtMs: startMs + index * stepMs,
  }));
}

describe("groupArchiveSegmentOf", () => {
  it("热窗口为空：不封", () => {
    expect(groupArchiveSegmentOf([], { nowMs: NOW, overBytes: false })).toBeNull();
  });

  it("最老一条还在 72 小时内：不封", () => {
    const head = candidates(3, NOW - GROUP_HOT_WINDOW_MS + HOUR, 1_000);
    expect(groupArchiveSegmentOf(head, { nowMs: NOW, overBytes: false })).toBeNull();
  });

  it("1 小时段窗口整个落在 72 小时之前：封窗口内的那几条", () => {
    const start = NOW - GROUP_HOT_WINDOW_MS - 2 * HOUR;
    // 每 20 分钟一条：窗口 [start, start + 1h) 内是 seq 1–3，第 4 条落在下一段。
    const head = candidates(10, start, 20 * 60_000);
    expect(groupArchiveSegmentOf(head, { nowMs: NOW, overBytes: false })).toEqual({
      firstSeq: 1,
      lastSeq: 3,
    });
  });

  it("段窗口还没整个过 72 小时、也没满 1,000 条：等", () => {
    // 第一条刚过 72 小时，段窗口的后半截还在热窗口里，之后的消息可能还会进这一段。
    const head = candidates(5, NOW - GROUP_HOT_WINDOW_MS - 10 * 60_000, 1_000);
    expect(groupArchiveSegmentOf(head, { nowMs: NOW, overBytes: false })).toBeNull();
  });

  it("1 小时内超过 1,000 条：每段 1,000 个序号，最后一条过了 72 小时就封", () => {
    const start = NOW - GROUP_HOT_WINDOW_MS - 30 * 60_000;
    const head = candidates(1_500, start, 1_000);
    expect(groupArchiveSegmentOf(head, { nowMs: NOW, overBytes: false })).toEqual({
      firstSeq: 1,
      lastSeq: GROUP_ARCHIVE_SEGMENT_MAX_SEQS,
    });
  });

  it("满 1,000 条但最后一条还在热窗口：不封", () => {
    const start = NOW - GROUP_HOT_WINDOW_MS - 1_000;
    const head = candidates(1_200, start, 1_000);
    expect(groupArchiveSegmentOf(head, { nowMs: NOW, overBytes: false })).toBeNull();
  });

  it("字节超限：不等时间，直接封最老的一段", () => {
    const head = candidates(10, NOW - HOUR, 10 * 60_000, 41);
    expect(groupArchiveSegmentOf(head, { nowMs: NOW, overBytes: true })).toEqual({
      firstSeq: 41,
      lastSeq: 46,
    });
  });

  it("相邻两段首尾相接、无缺口", () => {
    const start = NOW - GROUP_HOT_WINDOW_MS - 5 * HOUR;
    const head = candidates(12, start, 25 * 60_000);
    const first = groupArchiveSegmentOf(head, { nowMs: NOW, overBytes: false });
    expect(first).not.toBeNull();
    const rest = head.filter((item) => item.seq > (first?.lastSeq ?? 0));
    const second = groupArchiveSegmentOf(rest, { nowMs: NOW, overBytes: false });
    expect(second?.firstSeq).toBe((first?.lastSeq ?? 0) + 1);
  });
});

describe("groupArchiveDueAt", () => {
  it("最老一条 + 段窗口 + 热窗口", () => {
    expect(groupArchiveDueAt(NOW)).toBe(NOW + GROUP_ARCHIVE_SEGMENT_SPAN_MS + GROUP_HOT_WINDOW_MS);
  });

  it("到点时最老一条所在的段一定可封", () => {
    const head = candidates(3, NOW, 1_000);
    expect(
      groupArchiveSegmentOf(head, { nowMs: groupArchiveDueAt(NOW), overBytes: false }),
    ).toEqual({ firstSeq: 1, lastSeq: 3 });
  });
});

describe("groupArchiveSegmentKey", () => {
  it("group-archive/<群>/<频道>/<首>-<尾>.r<版本>.ndjson.gz", () => {
    expect(
      groupArchiveSegmentKey({
        groupId: "g1",
        channelId: "c1",
        firstSeq: 1,
        lastSeq: 1000,
        redactRev: 0,
      }),
    ).toBe("group-archive/g1/c1/1-1000.r0.ndjson.gz");
  });

  it("重写后版本号进 key：新旧两个对象互不覆盖", () => {
    const base = { groupId: "g1", channelId: "c1", firstSeq: 1001, lastSeq: 1500 };
    expect(groupArchiveSegmentKey({ ...base, redactRev: 1 })).not.toBe(
      groupArchiveSegmentKey({ ...base, redactRev: 0 }),
    );
  });
});

function record(
  seq: number,
  senderId: string,
  overrides: Partial<GroupArchivedMessage> = {},
): GroupArchivedMessage {
  return {
    id: `m${seq}`,
    channelId: "c1",
    seq,
    senderId,
    kind: "text",
    body: `hello ${seq}`,
    createdAt: "2026-11-01T00:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    replyTo: null,
    reactions: [{ emoji: "👍", userIds: ["u9"] }],
    mentions: [],
    attachments: [],
    card: null,
    cardKind: null,
    moderation: "visible",
    ...overrides,
  };
}

describe("redactGroupArchivedMessages", () => {
  const ERASED_AT = "2026-11-11T00:00:00.000Z";

  it("按序号抹除：只留墓碑，图片对象交回删除", () => {
    const records = [
      record(1, "u1"),
      record(2, "u2", {
        attachments: [
          {
            position: 0,
            mime: "image/png",
            size: 10,
            width: 1,
            height: 1,
            objectKey: "group-media/g1/c1/x",
          },
        ],
      }),
    ];
    const result = redactGroupArchivedMessages(records, {
      seqs: new Map([[2, ERASED_AT]]),
      senders: new Map(),
    });
    expect(result.records[0]).toEqual(records[0]);
    expect(result.records[1]).toMatchObject({
      body: null,
      deletedAt: ERASED_AT,
      reactions: [],
      attachments: [],
      card: null,
    });
    expect(result.releasedObjectKeys).toEqual(["group-media/g1/c1/x"]);
  });

  it("按发送者抹除（注销）：他的每一条都抹；引用他的摘要清空并标已删", () => {
    const records = [
      record(1, "gone"),
      record(2, "u2", {
        replyTo: { seq: 1, senderId: "gone", body: "hello 1", deleted: false },
      }),
      record(3, "gone"),
    ];
    const result = redactGroupArchivedMessages(records, {
      seqs: new Map(),
      senders: new Map([["gone", ERASED_AT]]),
    });
    expect(result.records.map((item) => item.body)).toEqual([null, "hello 2", null]);
    expect(result.records[1]?.replyTo).toEqual({
      seq: 1,
      senderId: "gone",
      body: null,
      deleted: true,
    });
  });

  it("被抹那条原本已撤回：保留原撤回时刻", () => {
    const earlier = "2026-11-02T00:00:00.000Z";
    const result = redactGroupArchivedMessages([record(1, "u1", { deletedAt: earlier })], {
      seqs: new Map([[1, ERASED_AT]]),
      senders: new Map(),
    });
    expect(result.records[0]?.deletedAt).toBe(earlier);
  });

  it("没有抹除：原样返回", () => {
    const records = [record(1, "u1")];
    expect(
      redactGroupArchivedMessages(records, { seqs: new Map(), senders: new Map() }).records,
    ).toEqual(records);
  });
});
