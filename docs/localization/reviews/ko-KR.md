# ko-KR native financial review

## Review state

- Locale: `ko-KR`
- Source locale: `en-US`
- Catalog snapshot: current working tree based on `4a99994bb8c8f9a0ae7b0bb6c3c52776c30e05d2`
- Web coverage: 1185/1185
- Mobile coverage: 444/444
- Current status: `draft`
- AI review: `in-progress` (2026-08-14)
- Required reviewer: native Korean speaker with trading/crypto product experience

Coverage and machine checks do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Automated checks completed

- ICU syntax, placeholders, rich-text tags and protected product/token names
- Locale terminology rules and ambiguous-copy context rules
- SEO copy exhaustiveness
- GNU gettext format validation for both catalogs
- Desktop and narrow Web visual review
- iOS language switching and perpetual-trade visual review

Visual evidence is stored under `.scratch/localization/ko-visual/`. The most representative artifacts are:

- `web-desktop-trade.png`
- `web-desktop-portfolio.png`
- `web-desktop-prediction.png`
- `web-desktop-vaults.png`
- `web-narrow-trade.png`
- `web-narrow-prediction-track-fixed.png`
- `mobile-preferences-ko.png`
- `mobile-trade-ko.png`

## Pre-review corrections

The repository audit corrected deterministic semantic errors before native review:

| English source | Corrected Korean | Reason |
|---|---|---|
| Buy / Long · Sell / Short | 매수 / 롱 · 매도 / 숏 | Preserve both spot and derivatives meanings. |
| Perp / Perps | 무기한 · 무기한 선물 | Avoid an unrelated homonym produced by machine translation. |
| Order book | 호가창 | Use the standard Korean exchange term, not the literal “order book.” |
| Open orders | 미체결 주문 | Describe orders awaiting execution, not an “open” UI action. |
| 24h high / low / volume | 24시간 고가 / 저가 / 거래량 | Use standard market-stat labels. |
| Gainers / Losers | 상승 종목 / 하락 종목 | Describe price direction, not people winning or losing. |
| Spot | 현물 | Use the standard market type. |
| Take profit / Stop loss | 익절 / 손절 | Use concise Korean trading-product terminology. |
| Preferences / Back | 설정 / 뒤로 | Use conventional mobile navigation labels. |
| Yes / No | 예 / 아니요 | Keep the prediction action explicit; narrow layouts were widened to avoid truncation. |
| Approve agent | API 지갑 승인 | State that the delegated API wallet is being authorized. |
| Approve tokens for trading | 거래용 토큰 승인 | Avoid the unnatural machine-generated particle order. |
| Take Market / Stop Market | 익절 시장가 / 손절 시장가 | These are trigger-order directions, not “take the market” or a halted market. |
| Export Private Key | 개인 키 내보내기 | “Export” is a UI action, not international shipment. |
| Reduce Only | 리듀스 온리 | Use the established derivatives-product label. |
| Position reversal risk | 증거금이 부족하면 포지션 반전에 실패할 수 있습니다… | Preserve cancellation, size-limit, slippage and no-guarantee semantics in a complete Korean sentence. |
| Embedded wallet role error | …API 지갑으로 사용되어 마스터 지갑 역할을 할 수 없습니다… | Restore the omitted wallet-role restriction and recovery actions. |
| Bridge failure after funds left | …아직 다시 출금하지 마세요. | Preserve the instruction not to initiate a duplicate withdrawal. |

The first AI review pass found systematic literal-machine-translation defects beyond isolated terminology. The review has expanded from high-risk copy into compact labels, ICU messages, order size and limit-price terminology, prediction shares and settlement, Vault/TWAP results, staking, and product tone. The locale remains `draft` until every active source message has been reviewed and the corrected catalogs pass the full gates again.

### AI review progress

- Completed the full risk-keyword pass for trading, permissions, wallet roles, deposits, withdrawals, bridge recovery, liquidation, settlement, and private-key copy.
- Completed the first general-catalog pass from symbols/numbers through the `Loading…` group, including account, order-close, confirmation, authentication, fee, funding, and compact-label copy.
- Rejected a proposed whole-catalog machine rewrite after sampling because it still confused API-wallet roles and prediction resolution and introduced formatting artifacts; none of that candidate output was written to the catalogs.
- Added Korean terminology and whitespace regression checks for the defects found during review.

Remaining before `ai-reviewed`: finish the general-catalog pass after `Loading…`, rerun extract/compile and all target-quality gates, then repeat the representative Web/Mobile visual pass.

Deterministic machine-translation failures are blocked by `scripts/i18n-target-quality.mjs` where an exact terminology rule is appropriate.

## Native reviewer checklist

Review against the English source, not another target locale.

### Trading and positions

- [ ] Buy/sell and long/short actions remain unambiguous in buttons, confirmations and success messages.
- [ ] Market, limit, trigger, reduce-only, TP/SL, leverage, margin and liquidation terms match Korean derivatives-product usage.
- [ ] Position-close messages distinguish order submission, fill and completed position reduction.
- [ ] Funding rate/payment wording is not confused with generic financing.
- [ ] Price labels distinguish mark, oracle, entry, limit, average fill and last traded price.

### Funds, wallets and permissions

- [ ] Deposit, withdrawal, transfer, bridge and network-fee wording describes the actual asset movement.
- [ ] `pUSD`, `USDC`, `HYPE`, protocol names, tickers, addresses and trading pairs remain unchanged.
- [ ] API wallet and builder-fee authorization text states the actual permission and fee basis without weakening it.
- [ ] Risk and failure messages are actionable and do not promise safety, settlement or arrival time beyond the English source.

### Prediction markets and vaults

- [ ] Prediction market, outcome, resolution, redeem/redeemable and approval wording is natural and financially precise.
- [ ] Market lifecycle wording is not confused with market-order position closing.
- [ ] Vault deposits, withdrawals, capacity and closed status are distinct from perpetual-position terminology.
- [ ] Upstream Gamma titles that fall back to English are recognized as external content, not missing PO translations.

### Product language and layout

- [ ] Tone is concise and professional; explanatory copy consistently uses natural Korean honorific style.
- [ ] Buttons and compact labels are natural Korean UI labels rather than literal English syntax.
- [ ] Korean spacing, particles, punctuation and placeholder placement read naturally.
- [ ] No materially clipped, overlapping or misleading text appears in the supplied Web and iOS evidence.

## Sign-off

Complete this only after reviewing both PO catalogs and the representative visual evidence.

- Reviewer name:
- Reviewer role/qualification:
- Reviewed commit:
- Review date (`YYYY-MM-DD`):
- Remaining accepted issues (or `none`):
- Decision: `approved` / `changes-requested`

After an `approved` decision, update `docs/localization/review-status.json` with the reviewer, reviewed commit and date, then advance the status according to `docs/localization/README.md`. Any later English `msgid` change invalidates approval for that message.
