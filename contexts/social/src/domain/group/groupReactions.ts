// 群表情沿用私信的表情取值与规范化（PRD §D：1–64 字符、同一组快捷表情）。
// 这里只是给群聊一个自己的名字，取值与规范化仍是那一份实现（两壳的群页直接消费 `GROUP_QUICK_REACTIONS`）。
export {
  DM_QUICK_REACTIONS as GROUP_QUICK_REACTIONS,
  DM_REACTION_MAX_LENGTH as GROUP_REACTION_MAX_LENGTH,
  normalizeDmReactionEmoji as normalizeGroupReactionEmoji,
} from "../dm/messageActions";
