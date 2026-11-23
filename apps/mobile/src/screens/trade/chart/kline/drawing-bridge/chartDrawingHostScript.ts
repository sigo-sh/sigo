export function buildChartDrawingHostScript(): string {
  return `
  var selectedUserDrawingId = null;
  var userDrawingIds = {};
  function isSavableDrawing(chart, entityId) {
    if (userDrawingIds[String(entityId)] === true) return true;
    try {
      return chart.getShapeById(entityId).isSavingEnabled() !== false;
    } catch (error) {
      // 已移除 drawing 只会留下 null tombstone，不能重新进入完整快照。
      return false;
    }
  }
  function serializedUserDrawings(chart) {
    var state = chart.getLineToolsState();
    var sources = state.sources === null ? null : [];
    var savedGroupIds = {};
    if (state.sources !== null) {
      state.sources.forEach(function(value, entityId) {
        if (!isSavableDrawing(chart, entityId)) return;
        sources.push([String(entityId), value]);
        if (value && typeof value.groupId === "string") savedGroupIds[value.groupId] = true;
      });
    }
    var groups = [];
    state.groups.forEach(function(value, groupId) {
      if (savedGroupIds[String(groupId)] === true) groups.push([String(groupId), value]);
    });
    var serialized = { sources: sources, groups: groups };
    if (typeof state.symbol === "string") serialized.symbol = state.symbol;
    return serialized;
  }
  function removableUserDrawingIds(chart) {
    return chart.getAllShapes().filter(function(shape) {
      return isSavableDrawing(chart, shape.id);
    }).map(function(shape) { return shape.id; });
  }
  function runtimeRegisteredUserDrawingIds(chart) {
    return chart.getAllShapes().filter(function(shape) {
      return userDrawingIds[String(shape.id)] === true;
    }).map(function(shape) { return shape.id; });
  }
  function enableUserDrawingSaving(chart, entityId) {
    try {
      chart.getShapeById(entityId).setSavingEnabled(true);
    } catch (error) {
      console.warn("Unable to enable drawing persistence for " + String(entityId) + ": " + errorText(error));
    }
  }
  function enableRegisteredUserDrawings(chart) {
    var registeredIds = runtimeRegisteredUserDrawingIds(chart);
    for (var i = 0; i < registeredIds.length; i += 1) {
      enableUserDrawingSaving(chart, registeredIds[i]);
    }
  }
  function selectedUserDrawingIds(chart) {
    if (chart.selection().isEmpty()) {
      selectedUserDrawingId = null;
      return [];
    }
    if (selectedUserDrawingId !== null && isSavableDrawing(chart, selectedUserDrawingId)) {
      return [selectedUserDrawingId];
    }
    var selectedSources = chart.selection().allSources();
    var selectedIds = {};
    selectedSources.forEach(function(entityId) { selectedIds[String(entityId)] = true; });
    var removableIds = removableUserDrawingIds(chart);
    var matchingIds = removableIds.filter(function(entityId) {
      return selectedIds[String(entityId)] === true;
    });
    if (matchingIds.length > 0) return matchingIds;
    // v27 WebView 对恢复线的触屏 allSources 回调不稳定；只允许 registry 内唯一用户线兜底。
    var registeredIds = runtimeRegisteredUserDrawingIds(chart);
    return registeredIds.length === 1 ? registeredIds : [];
  }
  function postDrawingSelection(chart) {
    post("TV", "drawing-selection", { selectedCount: selectedUserDrawingIds(chart).length });
  }
  function hasPendingUserDrawingState(chart) {
    var state = chart.getLineToolsState();
    var hasPendingState = false;
    if (state.sources === null) return false;
    state.sources.forEach(function(value, entityId) {
      if (value === null && isSavableDrawing(chart, entityId)) hasPendingState = true;
    });
    return hasPendingState;
  }
  function postDrawingState(chart, reason, attempt) {
    try {
      enableRegisteredUserDrawings(chart);
      var captureAttempt = typeof attempt === "number" ? attempt : 0;
      if (hasPendingUserDrawingState(chart)) {
        if (captureAttempt < 10) {
          setTimeout(function() { postDrawingState(chart, reason, captureAttempt + 1); }, 100);
        } else {
          post("TVERR", "host-error", { error: "DRAWING_CAPTURE_ERR incomplete line tool state" });
        }
        return;
      }
      post("TV", "drawing-state", { reason: reason, drawings: serializedUserDrawings(chart) });
    } catch (error) {
      post("TVERR", "host-error", { error: "DRAWING_CAPTURE_ERR " + errorText(error) });
    }
  }
  function restoredDrawingState(drawings) {
    var sources = drawings.sources === null ? null : new Map(drawings.sources);
    var restored = { sources: sources, groups: new Map(drawings.groups) };
    if (typeof drawings.symbol === "string") restored.symbol = drawings.symbol;
    return restored;
  }
  function currentShapeIds(chart) {
    var ids = {};
    chart.getAllShapes().forEach(function(shape) { ids[String(shape.id)] = true; });
    return ids;
  }
  function markRestoredUserDrawings(chart, existingShapeIds) {
    chart.getAllShapes().forEach(function(shape) {
      if (existingShapeIds[String(shape.id)] === true) return;
      userDrawingIds[String(shape.id)] = true;
      enableUserDrawingSaving(chart, shape.id);
    });
  }
  window.__manageDrawing = function(request) {
    if (!chartWidget || !request || typeof request.type !== "string") return;
    var chart = chartWidget.activeChart();
    if (request.type === "select-trend-line") {
      try {
        chartWidget.selectLineTool("trend_line");
        post("TV", "drawing-tool", { tool: "trend_line", active: true });
      } catch (error) {
        post("TV", "drawing-tool", { tool: "trend_line", active: false });
        post("TVERR", "host-error", { error: "DRAWING_TOOL_ERR " + errorText(error) });
      }
      return;
    }
    if (request.type === "delete-selected") {
      var selectedIds = selectedUserDrawingIds(chart);
      for (var i = 0; i < selectedIds.length; i += 1) {
        chart.removeEntity(selectedIds[i]);
        delete userDrawingIds[String(selectedIds[i])];
      }
      selectedUserDrawingId = null;
      chart.selection().clear();
      postDrawingSelection(chart);
      setTimeout(function() { postDrawingState(chart, "deleted"); }, 0);
      return;
    }
    if (request.type === "clear") {
      var removableIds = removableUserDrawingIds(chart);
      for (var j = 0; j < removableIds.length; j += 1) {
        chart.removeEntity(removableIds[j]);
      }
      userDrawingIds = {};
      selectedUserDrawingId = null;
      chart.selection().clear();
      postDrawingSelection(chart);
      post("TV", "drawing-state", { reason: "cleared", drawings: { sources: [], groups: [] } });
      return;
    }
    if (request.type !== "restore" || typeof request.requestId !== "string") return;
    try {
      chart.dataReady(function() {
        try {
          var drawings = request.drawings;
          if (!drawings || !Array.isArray(drawings.groups) || (drawings.sources !== null && !Array.isArray(drawings.sources))) {
            throw new Error("Invalid drawing state");
          }
          if (drawings.sources !== null && drawings.sources.length === 0 && drawings.groups.length === 0) {
            postDrawingSelection(chart);
            post("TV", "drawings-restored", { requestId: request.requestId, success: true, drawingCount: 0 });
            return;
          }
          var existingShapeIds = currentShapeIds(chart);
          var restored = restoredDrawingState(drawings);
          Promise.resolve(chart.applyLineToolsState(restored)).then(function() {
            markRestoredUserDrawings(chart, existingShapeIds);
            postDrawingSelection(chart);
            post("TV", "drawings-restored", { requestId: request.requestId, success: true, drawingCount: runtimeRegisteredUserDrawingIds(chart).length });
          }).catch(function(error) {
            post("TV", "drawings-restored", { requestId: request.requestId, success: false, error: errorText(error) });
          });
        } catch (error) {
          post("TV", "drawings-restored", { requestId: request.requestId, success: false, error: errorText(error) });
        }
      });
    } catch (error) {
      post("TV", "drawings-restored", { requestId: request.requestId, success: false, error: errorText(error) });
    }
  };
  function installDrawingObservers(widget, chart) {
    chart.selection().onChanged().subscribe(null, function() {
      if (chart.selection().isEmpty()) selectedUserDrawingId = null;
      postDrawingSelection(chart);
    });
    widget.subscribe("drawing_event", function(sourceId, drawingEventType) {
      if (drawingEventType === "create") {
        userDrawingIds[String(sourceId)] = true;
        enableUserDrawingSaving(chart, sourceId);
      }
      if (drawingEventType === "click" && isSavableDrawing(chart, sourceId)) {
        selectedUserDrawingId = sourceId;
        post("TV", "drawing-selection", { selectedCount: 1 });
      }
    });
    widget.subscribe("drawing", function() {
      setTimeout(function() {
        post("TV", "drawing-tool", { tool: "trend_line", active: widget.selectedLineTool() === "trend_line" });
        postDrawingState(chart, "created");
      }, 0);
    });
    widget.subscribe("mouse_up", function() { setTimeout(function() { postDrawingState(chart, "changed"); }, 0); });
    widget.subscribe("undo", function() { postDrawingState(chart, "changed"); });
    widget.subscribe("redo", function() { postDrawingState(chart, "changed"); });
    widget.subscribe("onAutoSaveNeeded", function() { postDrawingState(chart, "changed"); });
  };
  `;
}
