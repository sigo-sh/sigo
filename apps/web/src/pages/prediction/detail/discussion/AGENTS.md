# prediction/detail/discussion — Discussion 块

区块规则见 [`pages/prediction/AGENTS.md`](../../AGENTS.md)；详情面其余件见 [`detail/AGENTS.md`](../AGENTS.md)。

```
├── discussion/            # Discussion 块 11 文件 + 5 份 colocate 测试（ADR-0088 只读镜像评论流
│                          #   + ADR-0065 A-20 持仓榜 + ADR-0090 event-scoped Activity）：
│                          #   DiscussionBlock（三 tab 壳；Activity 收当前 event id + slug）
│                          #   + ActivityTab（`useEventTrades` RTDS buffer-before-snapshot + REST offset
│                          #     分页与 transaction-group 对账接线；断线 gap recovery 归 #73）
│                          #   + ActivityPanel / ActivityFilters / ActivityPagination（**纯件**：参与者 /
│                          #     Bought|Sold / shares / outcome / market / price / USD / 相对时间 + profile /
│                          #     PolygonScan 安全外链；单/多 market + 固定金额档筛选；sentinel 自动续拉；
│                          #     loading / empty / filtered-empty / error / 到底 + 真 Retry；同 transaction 多行全留；
│                          #     仅 socket open + REST 成功 + identity 无风险时诚实渲染 Live）
│                          #   + CommentsTab（取数接线：`useComments` + 两个旋钮的组件态）
│                          #   + CommentsPanel（**纯件**——四态 / 筛选排序 / 分页 / 新评论细条全在
│                          #     这一层判，T8 十条夹具打的就是它）+ CommentThreadItem + commentFormat
│                          #   + HoldersTab（取数接线：`useTopHolders`，**不加 `forceMount`**
│                          #     ⇒ 没点开就没有这一发请求，是结构性的不是传 `enabled`；面板挂
│                          #     `key={conditionId}` ⇒ 换盘/换腿 `Show more` 展开态归零）
│                          #   + HoldersPanel（**纯件**：两列 × 折叠 `HOLDER_ROWS_COLLAPSED`(10) 行，
│                          #     一发拉 `HOLDER_FETCH_LIMIT`(50)，面板级单颗 `Show more` 展到各自
│                          #     尽头后消失（不可折回、不印总数、两列不等长不对齐不补位）——**两个
│                          #     常量都从 `.` 门来，壳不写第三个字面量**；
│                          #     🔴 列 tone 走 `sideIndex` 不按 label 猜色；🔴 名字格
│                          #     单行 `truncate` **不是** comments 那条 `break-all`——定高表格行
│                          #     与多行气泡是两套口径；🔴 四态里**空是列级、失败是面板级**
│                          #     ——「一列空一列有」是结束后 updown 面的常态，面板级空态会吞掉它；
│                          #     失败判据是**裸 `isError`**，不抄 comments 那条 `&& 列表为空`
│                          #     （那是 120s 轮询 + 增量拼接才需要的复合判据）；头像手写
│                          #     `<img onError>` 兜首字母色块，**禁 Radix `Avatar`**——jsdom 恒绿；
│                          #     结束态只加**三处装饰**（面板级注解 / 赢家列头 ✓ / 空列换「未赎回」
│                          #     口径），榜照渲不淡化不禁用——衰减快照是真数据。🔴 结算判据吃
│                          #     `projectHoldersSettlement`（只认 Gamma `closed`），与**同页侧栏**
│                          #     那条窗口判据**刻意不统一**：本面晚约 4 分钟是对的（赎回的前提是
│                          #     链上裁决），别当 bug 修）
│                          #   🔴 **零写路**（composer / `…` 菜单 / `Reply` / 赞按钮整块不渲，
│                          #     不是禁用——禁用控件宣称「这里本该能用」），也不外链官网；
│                          #     持仓榜同口径：名字/头像不可点、不外链 polymarket.com
```

> 加了新文件就同步更新这张表——它是本面「新文件落哪」的判据本身。
