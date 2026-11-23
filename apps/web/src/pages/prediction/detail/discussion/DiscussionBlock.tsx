import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import type {
  CommentStreamRef,
  HoldersColumnsRef,
  HoldersSettlement,
  OutcomeTokenIndex,
} from "@sigla/prediction";
import { cn } from "@sigla/uikit";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { ActivityTab, type ActivityScope } from "./ActivityTab";
import { formatCommentCount } from "./commentFormat";
import { CommentsTab } from "./CommentsTab";
import { HoldersTab } from "./HoldersTab";

/** 三个 tab 共用的选中态覆盖（同 `mine/MyPredictionsPage` 的既有写法，一处写全）。 */
const TAB_TRIGGER_CLASS =
  "data-[state=active]:!border-primary data-[state=active]:!text-foreground h-[46px] font-bold";

export interface DiscussionBlockProps {
  /** 当前 event 的完整 Activity 归属；路由 placeholder 期间为 null，立即关闭上一条订阅。 */
  readonly activityScope: ActivityScope | null;
  /** 评论流归属（投影给的，ADR-0088 D2）。 */
  readonly stream: CommentStreamRef;
  /** 该流的评论数；**0 / 缺失整个徽章不渲**（R-E2）。 */
  readonly commentCount: number;
  /** 持仓徽章的定侧映射表（同样来自投影，PRD R4 同一条判据）。 */
  readonly tokenIndex: OutcomeTokenIndex;
  /**
   * Top Holders 面的锚：看哪个 market 的哪两侧（`projectHoldersColumns(view, activeRow)`）。
   *
   * ⚠️ ADR-0088 D5 那句「换掉 `Coming soon` 即可、壳结构零重构」**只对结构成立**：本面要的锚是
   * **壳态**（`pickedRow ?? headline`），不在投影上 ⇒ 接口必须扩，两个详情页调用点各改一处。
   * 零重构 ≠ 零改动。
   */
  readonly holdersRef: HoldersColumnsRef;
  /** multi 面当前选中腿的名字；其余形态 `null`（见 `HoldersPanel`）。 */
  readonly holdersLegLabel: string | null;
  /** 该腿裁决了没（`projectHoldersSettlement`）——决定注解 / 赢家 ✓ / 空列口径三处装饰。 */
  readonly holdersSettlement: HoldersSettlement;
}

/**
 * DiscussionBlock — 详情页主列内的 Discussion 块（ADR-0088 D5 / PRD R-E1，稿 `PDDiscussion`）。
 *
 * 三 tab 全渲：Comments / Top Holders 保持既有接线，Activity 按当前 event id 取公开 REST offset 分页。
 * 访客无需登录；不新增路由或第一方 server 依赖。
 *
 * 位置照稿：主列内、outcomes 之下 / Rules 卡之上（R-A4）。**不设 min-h**——Load more 与 WS 顶插
 * 会把 Rules 卡往下推，PRD R5 显式接受（ADR-0065 A-15 的布局教条管的是固定顶栏跨面不跳，
 * 不是「页面内容不许增长」）。
 */
export function DiscussionBlock({
  activityScope,
  stream,
  commentCount,
  tokenIndex,
  holdersRef,
  holdersLegLabel,
  holdersSettlement,
}: DiscussionBlockProps): ReactElement {
  return (
    <section className="bg-card rounded-container flex flex-col px-[18px] pt-1 pb-[18px]">
      <Tabs defaultValue="comments" className="gap-4">
        <TabsList
          variant="trade"
          className="border-border h-auto justify-start gap-6 border-b px-0"
        >
          <TabsTrigger value="comments" className={cn(TAB_TRIGGER_CLASS, "gap-1.5")}>
            <Trans>Comments</Trans>
            {/* 计数是 parent 实体自己的 `commentCount`（不是列表长度——两者实测双向漂移，S2）。 */}
            {commentCount > 0 && (
              <span className="text-muted-foreground text-caption font-mono font-semibold">
                {formatCommentCount(commentCount)}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="holders" className={TAB_TRIGGER_CLASS}>
            <Trans>Top Holders</Trans>
          </TabsTrigger>
          <TabsTrigger value="activity" className={TAB_TRIGGER_CLASS}>
            <Trans>Activity</Trans>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="comments" className="m-0 p-0">
          <CommentsTab stream={stream} tokenIndex={tokenIndex} />
        </TabsContent>
        <TabsContent value="holders" className="m-0 p-0">
          <HoldersTab
            columnsRef={holdersRef}
            legLabel={holdersLegLabel}
            settlement={holdersSettlement}
          />
        </TabsContent>
        <TabsContent value="activity" className="m-0 p-0">
          <ActivityTab scope={activityScope} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
