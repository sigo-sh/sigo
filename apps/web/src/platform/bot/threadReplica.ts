// Bot 线程[[本地副本]]的 web / desktop 实现（ADR-0230 §2，SIGLA-1898）：IndexedDB + WebCrypto AES-GCM。
// desktop 渲染层就是 web 产物（ADR-0210），同一份实现，不走 `safeStorage`。
//
// - 密钥：AES-GCM 256，`extractable: false` 的 `CryptoKey`，以结构化克隆存在 IndexedDB——拿到磁盘文件也导不出密钥原文。
// - 每条记录随机 12 字节 IV；「所有者 × 会话键」作 AAD，密文挪到别的键下解不开。
// - 清全部（登出 / 会话被拒 / 换账户）时连密钥一起删，下次写再生成新钥：旧密文即便残留也解不开。
// - 所有操作串成一条队列按调用顺序执行：清除之后不会被更早发起的写回填（端口契约）。
//
// 边界：防的是磁盘取证与其他程序读文件；**防不了同源 XSS**——XSS 本来就能直接读内存里的线程，这里不夸大。
import type { UIMessage } from "ai";
import { clear as clearAll, createStore, del, get, set, type UseStore } from "idb-keyval";

import type { BotHomeSnapshotPort, ThreadReplicaPort } from "@sigla/bot";
import type {
  ConversationReplica,
  ConversationReplicaPort,
  ReadingAnchor,
} from "@sigla/conversation-store";
import type { ChannelMessageView, GroupMessageView } from "@sigla/social";

/** idb-keyval 的最小面（测试注内存实现）。 */
export interface ReplicaKeyvalPort {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  clear(): Promise<void>;
}

interface Deps {
  /** 副本记录：键 = 所有者 × 会话键（`bot:<botId>`）。 */
  readonly replicas: ReplicaKeyvalPort;
  /** 密钥（只一把，键 {@link KEY_ID}）。与副本分库：清副本不误删、换钥不误留。 */
  readonly keys: ReplicaKeyvalPort;
  readonly subtle: SubtleCrypto;
  readonly randomBytes: (length: number) => Uint8Array<ArrayBuffer>;
}

interface SealedRecord {
  readonly v: 1;
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly data: ArrayBuffer;
}

const KEY_ID = "thread-replica";
const IV_BYTES = 12;

const recordKey = (owner: string, conversation: string) => `${owner}\n${conversation}`;

/** 按内部类型标签认：IndexedDB / 测试环境取出来的对象可能来自别的 realm，`instanceof` 不可靠。 */
const tagOf = (value: unknown) => Object.prototype.toString.call(value);

function isSealed(value: unknown): value is SealedRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<SealedRecord>;
  return (
    record.v === 1 &&
    tagOf(record.iv) === "[object Uint8Array]" &&
    tagOf(record.data) === "[object ArrayBuffer]"
  );
}

function isAnchor(value: unknown): value is ReadingAnchor | null {
  if (value === null) return true;
  if (typeof value !== "object") return false;
  const anchor = value as Partial<ReadingAnchor>;
  return typeof anchor.messageId === "string" && typeof anchor.offset === "number";
}

/** 解出来的明文只做形状校验（是我们自己加密写下的；只作展示，从不参与判定）。 */
function asReplica<M>(value: unknown): ConversationReplica<M> | null {
  if (typeof value !== "object" || value === null) return null;
  const replica = value as Partial<ConversationReplica<M>>;
  if (
    typeof replica.version !== "number" ||
    !Array.isArray(replica.messages) ||
    typeof replica.hasOlder !== "boolean" ||
    !isAnchor(replica.readingAnchor)
  )
    return null;
  return replica as ConversationReplica<M>;
}

/**
 * 线程副本、私信会话副本、群频道副本与[[首页快照]]（ADR-0240）同库同钥、共用一条操作队列：任一 `clear` 一次清全部。
 * 会话键自带来源（`bot:<id>` / `dm:<channelId>` / `group:<channelId>`，ADR-0237 / ADR-0365），AAD 也按它算，来源互不串。
 */
export interface EncryptedBotStore {
  readonly threadReplica: ThreadReplicaPort;
  /** 私信会话副本（ADR-0252 第 17 条）：含待发送队列，刷新 / 关页不丢。 */
  readonly dmReplica: ConversationReplicaPort<ChannelMessageView>;
  /** 群频道副本（ADR-0365 §3 / SIG-244）：按频道一份，含待发送队列。 */
  readonly groupReplica: ConversationReplicaPort<GroupMessageView>;
  readonly homeSnapshot: BotHomeSnapshotPort;
}

export function createEncryptedBotStoreWith(deps: Deps): EncryptedBotStore {
  const { replicas, keys, subtle, randomBytes } = deps;
  const encoder = new TextEncoder();
  let tail: Promise<unknown> = Promise.resolve();

  /** 排队：前一个失败不影响后一个；返回本操作自己的结果。 */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  }

  async function loadKey(): Promise<CryptoKey | null> {
    const key = await keys.get(KEY_ID);
    return tagOf(key) === "[object CryptoKey]" ? (key as CryptoKey) : null;
  }

  async function loadOrCreateKey(): Promise<CryptoKey> {
    const existing = await loadKey();
    if (existing !== null) return existing;
    const key = await subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    await keys.set(KEY_ID, key);
    return key;
  }

  const readRecord = (owner: string, conversation: string): Promise<unknown> =>
    enqueue(async () => {
      const record = await replicas.get(recordKey(owner, conversation));
      if (!isSealed(record)) return null;
      const key = await loadKey();
      if (key === null) return null;
      const plain = await subtle.decrypt(
        {
          name: "AES-GCM",
          iv: record.iv,
          additionalData: encoder.encode(recordKey(owner, conversation)),
        },
        key,
        record.data,
      );
      return JSON.parse(new TextDecoder().decode(plain));
    });
  const writeRecord = (owner: string, conversation: string, value: unknown): Promise<void> =>
    enqueue(async () => {
      const key = await loadOrCreateKey();
      const iv = randomBytes(IV_BYTES);
      const data = await subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: encoder.encode(recordKey(owner, conversation)) },
        key,
        encoder.encode(JSON.stringify(value)),
      );
      const record: SealedRecord = { v: 1, iv, data };
      await replicas.set(recordKey(owner, conversation), record);
    });
  const removeRecord = (owner: string, conversation: string): Promise<void> =>
    enqueue(() => replicas.del(recordKey(owner, conversation)));
  const clearAll = (): Promise<void> =>
    enqueue(async () => {
      await replicas.clear();
      await keys.clear();
    });

  return {
    threadReplica: replicaPort<UIMessage>(readRecord, writeRecord, removeRecord, clearAll),
    dmReplica: replicaPort<ChannelMessageView>(readRecord, writeRecord, removeRecord, clearAll),
    groupReplica: replicaPort<GroupMessageView>(readRecord, writeRecord, removeRecord, clearAll),
    homeSnapshot: { read: readRecord, write: writeRecord, remove: removeRecord },
  };
}

/** 同一份存储上按消息类型各建一个端口（形状校验按该来源的载荷）。 */
function replicaPort<M>(
  readRecord: (owner: string, conversation: string) => Promise<unknown>,
  writeRecord: (owner: string, conversation: string, value: unknown) => Promise<void>,
  removeRecord: (owner: string, conversation: string) => Promise<void>,
  clear: () => Promise<void>,
): ConversationReplicaPort<M> {
  return {
    read: async (owner, conversation) => asReplica<M>(await readRecord(owner, conversation)),
    write: writeRecord,
    remove: removeRecord,
    clear,
  };
}

function keyvalOf(store: () => UseStore): ReplicaKeyvalPort {
  return {
    get: (key) => get(key, store()),
    set: (key, value) => set(key, value, store()),
    del: (key) => del(key, store()),
    clear: () => clearAll(store()),
  };
}

let replicaStore: UseStore | undefined;
let keyStore: UseStore | undefined;

/** 当前环境有 IndexedDB 与 WebCrypto 才落盘；否则 null（只用内存 store，冷启动走「骨架 → 内容」）。 */
export function createWebBotStore(): EncryptedBotStore | null {
  if (typeof indexedDB === "undefined" || globalThis.crypto?.subtle === undefined) return null;
  return createEncryptedBotStoreWith({
    // idb-keyval 一个库只开一个 object store：副本与密钥分两个库
    replicas: keyvalOf(() => (replicaStore ??= createStore("sigla-bot-thread", "replicas"))),
    keys: keyvalOf(() => (keyStore ??= createStore("sigla-bot-thread-key", "keys"))),
    subtle: globalThis.crypto.subtle,
    randomBytes: (length) => globalThis.crypto.getRandomValues(new Uint8Array(length)),
  });
}
