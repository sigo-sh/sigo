// 线程里确认卡的答复状态（整条线程一个答复 mutation，按审批 id 认卡）：BotThread 持有，统一消息行与各卡读。

/** 线程里确认卡的答复在途 / 失败（整条线程只有一个答复 mutation，按审批 id 认卡）。 */
export interface ProposalAnswering {
  readonly approvalId: string | null;
  readonly approved: boolean;
  readonly errorFor: string | null;
  readonly error: string | null;
  /**
   * `fields` = 对外写卡上改过的字段（SIGLA-2394）；`autoOwn` = 批准并让此 bot 自动执行（SIGLA-2395）；`catalogDescription` = 自写 skill 卡上补的
   * 目录描述（SIGLA-2490）。
   */
  readonly onAnswer: (
    approvalId: string,
    approved: boolean,
    fields?: Readonly<Record<string, unknown>>,
    autoOwn?: boolean,
    /** bot 自写 skill 卡上补的目录描述（SIGLA-2490）。 */
    catalogDescription?: string,
  ) => void;
}
