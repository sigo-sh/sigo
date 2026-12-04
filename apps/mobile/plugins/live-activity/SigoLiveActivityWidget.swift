import ActivityKit
import CryptoKit
import SwiftUI
import WidgetKit

// Sigo Lock Screen Live Activity (board IOSLockScreen): "Sigo - N computers", three counts (Needs you / In progress / Done today),
// followed by the title and prompt of the front item needing attention. The front item is encrypted and decrypted at render time
// using the display key written by the main app to the App Group file (the Widget cannot read the Keychain, SIGO-73); if decryption fails, show only counts. Tapping opens Inbox; no action buttons.
// Status colors use system orange / blue / green, matching design-tokens status-attention / active / done in iOS dark mode.

private let appGroup = "group.sh.sigo.app"
/// Matches the filename written by modules/live-activity/ios/LiveActivityModule.swift.
private let keyFile = "live-activity-key.json"
private let inboxURL = URL(string: "sigo://inbox")!

struct LiveActivityFront: Decodable {
  let title: String
  let message: String?
}

enum FrontDecryption {
  /// Decrypt the front item using the display key in the App Group file; returns nil if the file is missing, installation mismatches, or ciphertext was tampered with.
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
