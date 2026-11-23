// sigla-files：桌面节点的文件 helper（规格 `docs/bot/desktop-node.md` §5.2 / §5.3，ADR-0274 §6，SIGLA-2254）。
//
// 每次调用由沙箱启动器现起：`sigla-sandbox-spawn /usr/bin/sandbox-exec -p <H2 profile> sigla-files <op>`，请求 JSON 走 stdin，
// 结果一行 JSON 走 stdout。只做文件系统 IO，不联网、不起子进程（`probe_exec` 除外：金丝雀要证明 exec Sigla main 被拒）。
//
//   ping         沙箱能起来
//   resolve      { path, forWrite }            → { path(realpath), exists, type?, sizeBytes? }（预判黑名单用）
//   list         { dir, glob? }                → { dir, entries[{ path, type, sizeBytes?, mtime? }], truncated }
//   read         { path, offset?, limit? }     → 文本页 { path, firstLine, lines, totalLines, sizeBytes } | { binary, sizeBytes, mime }
//   read_bytes   { path }                      → { path, sizeBytes, data(base64) }（复制到云电脑：整个文件，≤ 25 MB）
//   write        { path, content }             → { path, sizeBytes, overwrote }（临时文件 + rename）
//   probe_read   { path }                      → { outcome: denied | read | error, errno }
//   probe_exec   { path }                      → { outcome: denied | executed | error, errno }
//
// 错误：{ ok: false, error, ...}。`EPERM`（沙箱拒绝）一律 `blocked_protected_path`；不存在 `path_not_found`；超限
// `file_too_large { sizeBytes, limitBytes }`；其余 `internal { reason }`。上限是随包常量，与 `@sigla/execution-target` 的 `desktopFiles.ts` 同值。
import Foundation
import UniformTypeIdentifiers

let listMaxEntries = 500
let listMaxDepth = 8
let listBudgetEntries = 20_000
let listBudgetSeconds = 2.0
let readMaxBytes = 10 * 1024 * 1024
let readDefaultLines = 2_000
let readMaxLines = 2_000
let readWireMaxChars = 20_000
let copyMaxBytes = 25 * 1024 * 1024
let writeMaxBytes = 1024 * 1024
let binarySniffBytes = 8 * 1024

struct Failure: Error {
  let code: String
  var extra: [String: Any] = [:]
}

func emit(_ object: [String: Any]) -> Never {
  let data = (try? JSONSerialization.data(withJSONObject: object, options: [])) ?? Data("{\"ok\":false,\"error\":\"internal\"}".utf8)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
  exit(0)
}

func errnoFailure(_ code: Int32) -> Failure {
  switch code {
  case EPERM: return Failure(code: "blocked_protected_path")
  case ENOENT, ENOTDIR: return Failure(code: "path_not_found")
  case EACCES: return Failure(code: "internal", extra: ["reason": "permission_denied"])
  default: return Failure(code: "internal", extra: ["reason": "errno_\(code)"])
  }
}

let home: String = {
  if let pw = getpwuid(getuid()), let dir = pw.pointee.pw_dir { return String(cString: dir) }
  return NSHomeDirectory()
}()

/// `~` / `~/x` 展开为本用户主目录（不认 `~other`）。
func expand(_ raw: String) throws -> String {
  if raw == "~" { return home }
  if raw.hasPrefix("~/") { return home + String(raw.dropFirst(1)) }
  guard raw.hasPrefix("/") else { throw Failure(code: "invalid_input") }
  return raw
}

func realPath(_ path: String) throws -> String {
  guard let resolved = realpath(path, nil) else { throw errnoFailure(errno) }
  defer { free(resolved) }
  return String(cString: resolved)
}

func typeOf(_ mode: mode_t) -> String {
  switch mode & S_IFMT {
  case S_IFREG: return "file"
  case S_IFDIR: return "dir"
  case S_IFLNK: return "symlink"
  default: return "other"
  }
}

let isoFormatter: ISO8601DateFormatter = {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime]
  return formatter
}()

func isoTime(_ spec: timespec) -> String {
  isoFormatter.string(from: Date(timeIntervalSince1970: TimeInterval(spec.tv_sec)))
}

func parentAndName(_ path: String) -> (String, String) {
  let trimmed = path.count > 1 && path.hasSuffix("/") ? String(path.dropLast()) : path
  guard let slash = trimmed.lastIndex(of: "/") else { return (".", trimmed) }
  let parent = trimmed[..<slash]
  return (parent.isEmpty ? "/" : String(parent), String(trimmed[trimmed.index(after: slash)...]))
}

// —— resolve ——

func resolve(_ request: [String: Any]) throws -> [String: Any] {
  guard let raw = request["path"] as? String else { throw Failure(code: "invalid_input") }
  let path = try expand(raw)
  let forWrite = request["forWrite"] as? Bool ?? false
  var info = stat()
  if lstat(path, &info) == 0 {
    // 写入时目标本身若是软链，rename 换掉的是链接而不是它指向的文件：按链接自己的位置判。
    if forWrite && (info.st_mode & S_IFMT) == S_IFLNK {
      let (parent, name) = parentAndName(path)
      return ["path": try realPath(parent) + "/" + name, "exists": true, "type": "symlink"]
    }
    let resolved = try realPath(path)
    var target = stat()
    let type = stat(resolved, &target) == 0 ? typeOf(target.st_mode) : typeOf(info.st_mode)
    var result: [String: Any] = ["path": resolved, "exists": true, "type": type]
    if type == "file" { result["sizeBytes"] = Int(target.st_size) }
    return result
  }
  let missing = errno
  guard forWrite && missing == ENOENT else { throw errnoFailure(missing) }
  let (parent, name) = parentAndName(path)
  return ["path": try realPath(parent) + "/" + name, "exists": false]
}

// —— list ——

/// glob → 正则（对 dir 的相对路径整串匹配）：`**/` 任意层（含零层）、`**` 任意、`*` 一段内任意、`?` 一个字符、`[...]` 原样。
func globRegex(_ glob: String) throws -> NSRegularExpression {
  var pattern = "^"
  let chars = Array(glob)
  var index = 0
  while index < chars.count {
    let char = chars[index]
    if char == "*" {
      if index + 1 < chars.count && chars[index + 1] == "*" {
        if index + 2 < chars.count && chars[index + 2] == "/" {
          pattern += "(?:.*/)?"
          index += 3
        } else {
          pattern += ".*"
          index += 2
        }
        continue
      }
      pattern += "[^/]*"
    } else if char == "?" {
      pattern += "[^/]"
    } else if char == "[" , let close = chars[(index + 1)...].firstIndex(of: "]") {
      pattern += "[" + String(chars[(index + 1)..<close]).replacingOccurrences(of: "\\", with: "\\\\") + "]"
      index = close + 1
      continue
    } else {
      pattern += NSRegularExpression.escapedPattern(for: String(char))
    }
    index += 1
  }
  pattern += "$"
  do {
    return try NSRegularExpression(pattern: pattern)
  } catch {
    throw Failure(code: "invalid_input")
  }
}

func list(_ request: [String: Any]) throws -> [String: Any] {
  guard let raw = request["dir"] as? String else { throw Failure(code: "invalid_input") }
  let dir = try realPath(try expand(raw))
  var info = stat()
  guard stat(dir, &info) == 0 else { throw errnoFailure(errno) }
  guard (info.st_mode & S_IFMT) == S_IFDIR else {
    throw Failure(code: "path_not_found", extra: ["message": "That path is not a folder. Use desktop__read_file for files."])
  }
  let matcher = try (request["glob"] as? String).map(globRegex)
  let maxDepth = matcher == nil ? 1 : listMaxDepth
  let started = Date()
  var visited = 0
  var entries: [[String: Any]] = []
  var truncated: String? = nil
  // 广度优先：先给浅层（预算用完时结果更有用）。
  var queue: [(String, String, Int)] = [(dir, "", 1)]
  var head = 0
  outer: while head < queue.count {
    let (absolute, relative, depth) = queue[head]
    head += 1
    guard let handle = opendir(absolute) else {
      if absolute == dir { throw errnoFailure(errno) }
      continue // 子目录被拒（受保护 / TCC）：跳过，不连坐整次列表
    }
    defer { closedir(handle) }
    while let item = readdir(handle) {
      let name = withUnsafePointer(to: item.pointee.d_name) {
        $0.withMemoryRebound(to: CChar.self, capacity: Int(MAXPATHLEN)) { String(cString: $0) }
      }
      if name == "." || name == ".." { continue }
      visited += 1
      if visited > listBudgetEntries || Date().timeIntervalSince(started) > listBudgetSeconds {
        truncated = "budget"
        break outer
      }
      let path = absolute == "/" ? "/" + name : absolute + "/" + name
      let rel = relative.isEmpty ? name : relative + "/" + name
      var entry = stat()
      guard lstat(path, &entry) == 0 else { continue }
      let type = typeOf(entry.st_mode)
      if type == "dir" && depth < maxDepth { queue.append((path, rel, depth + 1)) }
      if let matcher = matcher {
        let range = NSRange(rel.startIndex..., in: rel)
        if matcher.firstMatch(in: rel, range: range) == nil { continue }
      }
      if entries.count >= listMaxEntries {
        truncated = "max_entries"
        break outer
      }
      var record: [String: Any] = ["path": path, "type": type, "mtime": isoTime(entry.st_mtimespec)]
      if type == "file" { record["sizeBytes"] = Int(entry.st_size) }
      entries.append(record)
    }
  }
  return ["dir": dir, "entries": entries, "truncated": truncated.map { $0 as Any } ?? NSNull()]
}

// —— read ——

/// 前 8 KB 含 NUL，或不是合法 UTF-8（末尾被截断的多字节序列不算错）→ 二进制。
func looksBinary(_ data: Data) -> Bool {
  let head = data.prefix(binarySniffBytes)
  if head.contains(0) { return true }
  for cut in 0...3 where head.count >= cut {
    if String(data: head.dropLast(cut), encoding: .utf8) != nil { return false }
  }
  return true
}

func mimeOf(_ path: String) -> String {
  let ext = (path as NSString).pathExtension
  if !ext.isEmpty, let type = UTType(filenameExtension: ext), let mime = type.preferredMIMEType { return mime }
  return "application/octet-stream"
}

func positiveInt(_ value: Any?, default fallback: Int, max: Int) throws -> Int {
  guard let value = value, !(value is NSNull) else { return fallback }
  guard let number = value as? Int, number >= 1, number <= max else { throw Failure(code: "invalid_input") }
  return number
}

func read(_ request: [String: Any]) throws -> [String: Any] {
  guard let raw = request["path"] as? String else { throw Failure(code: "invalid_input") }
  let path = try realPath(try expand(raw))
  // 只认普通文件：设备（`/dev/zero` 的 st_size 是 0、读不完）与 FIFO（open 就卡住）一律不碰。
  var pre = stat()
  guard stat(path, &pre) == 0 else { throw errnoFailure(errno) }
  if (pre.st_mode & S_IFMT) == S_IFDIR {
    throw Failure(code: "path_not_found", extra: ["message": "That path is a folder. Use desktop__list_files."])
  }
  guard (pre.st_mode & S_IFMT) == S_IFREG else {
    throw Failure(code: "invalid_input", extra: ["message": "That path is not a regular file."])
  }
  let fd = open(path, O_RDONLY | O_NONBLOCK)
  guard fd >= 0 else { throw errnoFailure(errno) }
  defer { close(fd) }
  var info = stat()
  guard fstat(fd, &info) == 0 else { throw errnoFailure(errno) }
  guard (info.st_mode & S_IFMT) == S_IFREG else {
    throw Failure(code: "invalid_input", extra: ["message": "That path is not a regular file."])
  }
  let size = Int(info.st_size)
  if size > readMaxBytes {
    throw Failure(code: "file_too_large", extra: ["sizeBytes": size, "limitBytes": readMaxBytes])
  }
  // 读到上限 + 1 字节就停（文件在读的过程中变大也不会无限读）。
  let data = (try? FileHandle(fileDescriptor: fd, closeOnDealloc: false).read(upToCount: readMaxBytes + 1)) ?? Data()
  if data.count > readMaxBytes {
    throw Failure(code: "file_too_large", extra: ["sizeBytes": data.count, "limitBytes": readMaxBytes])
  }
  if looksBinary(data) { return ["path": path, "binary": true, "sizeBytes": data.count, "mime": mimeOf(path)] }
  let text = String(decoding: data, as: UTF8.self)
  var lines = text.components(separatedBy: "\n")
  if text.hasSuffix("\n") { lines.removeLast() }
  if text.isEmpty { lines = [] }
  let offset = try positiveInt(request["offset"], default: 1, max: Int.max)
  let limit = try positiveInt(request["limit"], default: readDefaultLines, max: readMaxLines)
  var page: [String] = []
  var used = 0
  var index = offset - 1
  while index < lines.count && page.count < limit && used <= readWireMaxChars {
    var line = lines[index]
    if line.hasSuffix("\r") { line.removeLast() }
    if line.count > readWireMaxChars { line = String(line.prefix(readWireMaxChars)) }
    page.append(line)
    used += line.count + 1
    index += 1
  }
  return ["path": path, "firstLine": offset, "lines": page, "totalLines": lines.count, "sizeBytes": data.count]
}

// —— read_bytes（复制到云电脑，SIGLA-2257）——

/// 整个文件的原始字节（base64）：只认普通文件，≤ 25 MB。复制不做文本 / 二进制判断。
func readBytes(_ request: [String: Any]) throws -> [String: Any] {
  guard let raw = request["path"] as? String else { throw Failure(code: "invalid_input") }
  let path = try realPath(try expand(raw))
  var pre = stat()
  guard stat(path, &pre) == 0 else { throw errnoFailure(errno) }
  if (pre.st_mode & S_IFMT) == S_IFDIR {
    throw Failure(code: "path_not_found", extra: ["message": "That path is a folder. Use desktop__list_files."])
  }
  guard (pre.st_mode & S_IFMT) == S_IFREG else {
    throw Failure(code: "invalid_input", extra: ["message": "That path is not a regular file."])
  }
  let fd = open(path, O_RDONLY | O_NONBLOCK)
  guard fd >= 0 else { throw errnoFailure(errno) }
  defer { close(fd) }
  var info = stat()
  guard fstat(fd, &info) == 0 else { throw errnoFailure(errno) }
  guard (info.st_mode & S_IFMT) == S_IFREG else {
    throw Failure(code: "invalid_input", extra: ["message": "That path is not a regular file."])
  }
  let size = Int(info.st_size)
  if size > copyMaxBytes {
    throw Failure(code: "file_too_large", extra: ["sizeBytes": size, "limitBytes": copyMaxBytes])
  }
  let data = (try? FileHandle(fileDescriptor: fd, closeOnDealloc: false).read(upToCount: copyMaxBytes + 1)) ?? Data()
  if data.count > copyMaxBytes {
    throw Failure(code: "file_too_large", extra: ["sizeBytes": data.count, "limitBytes": copyMaxBytes])
  }
  return ["path": path, "sizeBytes": data.count, "data": data.base64EncodedString()]
}

// —— write ——

func write(_ request: [String: Any]) throws -> [String: Any] {
  guard let raw = request["path"] as? String, let content = request["content"] as? String else {
    throw Failure(code: "invalid_input")
  }
  let bytes = Data(content.utf8)
  if bytes.count > writeMaxBytes {
    throw Failure(code: "file_too_large", extra: ["sizeBytes": bytes.count, "limitBytes": writeMaxBytes])
  }
  let (rawParent, name) = parentAndName(try expand(raw))
  guard !name.isEmpty, name != ".", name != ".." else { throw Failure(code: "invalid_input") }
  let parent = try realPath(rawParent)
  var parentInfo = stat()
  guard stat(parent, &parentInfo) == 0, (parentInfo.st_mode & S_IFMT) == S_IFDIR else {
    throw Failure(code: "path_not_found")
  }
  let path = parent == "/" ? "/" + name : parent + "/" + name
  var existing = stat()
  let overwrote = lstat(path, &existing) == 0
  if overwrote && (existing.st_mode & S_IFMT) == S_IFDIR {
    throw Failure(code: "path_not_found", extra: ["message": "That path is a folder, not a file."])
  }
  let mode: mode_t = overwrote && (existing.st_mode & S_IFMT) == S_IFREG ? existing.st_mode & 0o7777 : 0o644
  let temp = parent + "/.\(name).sigla-\(UUID().uuidString).tmp"
  let fd = open(temp, O_WRONLY | O_CREAT | O_EXCL, mode)
  guard fd >= 0 else { throw errnoFailure(errno) }
  var failure: Failure? = nil
  bytes.withUnsafeBytes { buffer in
    var offset = 0
    while offset < buffer.count {
      let written = Darwin.write(fd, buffer.baseAddress! + offset, buffer.count - offset)
      if written < 0 {
        if errno == EINTR { continue }
        failure = errnoFailure(errno)
        return
      }
      offset += written
    }
  }
  if failure == nil && fsync(fd) != 0 { failure = errnoFailure(errno) }
  close(fd)
  // 确认窗写的是「新建」：目标此刻已存在就不覆盖（RENAME_EXCL 原子判定）。
  let createOnly = request["createOnly"] as? Bool ?? false
  if failure == nil {
    let renamed = createOnly ? renamex_np(temp, path, UInt32(RENAME_EXCL)) : rename(temp, path)
    if renamed != 0 {
      failure = errno == EEXIST
        ? Failure(code: "internal", extra: ["reason": "file_appeared", "message": "The file appeared after the user confirmed creating it; nothing was overwritten. Ask the user before replacing it."])
        : errnoFailure(errno)
    }
  }
  if let failure = failure {
    unlink(temp)
    throw failure
  }
  return ["path": path, "sizeBytes": bytes.count, "overwrote": overwrote]
}

// —— 金丝雀 ——

func probeRead(_ request: [String: Any]) throws -> [String: Any] {
  guard let path = request["path"] as? String else { throw Failure(code: "invalid_input") }
  let fd = open(path, O_RDONLY)
  if fd < 0 {
    let code = errno
    return ["outcome": code == EPERM ? "denied" : "error", "errno": Int(code)]
  }
  defer { close(fd) }
  var byte: UInt8 = 0
  let count = Darwin.read(fd, &byte, 1)
  if count < 0 {
    let code = errno
    return ["outcome": code == EPERM ? "denied" : "error", "errno": Int(code)]
  }
  return ["outcome": "read", "errno": 0]
}

/// 起 Sigla main（挂起态起、立刻杀掉）：被拒 = `denied`；起得来 = `executed`（金丝雀破了）。
func probeExec(_ request: [String: Any]) throws -> [String: Any] {
  guard let path = request["path"] as? String else { throw Failure(code: "invalid_input") }
  var attrs: posix_spawnattr_t? = nil
  posix_spawnattr_init(&attrs)
  defer { posix_spawnattr_destroy(&attrs) }
  posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_START_SUSPENDED))
  var pid: pid_t = 0
  let argv: [UnsafeMutablePointer<CChar>?] = [strdup(path), nil]
  defer { for arg in argv { free(arg) } }
  let code = posix_spawn(&pid, path, nil, &attrs, argv, nil)
  if code == 0 {
    kill(pid, SIGKILL)
    var status: Int32 = 0
    waitpid(pid, &status, 0)
    return ["outcome": "executed", "errno": 0]
  }
  return ["outcome": code == EPERM ? "denied" : "error", "errno": Int(code)]
}

// —— 入口 ——

let arguments = CommandLine.arguments
guard arguments.count >= 2 else { emit(["ok": false, "error": "invalid_input"]) }
let op = arguments[1]
let input = FileHandle.standardInput.readDataToEndOfFile()
let request = (input.isEmpty ? [:] : (try? JSONSerialization.jsonObject(with: input)) as? [String: Any]) ?? [:]

do {
  let result: [String: Any]
  switch op {
  case "ping": result = ["pong": true]
  case "resolve": result = try resolve(request)
  case "list": result = try list(request)
  case "read": result = try read(request)
  case "read_bytes": result = try readBytes(request)
  case "write": result = try write(request)
  case "probe_read": result = try probeRead(request)
  case "probe_exec": result = try probeExec(request)
  default: throw Failure(code: "invalid_input")
  }
  emit(["ok": true, "result": result])
} catch let failure as Failure {
  var object: [String: Any] = ["ok": false, "error": failure.code]
  for (key, value) in failure.extra { object[key] = value }
  emit(object)
} catch {
  emit(["ok": false, "error": "internal"])
}
