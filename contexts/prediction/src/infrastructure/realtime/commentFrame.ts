/**
 * commentFrame — Polymarket **评论频道** WS 帧的防腐解码（ADR-0088 D6；findings/01 §7 + §8.5）。
 *
 * 把一条入站消息归一化成 `CommentFrame`——**纯提取、零算术**（`÷1e6` 的 BigNumber 折算归 ACL
 * `mapComment`，形态照 `cryptoPriceFrame` × `projectUnderlyingPricePoint`）。
 *
 * 🔴 **这个频道文档零记载**（`docs.polymarket.com` 的 WSS 页面只有 `market`/`sports`/`user`/RFQ/perps），
 * 全部形状靠实测 + 官网 chunk 取证 ⇒ **每个字段都当可能缺**：`comment_created` 实测收得到、
 * `comment_removed` **蹲 3 分钟一次都没撞上**（S2）⇒ 它的 payload 形状**没有一手证据**，
 * 这里按「对象带 id / 裸 id 串」两种都认写，而不是赌某一种。
 *
 * 出口是**线格式 `CommentDto`**（不是 domain entity）：让 WS 与 HTTP 两条路在 `mapComment` 处汇合，
 * 折算/兜底链只有一份实现。
 *
 * 🔴 **`likeCount` 恒 0，且这是语义不是偷懒**：`comment_created` 是评论**诞生**那一刻的帧，此刻不可能
 * 有人赞过它；而 `reaction_*` 两种帧 v1 明确不吃（票 08 D8）。**上游那套「按 `proxyWallet` 去重」的
 * 口径只在 BFF 有一份**（ADR-0088 D4），这里绝不抄第二份。
 * ⚠️ 后果要说全：`useComments` 的去重是**首现胜**（R-D7）⇒ 缓冲区那份**不会**被随后取回的服务端
 * 副本顶掉，这条的赞数在**换档 / `applyPending()` / 重新挂载**之前一直是 0。v1 明确接受
 * （赞数不影响可读性，而换成「服务端胜」会让顶插的那条在下一次取数时跳位）。
 *
 * React-free（infrastructure 铁律）。
 */
import type {
  CommentDto,
  CommentMediaDto,
  CommentPositionDto,
  CommentProfileDto,
} from "../gamma/map/commentDto";

/**
 * 我们吃的两种帧（`reaction_created` / `reaction_removed` **v1 忽略**，解码成 `null`）。
 *
 * `removed` 只带 id：删除是「把这条从列表里摘掉」，不需要正文。
 */
export type CommentFrame =
  | { readonly kind: "created"; readonly comment: CommentDto }
  | { readonly kind: "removed"; readonly id: string };

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

/**
 * **id 类字段**（评论 id / 父评论 id）：实测是串，但同频道别的帧上同类字段是数字
 * （`reaction_created` 的 `commentID: 3201650`、信封的 `parentEntityID: 10684`）⇒ 两种都收。
 * ⚠️ **只给 id 用**——量值走 `decodePositions` 里那条严格分支（精度）。
 */
function asId(value: unknown): string | null {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asNullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

function asNullableBoolean(value: unknown): boolean | null | undefined {
  if (value === null) return null;
  return typeof value === "boolean" ? value : undefined;
}

/**
 * 取事件名。2026-08-05 实测线上是**裸 `comment_created`**，但 findings/01 §7 的记录里写成
 * `comments/comment_created` ⇒ 带 topic 前缀的写法**也认**（一行的成本，换掉一种「解码恒 null、
 * 评论区静默不再更新」的失败形态）。
 */
function frameType(value: unknown): string | null {
  if (typeof value !== "string" || value === "") return null;
  const slash = value.lastIndexOf("/");
  return slash === -1 ? value : value.slice(slash + 1);
}

function decodeMedia(raw: unknown): readonly CommentMediaDto[] | null | undefined {
  if (raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  const media: CommentMediaDto[] = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const url = typeof item["url"] === "string" ? item["url"] : null;
    if (url === null || url === "") continue;
    const altText = asNullableString(item["altText"]);
    media.push({ url, ...(altText !== undefined ? { altText } : {}) });
  }
  return media;
}

/**
 * 持仓两字段都要在（`positionSize` 缺了这条持仓就没法算份额）⇒ 缺一即丢该条，不丢整帧。
 *
 * 🔴 **这两个字段只收字符串，数字一律丢**（与上面 `asId` 的宽松相反）：
 * `positionSize` 是喂给 `safeBN(...).shiftedBy(-6)` 的**金融量**，`tokenId` 是 77 位十进制大整数——
 * 两者一旦以 JSON number 形态到达，精度在 `JSON.parse` 那一步就已经没了，`String(1e21)` 还会产出
 * `"1e+21"`。收下等于把损坏的份额画成徽章，丢掉只是少一个徽章。
 */
function decodePositions(raw: unknown): readonly CommentPositionDto[] | null | undefined {
  if (raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  const positions: CommentPositionDto[] = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const tokenId = item["tokenId"];
    const positionSize = item["positionSize"];
    if (typeof tokenId !== "string" || tokenId === "") continue;
    if (typeof positionSize !== "string" || positionSize === "") continue;
    positions.push({ tokenId, positionSize });
  }
  return positions;
}

function decodeProfile(raw: unknown): CommentProfileDto | null | undefined {
  if (raw === null) return null;
  if (!isObject(raw)) return undefined;
  const name = asNullableString(raw["name"]);
  const pseudonym = asNullableString(raw["pseudonym"]);
  const displayUsernamePublic = asNullableBoolean(raw["displayUsernamePublic"]);
  const proxyWallet = asNullableString(raw["proxyWallet"]);
  const profileImage = asNullableString(raw["profileImage"]);
  const positions = decodePositions(raw["positions"]);
  return {
    ...(name !== undefined ? { name } : {}),
    ...(pseudonym !== undefined ? { pseudonym } : {}),
    ...(displayUsernamePublic !== undefined ? { displayUsernamePublic } : {}),
    ...(proxyWallet !== undefined ? { proxyWallet } : {}),
    ...(profileImage !== undefined ? { profileImage } : {}),
    ...(positions !== undefined ? { positions } : {}),
  };
}

/**
 * 一条评论对象 → 线格式。**`id` 与 `createdAt` 是硬要求**（前者是 identity、后者是列表唯一的时间轴），
 * 缺任一即整帧丢弃——半条评论渲出来是个没有时间的幽灵行。其余字段缺了都有既定的降级路径。
 */
function decodeComment(raw: unknown): CommentDto | null {
  if (!isObject(raw)) return null;
  const id = asId(raw["id"]);
  const createdAt = typeof raw["createdAt"] === "string" ? raw["createdAt"] : null;
  if (id === null || createdAt === null || createdAt === "") return null;

  const parentCommentID = asId(raw["parentCommentID"]);
  const body = asNullableString(raw["body"]);
  const media = decodeMedia(raw["media"]);
  const profile = decodeProfile(raw["profile"]);
  return {
    id,
    createdAt,
    // 🔴 恒 0——见文件头（新生评论没人赞过，且去重口径只在 BFF 有一份）。
    likeCount: 0,
    ...(raw["parentCommentID"] !== undefined ? { parentCommentID: parentCommentID ?? null } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(media !== undefined ? { media } : {}),
    ...(profile !== undefined ? { profile } : {}),
  };
}

/**
 * 入站消息（**已 JSON.parse 的值**）→ 一帧；非我们吃的类型 / malformed → `null`。
 *
 * 信封实测 `{connection_id, topic, type, timestamp, payload}`。判据只看 **`type`**：
 * `topic` 在本仓已被咬过一次（RTDS 回填帧的 topic 与订阅时用的名字不同，ADR-0065 A-9.4），
 * 而每条 socket 只订一个 topic ⇒ 按 topic 过滤零收益、却多一种静默丢帧的可能。
 *
 * ⚠️ 调用方须先挡掉空帧与非 JSON（连接建立后服务端先发一条空 ack 帧）——`CommentTransport` 负责那层。
 */
export function decodeCommentMessage(payload: unknown): CommentFrame | null {
  if (!isObject(payload)) return null;
  const type = frameType(payload["type"]);
  if (type === null) return null;
  const body = payload["payload"];

  if (type === "comment_created") {
    const comment = decodeComment(body);
    return comment === null ? null : { kind: "created", comment };
  }
  if (type === "comment_removed") {
    // 🔴 形状无一手证据（3 分钟蹲点没撞上）⇒ 对象带 id、裸 id 串两种都认。
    const id = isObject(body) ? asId(body["id"]) : asId(body);
    return id === null ? null : { kind: "removed", id };
  }
  // `reaction_created` / `reaction_removed` 与任何将来新增的类型：v1 一律不吃。
  return null;
}
