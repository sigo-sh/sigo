// 群 DO 视图 → 线上群视图（SIG-31，从壳的 presentView / presentViewFor / noticesWithAppeals / termsAcceptedOf 搬来）。
// 拼四样 Worker 侧事实：自动群模板群规、自动群绑定市场、`@全体` / 处置能力、处置通知的申诉期限与状态。
// 群 DO 仍是成员 / 角色 / 封禁的权威（ADR-0279 §3），这里只读不判。
import type {
  AutoGroupTemplate,
  AutoGroupTemplateKind,
} from "../../../domain/group/autoGroupTemplate";
import { groupCapabilitiesOf } from "../../../domain/group/management/groupCapabilities";
import { groupNoticeAppealOf, type ContentAppeal } from "../../../domain/reports/dispositions";
import type { GroupNoticeView, GroupView } from "../../../domain/value-objects/groupProtocol";
import type { SocialStandingService } from "../../standing/socialStanding";
import { presentGroupView, type GroupAuthorityView } from "../groupAuthority";

export interface GroupViewPresenterPorts {
  /** 当前版本自动群模板（读不到由实现退回内置 v1，不上抛）。 */
  readonly templates: (kind: AutoGroupTemplateKind) => Promise<AutoGroupTemplate>;
  /** 自动群当前未关闭的绑定市场（SIGLA-2328）；自建群不调。 */
  readonly boundMarkets: (groupId: string) => Promise<readonly string[]>;
  /** 一批处置的申诉（没申诉的不出现）。 */
  readonly appeals: {
    findAppealsByDispositions(
      dispositionIds: readonly string[],
    ): Promise<readonly Pick<ContentAppeal, "dispositionId" | "status">[]>;
  };
  readonly standing: Pick<SocialStandingService, "termsAcceptedOf" | "operatorIdOf">;
}

export interface GroupViewPresenter {
  /** `viewerId` = null 是未登录访客；`nowMs` 判申诉是否过期。 */
  presentFor(view: GroupAuthorityView, viewerId: string | null, nowMs: number): Promise<GroupView>;
}

export function createGroupViewPresenter(ports: GroupViewPresenterPorts): GroupViewPresenter {
  /**
   * 社区规则同意（ADR-0282 §8）：未登录按已同意（访客不发言，不误弹同意页）。
   * 只读设置行（一次 SOCIAL_DB），不拉整份 standing（那会多一次 USER_DB 身份读）。
   */
  async function termsAcceptedOf(viewerId: string | null): Promise<boolean> {
    if (viewerId === null) return true;
    return ports.standing.termsAcceptedOf(viewerId);
  }

  /**
   * 处置通知带申诉期限与状态（SIGLA-2329）：截止 = 处置时刻 + 7 天；状态按本人对这条处置的申诉现查。
   * `dispositionId` = 群通知的 `noticeId`（SIGLA-2311 的对应关系）。
   */
  async function noticesWithAppeals(
    notices: readonly GroupNoticeView[],
    nowMs: number,
  ): Promise<readonly GroupNoticeView[]> {
    if (notices.length === 0) return notices;
    const appeals = new Map(
      (await ports.appeals.findAppealsByDispositions(notices.map((notice) => notice.noticeId))).map(
        (appeal) => [appeal.dispositionId, appeal],
      ),
    );
    const now = new Date(nowMs).toISOString();
    return notices.map((notice) => ({
      ...notice,
      ...groupNoticeAppealOf(notice, appeals.get(notice.noticeId) ?? null, now),
    }));
  }

  return {
    async presentFor(view, viewerId, nowMs) {
      // 逐个读（与搬迁前同序）：任一端口失败即整体失败，不留悬空的并发读。
      const termsAccepted = await termsAcceptedOf(viewerId);
      const template =
        view.autoTemplate === null ? null : await ports.templates(view.autoTemplate.kind);
      const operatorId = viewerId === null ? null : await ports.standing.operatorIdOf(viewerId);
      // 自动群的绑定市场（壳只给绑定资产的持仓发徽章）；自建群不查库。
      const boundMarkets = view.origin === "user" ? [] : await ports.boundMarkets(view.groupId);
      const notices = await noticesWithAppeals(view.notices ?? [], nowMs);
      const group = presentGroupView(view, template, termsAccepted);
      return {
        ...group,
        ...groupCapabilitiesOf({
          origin: group.origin,
          official: group.official,
          myRole: group.myRole,
          operatorId,
        }),
        boundMarkets,
        notices,
      };
    },
  };
}
