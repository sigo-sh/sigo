// 本人资料的标题展示规则（SIGLA-1633）：GitHub 式——有昵称 = 昵称主标题 + @用户名辅助行；
// 无昵称 = 只显示用户名，不重复。资料页（SIGLA-1631）与编辑预览共用这一份，避免两处漂移。
// 仅展示格式，不是领域规则：昵称的合法性 / 清空语义仍归 `@sigla/users` 的 displayNameViolation。
export interface ProfileHeading {
  /** 主标题：有昵称用昵称，否则用用户名。 */
  readonly title: string;
  /** 有昵称时才另起一行展示的用户名（不含 `@`）；无昵称时为 null，避免重复。 */
  readonly secondaryUsername: string | null;
}

export function profileHeading(user: {
  readonly username: string;
  readonly displayName: string | null;
}): ProfileHeading {
  return user.displayName === null
    ? { title: user.username, secondaryUsername: null }
    : { title: user.displayName, secondaryUsername: user.username };
}
