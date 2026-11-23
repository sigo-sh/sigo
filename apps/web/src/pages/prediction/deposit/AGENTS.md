# prediction/deposit — 充值弹窗的私有内部件（不是路由面）

区块规则见 [`pages/prediction/AGENTS.md`](../AGENTS.md)。

⚠️ **一处例外**：`deposit/` **不是路由面**（充值整页已随 [ADR-0081](../../../../../../docs/adr/0081-prediction-deposit-dialog-not-page.md) 删除，改为弹窗）——
它是区块根件 `PredictionDepositDialog.tsx` 的**私有内部件目录**。**区块根件引任意后代是规则明文放行的**
（`no-sibling-face-import` 源码：「文件直接在区块根 → 它没有『面』，引任何后代都合法」）。
落点是两道机器闸夹出来的：兄弟面禁互引不许 `mine/`/`detail/` 引 `deposit/`，`arch:dir-shape` 又要求区块根件
有 ≥2 个面消费者 ⇒ 入口件上根、内部件下沉。

内容：`DepositDialogBody`（全部数据 hook 的落点）+ 地址面板 / details / 进度卡。
