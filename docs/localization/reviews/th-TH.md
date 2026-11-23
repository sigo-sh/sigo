# th-TH native financial review

## Review state

- Locale: `th-TH`
- Source locale: `en-US`
- Catalog snapshot: current working tree
- Web coverage: `1185/1185` active messages translated
- Mobile coverage: `444/444` active messages translated
- Current status: `draft`
- Required reviewer: native Thai speaker with trading/crypto product experience

Coverage, automated checks and agent review do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Terminology baseline

| English source | Thai | Reason |
|---|---|---|
| Order / order book | คำสั่ง / สมุดคำสั่ง | Preserve exchange-order semantics; avoid retail-order or generic sequence meanings. |
| Fill / filled | การจับคู่คำสั่ง / จับคู่แล้ว | Describe execution, not physically filling a container. |
| Wallet / main wallet / API wallet | กระเป๋าเงิน / กระเป๋าเงินหลัก / กระเป๋าเงิน API | Keep custody and delegated-permission roles distinct. |
| Builder fee / filled notional | ค่าธรรมเนียม Builder / มูลค่าตามราคาที่จับคู่แล้ว | Preserve the fee basis and authorization boundary. |
| Buy / Long · Sell / Short | ซื้อ / Long · ขาย / Short | Preserve both spot and derivatives meanings. |
| Market close | ปิดสถานะที่ราคาตลาด | A market-price position close, not a market lifecycle event. |
| Margin / leverage / liquidation | มาร์จิ้น / เลเวอเรจ / การบังคับปิดสถานะ | Use established Thai derivatives terminology consistently. |
| Funding / Funding rate | Funding / อัตรา Funding | Avoid generic financing or fundraising meanings. |
| Mark price / oracle price | ราคามาร์ก / ราคา Oracle | Keep the two risk and price inputs distinct. |
| Prediction market / outcome | ตลาดคาดการณ์ / ผลลัพธ์ | Keep prediction lifecycle terms distinct from order actions. |
| Vault / Perps / Spot / Long / Short | Retain English | These are established product-surface terms and compact labels. |
| Deposit / withdrawal / transfer | ฝาก / ถอน / โอน | Use recognizable Thai fintech actions. |

## Automated and visual evidence

- Automated target-locale quality: coverage, ICU syntax, placeholders, rich-text tags, protected terms, Thai terminology expectations, foreign-script artifacts and SEO copy passed on `2026-08-14`.
- Web desktop review: Trade and Portfolio.
- Web narrow review: Prediction Markets and Vaults at `390 × 844`.
- iOS simulator review: Markets, Trade and Portfolio on iPhone 16 Pro.
- Locale persistence: `th-TH` verified after an App restart.
- External-content limitation: Polymarket Gamma accepts `th`, but live translation coverage is incomplete and descriptions may remain English; the client therefore preserves field-level English fallback.

Locale persistence was verified after an App restart. The visual review corrected confirmed translation and layout issues in trading, portfolio, prediction-market, Vault and staking terminology. The engineering review and screenshots are not native-language approval.

## Native reviewer checklist

Review against the English source, not another target locale. Use concise, neutral, professional Thai without gendered politeness particles.

### Trading and positions

- [ ] Buy/Sell and Long/Short actions remain unambiguous in buttons, confirmations and result messages.
- [ ] Market, Limit, Trigger, Post Only, Reduce Only, TP/SL, leverage, margin and liquidation match Thai derivatives-product usage.
- [ ] Position-close messages distinguish submission, execution and completed position reduction.
- [ ] Funding is not confused with generic financing, fundraising or account funds.
- [ ] Price labels distinguish mark, oracle, entry, limit, average execution and last traded price.

### Funds, wallets and permissions

- [ ] Deposit, withdrawal, transfer, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, networks, tickers, addresses and trading pairs remain unchanged.
- [ ] Main-wallet, API-wallet and Builder-fee authorization text states the actual permission and fee basis.
- [ ] Risk and failure messages do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and Vaults

- [ ] Market, outcome, resolution and redemption wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-price position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status remain distinct from perpetual-position terminology.
- [ ] Mixed Thai/English Gamma content is recognized as field-level upstream fallback, not a missing Lingui message.

### Product language and layout

- [ ] Copy is gender-neutral and contains no unnecessary `ครับ` or `ค่ะ`.
- [ ] Buttons use concise actions, while warnings retain every material condition and consequence.
- [ ] Protected product names and placeholders read naturally within each sentence.
- [ ] Thai line breaking does not clip, overlap or detach important numbers or actions.
- [ ] No materially misleading text appears in the supplied Web and iOS evidence.

## Sign-off

- Reviewer name:
- Reviewer role/qualification:
- Reviewed commit:
- Review date (`YYYY-MM-DD`):
- Remaining accepted issues (or `none`):
- Decision: `approved` / `changes-requested`

After an `approved` decision, update `docs/localization/review-status.json` with the reviewer, reviewed commit and date, then advance the status according to `docs/localization/README.md`. Any later English `msgid` change invalidates approval for that message.
