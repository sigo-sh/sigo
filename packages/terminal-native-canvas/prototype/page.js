// 原型页面脚本（普通脚本，不经构建）：报窗格矩形、切浮层、记录拖拽经过终端区域时网页能不能收到事件。
const bridge = window.nativeCanvasPrototype;
const layer = new URLSearchParams(location.search).get("layer") ?? "above";
document.documentElement.classList.toggle("below", layer === "below");
// 截层级证据用：?open=menu,popover 启动即打开网页菜单 / 浮层，不必注入点击。
for (const id of (new URLSearchParams(location.search).get("open") ?? "").split(",")) {
  if (id === "menu" || id === "popover") document.getElementById(id).removeAttribute("hidden");
}
const pane = document.getElementById("pane");

function report() {
  const rect = pane.getBoundingClientRect();
  bridge.reportPane({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
}
new ResizeObserver(report).observe(pane);
report();

document.getElementById("menu-button").addEventListener("click", () => {
  document.getElementById("menu").toggleAttribute("hidden");
});
document.getElementById("popover-button").addEventListener("click", () => {
  document.getElementById("popover").toggleAttribute("hidden");
});
document.getElementById("chip").addEventListener("dragstart", (event) => {
  event.dataTransfer.setData("text/plain", "echo dropped");
});
let overs = 0;
pane.addEventListener("dragover", (event) => {
  event.preventDefault();
  overs += 1;
});
pane.addEventListener("drop", (event) => {
  event.preventDefault();
  bridge.note(
    `drop 到终端区域：网页收到 drop，dragover ${overs} 次，数据 ${event.dataTransfer.getData("text/plain")}`,
  );
  overs = 0;
});
// 挖洞模式下点击落在网页上，由页面把键盘焦点交给原生画布。
pane.addEventListener("mousedown", () => bridge.focusTerminal());
