# 官方 testnet 前端 bundle 摘录（2026-10-08 抓取 https://app.hyperliquid-testnet.xyz/portfolio）

## Portfolio-zrbrA3Gw.js — 摘要卡 Total Equity 组装

```js
if(Q){let e=oe?.marginSummary.accountValue??0,n=m.perpDexStates[0]?.totalVaultEquity??0,i=ie(b,x,O),a=ee(Q.pnlHistory)-(Q.pnlHistory[0]?.[1]??0),o=E.variant===`master`&&T?T.undelegated+T.delegated+T.totalPendingWithdrawal:0,s=ae(ge,x,O),l=j?.totalSupplied??0,u=Pe({totalVaultEquity:n,spotEquity:i,stakingValue:o*s,perpAccountValue:e,earnEquity:l,abstraction:P

function Pe({totalVaultEquity:e,spotEquity:t,stakingValue:n,perpAccountValue:r,earnEquity:i,abstraction:a}){let o=e+t+n;switch(a){case`portfolioMargin`:return o;case`unifiedAccount`:return o+i;default:return o+r+i}}var Fe=`month`,Ie=`hyperliqu
```

import 映射：`ge` = config chunk 的 `ql`（本地名 `dg`），`ae` = `Zl`（本地名 `Eg`），`T` = provideDelegations chunk 的 `delegatorSummary`。

## config-B9nbF9py.js — HYPE 价

```js
dg=Vn(`HYPE`)
function Eg(e,t,n){return Dg(e,t,n).usdcMarkPx}function Dg(e,t,n){if(e==null)return{usdcMarkPx:0,quoteMarkPx:0};if(e===ug)return{usdcMarkPx:1,quoteMarkPx:1};let r=kg(e,n);if(!r)return{usdcMarkPx:0,quoteMarkPx:0};let i=t[r.spotCoin];if(!i)return{usdcMarkPx:0,quoteMarkPx:0};if(r.quoteTokenName===ug)return{usdcMarkPx:i.markPx,quoteMarkPx:i.markPx};if(!n)return{usdcMarkPx:0,quoteMarkPx:i.markPx};l
```
