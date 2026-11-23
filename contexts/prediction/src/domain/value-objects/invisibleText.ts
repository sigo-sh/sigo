/**
 * invisibleText — 剥不可见字符（零宽 / 双向控制 / 软连字符）后 trim。
 *
 * **不是洁癖**：实测置顶评论正文里塞满零宽空格（刷赞 / 绕去重用），官网自己也在展示名与正文两处
 * 专门剥（findings/01 §8.4）。不剥的失败形态是「一条看起来有内容、渲出来一片空白的评论」，以及
 * 「一个用零宽字符伪装成非空的展示名」。
 *
 * 收的是**不可见**字符，**不动可见空白**（普通空格 / 换行照留给壳排版）。React-free（domain 铁律）。
 */

/**
 * 软连字符 · 阿拉伯字母标记 · 蒙古元音分隔符 · 零宽空格/非连接符与双向标记 · 双向嵌入控制 ·
 * word joiner 与不可见数学运算符 · 弃用格式字符 · BOM。**用转义写，别贴字面量**——贴进来的字符
 * 在编辑器里看不见，改动时无从核对。
 *
 * 🔴 **`\u200D`（ZWJ）刻意不在表里**：它是**功能字符**不是隐形垃圾——emoji 序列（🏳️‍🌈 / 👨‍👩‍👧）
 * 全靠它拼，剥了正文里的家庭 emoji 会当场散成三个人。实测到的刷赞手法用的是 `\u200B`（ZWSP）。
 * 行/段分隔符（`\u2028`/`\u2029`）同样不收：`trim()` 已经吃掉首尾的，中间的是排版信息。
 */
const INVISIBLE_CHARS =
  /[\u00AD\u061C\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u206A-\u206F\uFEFF]/g;

/** 剥不可见字符 + trim；缺省输入回落空串（调用方据「是否空串」分档，不必再判 null）。 */
export function stripInvisible(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return value.replace(INVISIBLE_CHARS, "").trim();
}
