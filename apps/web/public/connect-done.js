// 连接授权的「已完成」页（SIGLA-2393，ADR-0302）：bot 的 OAuth 回调把发起授权的 web 页跳到这里（发起页同 origin），新账号待确认时
// fragment 带完成码 `#c=<码>`。把它经同源 BroadcastChannel 交给发起页（只有同一浏览器、同一 origin 的页面收得到），抹掉地址栏里的码，
// 再尝试关窗（弹窗被授权页的 COOP 切离 opener 后关不掉，页面文案让所有者自己关）。频道名与消息形状同 `@sigla/bot` 的
// `CONNECT_DONE_CHANNEL` / `ConnectDoneMessage`。
(function () {
  var match = /(?:^|&)c=([A-Za-z0-9_-]{43})(?:&|$)/.exec(location.hash.slice(1));
  var code = match ? match[1] : null;
  if (location.hash) history.replaceState(null, "", location.pathname);
  if (typeof BroadcastChannel !== "undefined") {
    var channel = new BroadcastChannel("sigla-connect");
    channel.postMessage({ type: "sigla_connect_done", code: code });
    channel.close();
  }
  setTimeout(function () {
    window.close();
  }, 300);
})();
