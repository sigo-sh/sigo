import AppKit
import CoreGraphics
import Foundation

if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "windows" {
    guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.iphonesimulator").first else { exit(1) }
    let element = AXUIElementCreateApplication(app.processIdentifier)
    var raw: CFTypeRef?
    AXUIElementCopyAttributeValue(element, kAXWindowsAttribute as CFString, &raw)
    for window in raw as? [AXUIElement] ?? [] {
        var title: CFTypeRef?
        AXUIElementCopyAttributeValue(window, kAXTitleAttribute as CFString, &title)
        print(title ?? "" as CFString)
        if CommandLine.arguments.count > 2 && (title as? String ?? "").contains(CommandLine.arguments[2]) {
            app.activate()
            AXUIElementPerformAction(window, kAXRaiseAction as CFString)
        }
    }
    exit(0)
}
if CommandLine.arguments.count == 1 {
    for entry in CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? [] {
        if entry[kCGWindowOwnerName as String] as? String == "Simulator" {
            print(entry)
        }
    }
    print("accessibility=\(AXIsProcessTrusted())")
    exit(0)
}
if CommandLine.arguments.count > 1 && (CommandLine.arguments[1] == "drag" || CommandLine.arguments[1] == "drag-only") {
    let v = CommandLine.arguments.dropFirst(2).compactMap(Double.init)
    let start = devicePoint(v[0], v[1])
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: start, mouseButton: .left)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: start, mouseButton: .left)?.post(tap: .cghidEventTap)
    for step in 1...8 {
        usleep(useconds_t(v[4] * 1000 / 8))
        let point = devicePoint(v[0] + (v[2]-v[0]) * Double(step)/8, v[1] + (v[3]-v[1]) * Double(step)/8)
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    }
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: devicePoint(v[2],v[3]), mouseButton: .left)?.post(tap: .cghidEventTap)
    if CommandLine.arguments[1] == "drag-only" { exit(0) }
    usleep(useconds_t(v[5] * 1000))
    let target=devicePoint(v[6],v[7])
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: target, mouseButton: .left)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: target, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(70_000)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: target, mouseButton: .left)?.post(tap: .cghidEventTap)
    exit(0)
}
let values = CommandLine.arguments.dropFirst().compactMap(Double.init)
func devicePoint(_ x: Double, _ y: Double) -> CGPoint {
    guard let title = ProcessInfo.processInfo.environment["PROBE_SIM_TITLE"],
          let width = Double(ProcessInfo.processInfo.environment["PROBE_SIM_WIDTH"] ?? "402"),
          let app = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.iphonesimulator").first else { return CGPoint(x:x,y:y) }
    var raw: CFTypeRef?
    AXUIElementCopyAttributeValue(AXUIElementCreateApplication(app.processIdentifier), kAXWindowsAttribute as CFString, &raw)
    for window in raw as? [AXUIElement] ?? [] {
        var name: CFTypeRef?
        AXUIElementCopyAttributeValue(window, kAXTitleAttribute as CFString, &name)
        if !(name as? String ?? "").contains(title) { continue }
        var rawPosition: CFTypeRef?
        var rawSize: CFTypeRef?
        AXUIElementCopyAttributeValue(window, kAXPositionAttribute as CFString, &rawPosition)
        AXUIElementCopyAttributeValue(window, kAXSizeAttribute as CFString, &rawSize)
        var position = CGPoint.zero
        var size = CGSize.zero
        AXValueGetValue(rawPosition as! AXValue, .cgPoint, &position)
        AXValueGetValue(rawSize as! AXValue, .cgSize, &size)
        let inset = (size.width-width)/2
        return CGPoint(x:position.x+inset+x,y:position.y+inset+53+y)
    }
    fatalError("Target simulator window not found")
}
func click(_ x: Double, _ y: Double) {
    let point = devicePoint(x,y)
    print("downMs=\(ProcessInfo.processInfo.systemUptime * 1000),x=\(x),y=\(y),globalX=\(point.x),globalY=\(point.y)")
    CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(70_000)
    print("upMs=\(ProcessInfo.processInfo.systemUptime * 1000)")
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
}
let start = ProcessInfo.processInfo.systemUptime
print("beginMs=\(start * 1000)")
click(values[0], values[1])
if values.count == 5 {
    usleep(useconds_t(values[2] * 1000))
    click(values[3], values[4])
}
print("elapsedMs=\((ProcessInfo.processInfo.systemUptime - start) * 1000)")
