export function buildChartStudyHostScript(): string {
  return `
  // RN 只传 runtime catalog 中的名称；host 以 createStudy 返回的 entity id 作为唯一激活凭据。
  var activeStudies = {};
  // 副图 pane 高度归一：TV 新建副图时按等分抢主图高度，两三个副图就把蜡烛区挤扁。
  // 稿里蜡烛占绝对主导、成交量只是底部一条窄带（约总高 18%），故单条副图钉 20%；
  // 副图变多时改吃 45% 的**总预算**均分——按固定比例逐条钉会随数量线性蚕食主图，
  // 四条全开时主图反而比不归一还扁。单条另有 40px 地板，免得多开几条后谁都看不清。
  var SUB_PANE_RATIO = 0.2;
  var SUB_PANE_BUDGET = 0.45;
  var MIN_SUB_PANE_PX = 40;
  function normalizePanes(){
    try {
      var panes = chartWidget.activeChart().getPanes();
      var subPanes = [];
      var total = 0;
      for (var i = 0; i < panes.length; i++) {
        total += panes[i].getHeight();
        if (!panes[i].hasMainSeries()) subPanes.push(panes[i]);
      }
      if (subPanes.length === 0) return;
      var share = Math.min(total * SUB_PANE_RATIO, (total * SUB_PANE_BUDGET) / subPanes.length);
      var subHeight = Math.max(MIN_SUB_PANE_PX, Math.round(share));
      for (var j = 0; j < subPanes.length; j++) subPanes[j].setHeight(subHeight);
    } catch (error) {}
  }
  window.__manageStudy = function(request){
    if (!chartWidget || !request || typeof request.name !== "string" || typeof request.requestId !== "string") return;
    var chart = chartWidget.activeChart();
    if (request.type === "add") {
      if (activeStudies[request.name] != null) {
        post("TV", "study-add-failed", { requestId: request.requestId, name: request.name, error: "Study already exists" });
        return;
      }
      try {
        chart.createStudy(request.name, request.forceOverlay === true, false).then(function(id){
          if (id == null) {
            post("TV", "study-add-failed", { requestId: request.requestId, name: request.name, error: "TradingView did not create the study" });
            return;
          }
          // 量柱涨跌色跟蜡烛同源：新建的 Volume 也要吃当前配色档（studies_overrides 只管构造后新建的默认值，
          // 主题切换后新建的实例需要显式覆盖）。
          if (request.name === "Volume") {
            try { chart.getStudyById(id).applyOverrides(volumeIndicatorOverrides); } catch (error) {}
          }
          activeStudies[request.name] = id;
          normalizePanes();
          post("TV", "study-added", { requestId: request.requestId, name: request.name, entityId: id });
        }).catch(function(error){
          post("TV", "study-add-failed", { requestId: request.requestId, name: request.name, error: errorText(error) });
        });
      } catch (error) {
        post("TV", "study-add-failed", { requestId: request.requestId, name: request.name, error: errorText(error) });
      }
      return;
    }
    if (request.type !== "remove" || activeStudies[request.name] !== request.entityId) {
      post("TV", "study-remove-failed", { requestId: request.requestId, name: request.name, entityId: String(request.entityId || ""), error: "Study entity is no longer active" });
      return;
    }
    try {
      chart.removeEntity(request.entityId);
      delete activeStudies[request.name];
      normalizePanes();
      post("TV", "study-removed", { requestId: request.requestId, name: request.name, entityId: request.entityId });
    } catch (error) {
      post("TV", "study-remove-failed", { requestId: request.requestId, name: request.name, entityId: request.entityId, error: errorText(error) });
    }
  };`;
}
