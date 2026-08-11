// Spike: what does the macOS AX tree actually contain for a given pid?
//
// Answers three questions the AX-driver design turns on:
//   1. does a Dear ImGui window expose ANY children? (suspected: no)
//   2. do real controls carry AXIdentifier, or only AXTitle? (identity scheme)
//   3. which roles appear — are radios/popups/tabs distinguishable? (the gap)
//
// usage: axdump <pid> [maxNodes] [--tree]

import AppKit
import ApplicationServices
import Foundation

let args = CommandLine.arguments
guard args.count >= 2, let pid = pid_t(args[1]) else {
    FileHandle.standardError.write("usage: axdump <pid> [maxNodes] [--tree]\n".data(using: .utf8)!)
    exit(2)
}
let maxNodes = args.count >= 3 ? (Int(args[2]) ?? 4000) : 4000
let showTree = args.contains("--tree")
let asJson = args.contains("--json")

guard AXIsProcessTrusted() else {
    print("err not trusted — grant Accessibility to this terminal")
    exit(1)
}

func str(_ el: AXUIElement, _ attr: String) -> String? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success else { return nil }
    if let s = v as? String { return s.isEmpty ? nil : s }
    if let n = v as? NSNumber { return n.stringValue }
    return nil
}

func children(_ el: AXUIElement) -> [AXUIElement] {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &v) == .success,
          let kids = v as? [AXUIElement] else { return [] }
    return kids
}

func actions(_ el: AXUIElement) -> [String] {
    var v: CFArray?
    guard AXUIElementCopyActionNames(el, &v) == .success, let a = v as? [String] else { return [] }
    return a
}

func frame(_ el: AXUIElement) -> CGRect? {
    var pv: CFTypeRef?
    var sv: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &pv) == .success,
          AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sv) == .success
    else { return nil }
    var p = CGPoint.zero
    var s = CGSize.zero
    AXValueGetValue(pv as! AXValue, .cgPoint, &p)
    AXValueGetValue(sv as! AXValue, .cgSize, &s)
    return CGRect(origin: p, size: s)
}

var roleCounts: [String: Int] = [:]
var total = 0
var withIdentifier = 0
var withTitle = 0
var withDescription = 0
var withValue = 0
var pressable = 0
var maxDepthSeen = 0
var truncated = false

func walk(_ el: AXUIElement, depth: Int) {
    if total >= maxNodes { truncated = true; return }
    total += 1
    maxDepthSeen = max(maxDepthSeen, depth)

    let role = str(el, kAXRoleAttribute as String) ?? "?"
    let sub = str(el, kAXSubroleAttribute as String)
    let key = sub == nil ? role : "\(role)/\(sub!)"
    roleCounts[key, default: 0] += 1

    let ident = str(el, "AXIdentifier")
    let title = str(el, kAXTitleAttribute as String)
    let desc = str(el, kAXDescriptionAttribute as String)
    let value = str(el, kAXValueAttribute as String)
    let acts = actions(el)

    if ident != nil { withIdentifier += 1 }
    if title != nil { withTitle += 1 }
    if desc != nil { withDescription += 1 }
    if value != nil { withValue += 1 }
    if acts.contains(kAXPressAction as String) { pressable += 1 }

    if showTree {
        let pad = String(repeating: "  ", count: min(depth, 20))
        var bits: [String] = [key]
        if let t = title { bits.append("title=\"\(t)\"") }
        if let d = desc { bits.append("desc=\"\(d)\"") }
        if let i = ident { bits.append("id=\(i)") }
        if let v = value, v.count < 40 { bits.append("val=\(v)") }
        if let f = frame(el) {
            bits.append("@\(Int(f.origin.x)),\(Int(f.origin.y)) \(Int(f.width))x\(Int(f.height))")
        }
        if !acts.isEmpty { bits.append("[\(acts.map { $0.replacingOccurrences(of: "AX", with: "") }.joined(separator: ","))]") }
        print(pad + bits.joined(separator: " "))
    }

    for kid in children(el) { walk(kid, depth: depth + 1) }
}

// ── JSON mode: the shape a real `native-shim tree <pid>` would emit ──────────
// Flat node list with parent indices, not nesting: that is what ax-map.mjs has
// to consume, and a flat list keeps the positional-path builder honest because
// it must reconstruct the path rather than being handed one.
func esc(_ s: String) -> String {
    var out = ""
    for c in s.unicodeScalars {
        switch c {
        case "\"": out += "\\\""
        case "\\": out += "\\\\"
        case "\n": out += "\\n"
        case "\t": out += "\\t"
        default:
            if c.value < 0x20 { out += String(format: "\\u%04x", c.value) } else { out.unicodeScalars.append(c) }
        }
    }
    return out
}

func jsonWalk(_ el: AXUIElement, parent: Int, depth: Int, out: inout [String], count: inout Int) {
    if count >= maxNodes { return }
    let me = count
    count += 1
    var f: [String] = ["\"i\":\(me)", "\"parent\":\(parent)", "\"depth\":\(depth)"]
    f.append("\"role\":\"\(esc(str(el, kAXRoleAttribute as String) ?? "?"))\"")
    if let v = str(el, kAXSubroleAttribute as String) { f.append("\"subrole\":\"\(esc(v))\"") }
    if let v = str(el, kAXTitleAttribute as String) { f.append("\"title\":\"\(esc(v))\"") }
    if let v = str(el, kAXDescriptionAttribute as String) { f.append("\"description\":\"\(esc(v))\"") }
    if let v = str(el, "AXIdentifier") { f.append("\"identifier\":\"\(esc(v))\"") }
    if let v = str(el, kAXValueAttribute as String) { f.append("\"value\":\"\(esc(v))\"") }
    if let v = str(el, kAXEnabledAttribute as String) { f.append("\"enabled\":\(v == "1" ? "true" : "false")") }
    if let r = frame(el) {
        f.append("\"rect\":{\"x\":\(Int(r.origin.x)),\"y\":\(Int(r.origin.y)),\"w\":\(Int(r.width)),\"h\":\(Int(r.height))}")
    }
    let acts = actions(el)
    if !acts.isEmpty { f.append("\"actions\":[\(acts.map { "\"\(esc($0))\"" }.joined(separator: ","))]") }
    out.append("{\(f.joined(separator: ","))}")
    for kid in children(el) { jsonWalk(kid, parent: me, depth: depth + 1, out: &out, count: &count) }
}

let app = AXUIElementCreateApplication(pid)
let appName = NSRunningApplication(processIdentifier: pid)?.localizedName ?? "?"

if asJson {
    var nodes: [String] = []
    var n = 0
    jsonWalk(app, parent: -1, depth: 0, out: &nodes, count: &n)
    print("{\"pid\":\(pid),\"app\":\"\(esc(appName))\",\"nodes\":[")
    print(nodes.joined(separator: ",\n"))
    print("]}")
    exit(0)
}

// Windows first, so a thin tree is obviously thin rather than looking like a failure.
var wv: CFTypeRef?
let winStatus = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &wv)
let windows = (wv as? [AXUIElement]) ?? []

print("=== pid \(pid) — \(appName)")
print("windows attribute: \(winStatus == .success ? "ok" : "FAILED (\(winStatus.rawValue))"), \(windows.count) window(s)")
for (i, w) in windows.enumerated() {
    let t = str(w, kAXTitleAttribute as String) ?? "(untitled)"
    let f = frame(w)
    let kids = children(w).count
    print("  window[\(i)] \"\(t)\" children=\(kids) frame=\(f.map { "\(Int($0.origin.x)),\(Int($0.origin.y)) \(Int($0.width))x\(Int($0.height))" } ?? "?")")
}

walk(app, depth: 0)

print("--- totals")
print("nodes: \(total)\(truncated ? " (TRUNCATED at \(maxNodes))" : "")  maxDepth: \(maxDepthSeen)")
print("withAXIdentifier: \(withIdentifier)  withAXTitle: \(withTitle)  withAXDescription: \(withDescription)  withAXValue: \(withValue)")
print("pressable (AXPress): \(pressable)")
print("--- roles")
for (k, v) in roleCounts.sorted(by: { $0.value == $1.value ? $0.key < $1.key : $0.value > $1.value }) {
    print(String(format: "%6d  %@", v, k))
}
