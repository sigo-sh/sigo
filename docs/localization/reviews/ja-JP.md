# ja-JP native financial review

## Review state

- Locale: `ja-JP`
- Source locale: `en-US`
- Catalog snapshot: current working tree based on `4a99994bb8c8f9a0ae7b0bb6c3c52776c30e05d2`
- Web coverage: 1184/1184
- Mobile coverage: 443/443
- Current status: `draft`
- Required reviewer: native Japanese speaker with trading/crypto product experience

Coverage and machine checks do not constitute native approval. Keep `docs/localization/review-status.json` at `draft` until the sign-off section is complete.

## Automated checks completed

- ICU syntax, placeholders, rich-text tags and protected product/token names
- Locale terminology rules and ambiguous-copy context rules
- SEO copy exhaustiveness
- GNU gettext format validation for both catalogs
- Desktop and narrow Web visual review
- iOS language switching, portfolio, markets and trade-screen visual review

Visual evidence is stored under `.scratch/localization/ja-visual/`. The most representative artifacts are:

- `web-desktop-trade-final.png`
- `web-desktop-portfolio-final.png`
- `web-desktop-prediction-loaded.png`
- `web-desktop-vaults.png`
- `web-narrow-trade.png`
- `web-narrow-prediction-fixed.png`
- `mobile-ja-markets-final.png`
- `mobile-ja-portfolio-final.png`
- `mobile-trade-final-3/2026-08-13_150719/日语 Trade 交易表单可见/takeScreenshot/01-trade-ja-jp.png`
- `mobile-switch-final/2026-08-13_150004/ja-mobile-switch/takeScreenshot/ja-preferences.png`

## Pre-review corrections

The repository audit corrected the following deterministic semantic issues before native review:

| English source | Corrected Japanese | Reason |
|---|---|---|
| Market close | 成行決済 | This closes a position at market; it does not mean that a market has ended. |
| Market close · {rounded}% | 成行決済 · {rounded}% | Preserve the position-close action and percentage. |
| Buy / Long | 買い／ロング | Preserve both spot and derivatives meanings. |
| Closed (vault status) | 閉鎖済み | This describes a closed vault, not a fully closed position. |
| Closed (vault deposit capacity) | 受付停止 | This means that new deposits are disabled. |
| Closed {size} {coin} @ {avgPx} | 平均価格{avgPx}で{size} {coin}を決済しました | Use a complete Japanese result sentence and make the average fill price explicit. |
| filled notional | 約定代金 | Builder fee is charged on filled notional, not submitted order value or account value. |
| Funding / Next funding | 資金調達料 / 次回の資金調達料 | Distinguish the derivatives funding payment from generic financing. |
| Last price | 直近価格 | Avoid the settlement/final-price implication of 最終価格. |
| Network fee | ネットワーク手数料 | Use the established Japanese crypto fee term. |

These high-risk mappings are also enforced by `scripts/i18n-target-quality.mjs` where a single exact translation is appropriate.

## Native reviewer checklist

Review against the English source, not another target locale.

### Trading and positions

- [ ] Buy/sell and long/short actions remain unambiguous in buttons, confirmations and success messages.
- [ ] Market, limit, trigger, reduce-only, TP/SL, leverage, margin and liquidation terms match Japanese derivatives-product usage.
- [ ] Position close messages distinguish order submission, fill and completed position reduction.
- [ ] Funding rate/payment wording does not read as corporate financing.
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

- [ ] Tone is concise and professional; explanatory copy consistently uses natural `です／ます` style.
- [ ] Buttons and compact labels are natural Japanese UI labels rather than literal English syntax.
- [ ] Japanese punctuation, spacing, counters and placeholder placement read naturally.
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
