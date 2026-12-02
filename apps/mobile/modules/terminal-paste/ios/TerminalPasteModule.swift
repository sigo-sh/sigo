import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

public final class TerminalPasteModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SigoTerminalPaste")
    View(TerminalPasteView.self) {
      Events("onPaste")
    }
  }
}

final class TerminalPasteView: ExpoView {
  private static let maxBytes = 8 * 1024 * 1024
  private static let formats: [UTType] = [.png, .jpeg, .gif, .webP]
  let onPaste = EventDispatcher()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    let configuration = UIPasteControl.Configuration()
    configuration.displayMode = .iconOnly
    let control = UIPasteControl(configuration: configuration)
    control.translatesAutoresizingMaskIntoConstraints = false
    pasteConfiguration = UIPasteConfiguration(acceptableTypeIdentifiers: [
      UTType.image.identifier, UTType.fileURL.identifier, UTType.plainText.identifier
    ])
    control.target = self
    control.accessibilityIdentifier = "terminal-system-paste"
    addSubview(control)
    NSLayoutConstraint.activate([
      control.topAnchor.constraint(equalTo: topAnchor),
      control.bottomAnchor.constraint(equalTo: bottomAnchor),
      control.leadingAnchor.constraint(equalTo: leadingAnchor),
      control.trailingAnchor.constraint(equalTo: trailingAnchor)
    ])
  }

  override func paste(itemProviders: [NSItemProvider]) {
    let id = UUID().uuidString
    onPaste(["id": id, "kind": "start"])

    func finish(_ payload: [String: String]) {
      DispatchQueue.main.async { [weak self] in
        self?.onPaste(payload.merging(["id": id]) { value, _ in value })
      }
    }

    Self.read(itemProviders, finish: finish)
  }

  private static func read(
    _ providers: [NSItemProvider], finish: @escaping ([String: String]) -> Void
  ) {
    for provider in providers {
      guard let format = formats.first(where: {
        provider.hasItemConformingToTypeIdentifier($0.identifier)
      }) else { continue }
      provider.loadFileRepresentation(forTypeIdentifier: format.identifier) { url, _ in
        finish(url.map { readFile($0, type: format) } ?? ["kind": "failed"])
      }
      return
    }

    let files = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) }
    readFiles(files[...], other: providers, finish: finish)
  }

  private static func readFiles(
    _ files: ArraySlice<NSItemProvider>,
    other: [NSItemProvider],
    finish: @escaping ([String: String]) -> Void
  ) {
    guard let first = files.first else {
      if other.contains(where: { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }) {
        finish(["kind": "unsupported"])
      } else if let text = other.first(where: { $0.canLoadObject(ofClass: String.self) }) {
        text.loadObject(ofClass: String.self) { value, _ in
          finish(value.map { ["kind": "text", "text": $0] } ?? ["kind": "failed"])
        }
      } else {
        finish(["kind": files.isEmpty && other.isEmpty ? "empty" : "unsupported"])
      }
      return
    }

    first.loadObject(ofClass: URL.self) { value, _ in
      if let url = value, url.isFileURL,
         let type = UTType(filenameExtension: url.pathExtension), formats.contains(type) {
        finish(readFile(url, type: type))
      } else {
        readFiles(files.dropFirst(), other: other, finish: finish)
      }
    }
  }

  private static func readFile(_ url: URL, type: UTType) -> [String: String] {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    do {
      let handle = try FileHandle(forReadingFrom: url)
      defer { try? handle.close() }
      let data = try handle.read(upToCount: maxBytes + 1) ?? Data()
      if data.count > maxBytes { return ["kind": "too-large"] }
      guard let mime = type.preferredMIMEType, !data.isEmpty else { return ["kind": "failed"] }
      return ["kind": "image", "type": mime, "data": data.base64EncodedString()]
    } catch {
      return ["kind": "failed"]
    }
  }
}
