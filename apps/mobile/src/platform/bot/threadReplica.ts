// Bot 线程[[本地副本]]的 mobile 实现（ADR-0230 §2，SIGLA-1899）：`expo-sqlite/kv-store` 存密文 + `expo-crypto` 原生 AES-GCM，
// 随机密钥放 Keychain（`expo-secure-store`，`WHEN_UNLOCKED_THIS_DEVICE_ONLY`）。
//
// 为什么不是票面写的 MMKV：MMKV 已被 ADR-0125 决策 2 否决（判据⑥ ③态 ×2）。本仓本地存储只走 kv-store（ADR-0125 决策 1），
// AES-GCM 由已准入的 expo-crypto 提供，零新依赖（SIGLA-1899 拍板，ADR-0230 §2 已回填）。
//
// - 密钥：AES-256 随机钥，base64 存 Keychain。卸载重装：iOS InstallGuard 在首启清空本 App 的 Keychain、Android 系统删应用数据，
//   旧密文从此解不开（读作 null）。
// - 每条记录随机 12 字节 IV；「所有者 × 会话键」作 AAD，密文挪到别的键下解不开。
// - 清全部（登出 / 会话被拒 / 换账户）连密钥一起删，下次写再生成新钥：残留密文即便没删干净也解不开。
// - 所有操作串成一条队列按调用顺序执行：清除之后不会被更早发起的写回填（端口契约）。
//
// 边界：防的是备份 / 取证拿到 App 沙箱文件；防不了已经能在本进程里跑代码的攻击者（它本来就能读内存里的线程），这里不夸大。
import type { UIMessage } from "ai";

import type { BotHomeSnapshotPort, ThreadReplicaPort } from "@sigla/bot";
import type {
  ConversationReplica,
  ConversationReplicaPort,
  ReadingAnchor,
} from "@sigla/conversation-store";
import type { ChannelMessageView, GroupMessageView, GroupView } from "@sigla/social";

/** 副本记录要的 KV 能力面（= `expo-sqlite/kv-store` 子集），测试注内存实现。 */
export interface ReplicaKv {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<string[]>;
}

/** 密钥的安全存储（Keychain）：只一把，base64。 */
export interface ReplicaKeyStore {
  read(): Promise<string | null>;
  write(keyBase64: string): Promise<void>;
  remove(): Promise<void>;
}

/** AES-GCM：`seal` 返回 base64(IV ‖ 密文 ‖ tag)，`open` 反之；AAD 不符 / 钥不对即抛。 */
export interface ReplicaCipher {
  generateKey(): Promise<string>;
  seal(keyBase64: string, plain: Uint8Array, aad: Uint8Array): Promise<string>;
  open(keyBase64: string, sealed: string, aad: Uint8Array): Promise<Uint8Array>;
}

interface Deps {
  readonly kv: ReplicaKv;
  readonly keys: ReplicaKeyStore;
  readonly cipher: ReplicaCipher;
}

const KEY_PREFIX = "sigla:bot-thread:";
const RECORD_VERSION = "v1.";

const recordKey = (owner: string, conversation: string) => `${KEY_PREFIX}${owner}:${conversation}`;
const aadOf = (owner: string, conversation: string) =>
  new TextEncoder().encode(`${owner}\n${conversation}`);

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
  /** 私信会话副本（ADR-0252 第 17 条）：含待发送队列，杀进程不丢。 */
  readonly dmReplica: ConversationReplicaPort<ChannelMessageView>;
  /** 群频道副本（ADR-0365 §3 / SIG-244）：按频道一份，含待发送队列。 */
  readonly groupReplica: ConversationReplicaPort<GroupMessageView>;
  /** 群资料快照（离线门，SIG-246）：视图拉不到时兜底进频道；同库同钥，登出随 clear 一起清。 */
  readonly groupViewSnapshot: {
    readonly read: (owner: string, groupId: string) => Promise<GroupView | null>;
    readonly write: (owner: string, groupId: string, view: GroupView) => Promise<void>;
  };
  readonly homeSnapshot: BotHomeSnapshotPort;
}

export function createEncryptedBotStoreWith({ kv, keys, cipher }: Deps): EncryptedBotStore {
  let tail: Promise<unknown> = Promise.resolve();
  // 本进程内缓存密钥，省掉每次写都读 Keychain；clear 时作废
  let cachedKey: string | null = null;

  /** 排队：前一个失败不影响后一个；返回本操作自己的结果。 */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  }

  async function loadKey(): Promise<string | null> {
    cachedKey ??= await keys.read();
    return cachedKey;
  }

  async function loadOrCreateKey(): Promise<string> {
    const existing = await loadKey();
    if (existing !== null) return existing;
    const key = await cipher.generateKey();
    await keys.write(key);
    cachedKey = key;
    return key;
  }

  const readRecord = (owner: string, conversation: string): Promise<unknown> =>
    enqueue(async () => {
      const record = await kv.getItem(recordKey(owner, conversation));
      if (record?.startsWith(RECORD_VERSION) !== true) return null;
      const key = await loadKey();
      if (key === null) return null;
      const plain = await cipher.open(
        key,
        record.slice(RECORD_VERSION.length),
        aadOf(owner, conversation),
      );
      return JSON.parse(new TextDecoder().decode(plain)) as unknown;
    });
  const writeRecord = (owner: string, conversation: string, value: unknown): Promise<void> =>
    enqueue(async () => {
      const key = await loadOrCreateKey();
      const sealed = await cipher.seal(
        key,
        new TextEncoder().encode(JSON.stringify(value)),
        aadOf(owner, conversation),
      );
      await kv.setItem(recordKey(owner, conversation), `${RECORD_VERSION}${sealed}`);
    });
  const removeRecord = (owner: string, conversation: string): Promise<void> =>
    enqueue(() => kv.removeItem(recordKey(owner, conversation)));
  const clearAll = (): Promise<void> =>
    enqueue(async () => {
      // 先删钥：哪怕后面删记录半途失败，残留密文也解不开
      cachedKey = null;
      await keys.remove();
      const all = await kv.getAllKeys();
      await Promise.all(
        all.filter((key) => key.startsWith(KEY_PREFIX)).map((key) => kv.removeItem(key)),
      );
    });

  /** 同一份存储上按消息类型各建一个端口（形状校验按该来源的载荷）。 */
  function replicaPort<M>(): ConversationReplicaPort<M> {
    return {
      read: async (owner, conversation) => asReplica<M>(await readRecord(owner, conversation)),
      write: writeRecord,
      remove: removeRecord,
      clear: clearAll,
    };
  }

  const groupViewKey = (groupId: string) => `group-view:${groupId}`;
  return {
    threadReplica: replicaPort<UIMessage>(),
    dmReplica: replicaPort<ChannelMessageView>(),
    groupReplica: replicaPort<GroupMessageView>(),
    groupViewSnapshot: {
      read: async (owner, groupId) => {
        const value = await readRecord(owner, groupViewKey(groupId));
        return typeof value === "object" &&
          value !== null &&
          (value as Partial<GroupView>).groupId === groupId
          ? (value as GroupView)
          : null;
      },
      write: (owner, groupId, view) => writeRecord(owner, groupViewKey(groupId), view),
    },
    homeSnapshot: { read: readRecord, write: writeRecord, remove: removeRecord },
  };
}
