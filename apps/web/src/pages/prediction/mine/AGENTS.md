# prediction/mine — 我的预测（`/prediction/mine`）

区块规则见 [`pages/prediction/AGENTS.md`](../AGENTS.md)。

内容：`MyPredictionsPage` + 三个 tab（Positions / Orders / History）+ ProfileHeader / SummaryCards / OtherAccountsNotice + 身份 hook；`withdraw/` = 提现弹窗（入口件 + body + 进度卡 + 报价摘要 + 关窗清理 hook）。

⚠️ **提现弹窗的落点与充值\*\*刻意不同\*\***（[ADR-0082](../../../../../../docs/adr/0082-prediction-withdraw-two-step-single-signature.md) 决策 15）：
判据是**扇入面数**——充值弹窗被 `mine/` + `detail/trading/` 两个面消费才上的根，**提现只有 mine 一个入口，
放根必红** ⇒ 它整个住 `mine/withdraw/`。两者共用的展示原语（`AssetCombobox` / `CoinDisc` /
`assetBrandColors` / `bridgePickerOptions`）因此**上提到区块根**——兄弟面禁互引不许 `mine/` 直接引
`deposit/`，上提是规则指定的唯一出路。
