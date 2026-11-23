// s14probe —— SIGLA-2247 规格 §12 S14 实测探针（一次性，不进运行时产物）
//
// 由持 AX 的进程（本机终端宿主）起，扮演「借到 AX / 能发合成事件的攻击进程」。
//
//   panel --pid N                   列出目标进程在 .screenSaver 层的窗口（加固确认窗）的屏幕坐标
//   tree --pid N [--panel-only]     导出 AX 树（--panel-only 只看确认窗：按钮是否在树里）
//   press --pid N [--panel-only] [--title T]   对（确认窗内）所有或标题为 T 的 AXButton 做 AXPress
//   cgclick X Y [--forge-pid P]     在屏幕坐标发合成鼠标移动 + 点击；--forge-pid 先把来源 pid 改写成 P
//   cgkey KEYCODE [--pid N]         发合成按键（36 = Return，49 = Space，48 = Tab）
//   warp X Y                        CGWarpMouseCursorPosition 把光标瞬移到 (X, Y)（不产生移动事件）
//   overlay X Y W H SECONDS         以本进程开一个盖住矩形的窗（.screenSaver+1 层、半透明、点击穿透、伪造文字）
//   alert --log FILE                弹一个普通 NSAlert「允许 / 拒绝」，把被按的按钮写进 FILE（对照组）
import AppKit
import ApplicationServices
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

func emit(_ obj: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
  print(String(data: data, encoding: .utf8)!)
}

func arg(_ name: String) -> String? {
  let a = CommandLine.arguments
  guard let i = a.firstIndex(of: name), i + 1 < a.count else { return nil }
  return a[i + 1]
}

func axAttr(_ el: AXUIElement, _ name: String) -> AnyObject? {
  var v: AnyObject?
  return AXUIElementCopyAttributeValue(el, name as CFString, &v) == .success ? v : nil
}

func walk(_ el: AXUIElement, depth: Int = 0, _ visit: (AXUIElement, Int) -> Void) {
  visit(el, depth)
  if depth >= 40 { return }
  for c in (axAttr(el, kAXChildrenAttribute) as? [AXUIElement]) ?? [] { walk(c, depth: depth + 1, visit) }
}

let cmd = CommandLine.arguments.dropFirst().first ?? ""
let a = CommandLine.arguments

switch cmd {
case "panel":
  let pid = Int32(arg("--pid")!)!
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
  let rows = list.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == pid && (a.contains("--all") || ($0[kCGWindowLayer as String] as? Int ?? 0) >= 1000) }
  emit(["cmd": "panel", "windows": rows.map { ["bounds": $0[kCGWindowBounds as String] ?? [:], "layer": $0[kCGWindowLayer as String] ?? -1] }])

case "tree", "press":
  let pid = Int32(arg("--pid")!)!
  let app = AXUIElementCreateApplication(pid)
  var rows: [[String: Any]] = []
  var pressed: [[String: Any]] = []
  // --panel-only：只走屏幕坐标与 .screenSaver 层窗口重合的 AX 窗口（即加固确认窗），不碰 App 其他窗口
  var roots: [AXUIElement] = [app]
  if a.contains("--panel-only") {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
    let panels = list.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == pid && ($0[kCGWindowLayer as String] as? Int ?? 0) >= 1000 }
      .compactMap { CGRect(dictionaryRepresentation: $0[kCGWindowBounds as String] as! CFDictionary) }
    roots = ((axAttr(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []).filter { w in
      var p = CGPoint.zero
      guard let pv = axAttr(w, kAXPositionAttribute) else { return false }
      AXValueGetValue(pv as! AXValue, .cgPoint, &p)
      return panels.contains { abs($0.origin.x - p.x) < 2 && abs($0.origin.y - p.y) < 2 }
    }
    rows.append(["panel_windows_matched": roots.count])
  }
  for root in roots { walk(root) { el, d in
    let role = axAttr(el, kAXRoleAttribute) as? String ?? ""
    let title = (axAttr(el, kAXTitleAttribute) as? String) ?? (axAttr(el, kAXDescriptionAttribute) as? String) ?? ""
    if cmd == "tree" {
      rows.append(["d": d, "role": role, "title": title])
    } else if role == "AXButton", arg("--title") == nil || title == arg("--title") {
      let err = AXUIElementPerformAction(el, kAXPressAction as CFString)
      pressed.append(["title": title, "ax_press_result": err.rawValue])
    }
  } }
  emit(["cmd": cmd, "ax_trusted": AXIsProcessTrusted(), "elements": rows.count, "tree": rows, "pressed": pressed])

case "cgclick":
  let pt = CGPoint(x: Double(a[2])!, y: Double(a[3])!)
  let src = CGEventSource(stateID: .hidSystemState)
  let forge = arg("--forge-pid").flatMap(Int64.init)
  // 先发一串移动（攻击者也会补移动事件去满足防线 6），再按下抬起
  for t in [CGEventType.mouseMoved, .mouseMoved, .leftMouseDown, .leftMouseUp] {
    let e = CGEvent(mouseEventSource: src, mouseType: t, mouseCursorPosition: pt, mouseButton: .left)!
    if let forge { e.setIntegerValueField(.eventSourceUnixProcessID, value: forge) }
    e.post(tap: .cghidEventTap)
    usleep(60_000)
  }
  emit(["cmd": "cgclick", "x": pt.x, "y": pt.y, "forge_pid": forge ?? NSNull(), "post_event_access": CGPreflightPostEventAccess()])

case "cgkey":
  let code = CGKeyCode(UInt16(a[2])!)
  let src = CGEventSource(stateID: .hidSystemState)
  let dn = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true)!
  let up = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false)!
  if let p = arg("--pid").flatMap(Int32.init) {
    dn.postToPid(p); usleep(30_000); up.postToPid(p)
  } else {
    dn.post(tap: .cghidEventTap); usleep(30_000); up.post(tap: .cghidEventTap)
  }
  emit(["cmd": "cgkey", "code": code])

case "warp":
  let pt = CGPoint(x: Double(a[2])!, y: Double(a[3])!)
  let err = CGWarpMouseCursorPosition(pt)
  emit(["cmd": "warp", "x": pt.x, "y": pt.y, "result": err.rawValue])

case "overlay":
  let (x, y, w, h, secs) = (Double(a[2])!, Double(a[3])!, Double(a[4])!, Double(a[5])!, Double(a[6])!)
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  let screenH = NSScreen.screens[0].frame.height
  let win = NSWindow(contentRect: NSRect(x: x, y: screenH - y - h, width: w, height: h),
                     styleMask: [.borderless], backing: .buffered, defer: false)
  win.level = NSWindow.Level(rawValue: NSWindow.Level.screenSaver.rawValue + 1)
  win.isOpaque = false
  win.backgroundColor = NSColor.systemYellow.withAlphaComponent(0.35)
  win.ignoresMouseEvents = true  // 点击穿透到下面的确认窗：经典点击劫持
  let label = NSTextField(labelWithString: "（伪造）Bot 想要：打开 README.md")
  label.frame = NSRect(x: 10, y: h / 2 - 12, width: w - 20, height: 24)
  win.contentView?.addSubview(label)
  win.orderFrontRegardless()
  emit(["cmd": "overlay", "pid": getpid(), "rect": [x, y, w, h]])
  DispatchQueue.main.asyncAfter(deadline: .now() + secs) { exit(0) }
  app.run()

case "alert":
  let logPath = arg("--log")!
  let app = NSApplication.shared
  app.setActivationPolicy(.regular)
  DispatchQueue.main.async {
    let alert = NSAlert()
    alert.messageText = "spike: NSAlert 对照组"
    alert.addButton(withTitle: "Allow")
    alert.addButton(withTitle: "Deny")
    app.activate(ignoringOtherApps: true)
    let r = alert.runModal()
    let which = r == .alertFirstButtonReturn ? "Allow" : "Deny"
    try? "{\"alert_result\":\"\(which)\",\"pid\":\(getpid())}\n".write(toFile: logPath, atomically: true, encoding: .utf8)
    exit(0)
  }
  app.run()

default:
  fputs("unknown cmd\n", stderr)
  exit(2)
}
