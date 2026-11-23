/**
 * OHLC 读数行的 WebView 侧观察器（SIGLA-545）——与 study-bridge / drawing-bridge 同构：
 * 本文件只产出注入 host document 的 vanilla 脚本，RN 侧不引用其中任何符号。
 *
 * 只回传 crosshair 的**时间坐标**，不回传 OHLCV：TradingView 的 bar 是 `number`，
 * 而 HL candle 的 OHLCV 是字符串，绕 TV 一圈再格式化会丢精度；RN 侧本就持有
 * candle 原文（NativeCandleBridge 是它们的必经之路），按时间取用即可。
 *
 * 零 bar / 未就绪态天然安全：全程不碰 `bars()` / `getSeries()`（SIGLA-82 崩页那条路径）。
 */

/** crosshair 事件按像素触发；节流窗口（ms）压住 RN bridge 的消息量，尾帧必发。 */
const CROSSHAIR_THROTTLE_MS = 60;

export function buildChartReadoutHostScript(): string {
  return `
  var crosshairLastSent;
  var crosshairPendingTime = null;
  var crosshairHasPending = false;
  var crosshairTimer = null;
  function sendCrosshair(time){
    if (crosshairLastSent === time) return;
    crosshairLastSent = time;
    post("TV", "chart-crosshair", { time: time });
  }
  function scheduleCrosshairFlush(){
    crosshairTimer = setTimeout(function(){
      crosshairTimer = null;
      if (!crosshairHasPending) return;
      crosshairHasPending = false;
      sendCrosshair(crosshairPendingTime);
      scheduleCrosshairFlush();
    }, ${String(CROSSHAIR_THROTTLE_MS)});
  }
  // 首帧立即发（读数不等节流窗口），窗口内的后续帧压成一条尾帧——
  // 松手信号也走同一条队列，免得排队中的 scrub 时间盖在「回落最新」之后。
  function postCrosshair(time){
    if (crosshairTimer === null) { sendCrosshair(time); scheduleCrosshairFlush(); return; }
    crosshairPendingTime = time;
    crosshairHasPending = true;
  }
  function installReadoutObservers(widget, chart) {
    chart.crossHairMoved().subscribe(null, function(params){
      // 十字线离场时这条事件的 time 不是有限数——把它也当「回落最新」的信号，
      // 别只当噪声丢掉：mouse_up 在触摸被父级 ScrollView 抢走（touchcancel）时不会发，
      // 只认 mouse_up 会把读数永久钉在某根历史 bar 上。
      if (!params || typeof params.time !== "number" || !isFinite(params.time)) {
        postCrosshair(null);
        return;
      }
      postCrosshair(params.time);
    });
    // 触屏 long-press 拖动正常结束落在 mouse_up 上（drawing-bridge 同源）。
    widget.subscribe("mouse_up", function(){ postCrosshair(null); });
  };
  `;
}
