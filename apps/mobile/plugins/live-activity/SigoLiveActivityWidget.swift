import ActivityKit
import CryptoKit
import SwiftUI
import WidgetKit

// Sigo 锁屏实时活动（画板 IOSLockScreen）：「Sigo · N 台电脑」、等你处理 / 进行中 / 今天完成三个计数，
// 下面是最前一条等你处理的标题和问题。最前一条是密文，渲染时用主 App 写在 App Group 文件里的展示密钥解密
//（Widget 读不到钥匙串，SIGO-73）；解不开就只显示计数。点开进 Inbox，不放按键。
// 状态色用系统 orange / blue / green，即 design-tokens 的 status-attention / active / done 在 iOS 深色下的值。

private let appGroup = "group.sh.sigo.app"
/// 与 modules/live-activity/ios/LiveActivityModule.swift 写的文件名一致。
private let keyFile = "live-activity-key.json"
private let inboxURL = URL(string: "sigo://inbox")!

struct LiveActivityFront: Decodable {
  let title: String
  let message: String?
}

enum FrontDecryption {
  /// 用 App Group 文件里的展示密钥解开最前一条；文件缺失、安装号不符或密文被改动都返回 nil。
  static func open(_ sealed: String?, installation: String) -> LiveActivityFront? {
    guard let sealed,
      let combined = Data(base64Encoded: sealed),
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: appGroup),
      let stored = try? Data(contentsOf: container.appendingPathComponent(keyFile)),
      let object = try? JSONSerialization.jsonObject(with: stored) as? [String: String],
      object["installation"] == installation,
      let encoded = object["key"],
      let raw = Data(base64Encoded: encoded), raw.count == 32,
      let box = try? AES.GCM.SealedBox(combined: combined),
      let plaintext = try? AES.GCM.open(
        box, using: SymmetricKey(data: raw),
        authenticating: Data("Sigo live activity v1\n\(installation)".utf8))
    else { return nil }
    return try? JSONDecoder().decode(LiveActivityFront.self, from: plaintext)
  }
}

private struct Count: View {
  let value: Int
  let label: String
  let color: Color

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text("\(value)").font(.system(size: 28, weight: .bold)).foregroundStyle(color)
        .monospacedDigit()
      Text(label).font(.footnote).foregroundStyle(.secondary)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

private struct LockScreenView: View {
  let state: SigoActivityAttributes.ContentState
  let front: LiveActivityFront?

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 8) {
        Image(systemName: "waveform.path.ecg.rectangle.fill").foregroundStyle(.primary)
        Text(state.computers == 1 ? "Sigo · 1 computer" : "Sigo · \(state.computers) computers")
          .font(.footnote.weight(.semibold))
          .foregroundStyle(.secondary)
        Spacer()
        Text("Live").font(.footnote).foregroundStyle(.tertiary)
      }
      HStack(spacing: 8) {
        Count(value: state.waiting, label: "Needs you", color: .orange)
        Count(value: state.working, label: "In progress", color: .blue)
        Count(value: state.doneToday, label: "Done today", color: .green)
      }
      if let front {
        VStack(alignment: .leading, spacing: 2) {
          Text(front.title).font(.subheadline.weight(.semibold)).lineLimit(1)
          if let message = front.message, !message.isEmpty {
            Text(message).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
          }
        }
      }
    }
    .padding(16)
  }
}

struct SigoLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: SigoActivityAttributes.self) { context in
      LockScreenView(
        state: context.state,
        front: FrontDecryption.open(
          context.state.front, installation: context.attributes.installation)
      )
      .activityBackgroundTint(Color.black.opacity(0.55))
      .widgetURL(inboxURL)
    } dynamicIsland: { context in
      let front = FrontDecryption.open(
        context.state.front, installation: context.attributes.installation)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Count(value: context.state.waiting, label: "Needs you", color: .orange)
        }
        DynamicIslandExpandedRegion(.center) {
          Count(value: context.state.working, label: "In progress", color: .blue)
        }
        DynamicIslandExpandedRegion(.trailing) {
          Count(value: context.state.doneToday, label: "Done today", color: .green)
        }
        DynamicIslandExpandedRegion(.bottom) {
          if let front {
            Text(front.message.map { "\(front.title): \($0)" } ?? front.title)
              .font(.footnote).lineLimit(2)
          }
        }
      } compactLeading: {
        Image(systemName: "waveform.path.ecg").foregroundStyle(.orange)
      } compactTrailing: {
        Text("\(context.state.waiting)").foregroundStyle(.orange).monospacedDigit()
      } minimal: {
        Text("\(context.state.waiting)").foregroundStyle(.orange).monospacedDigit()
      }
      .widgetURL(inboxURL)
    }
  }
}

@main
struct SigoLiveActivityBundle: WidgetBundle {
  var body: some Widget {
    SigoLiveActivityWidget()
  }
}
