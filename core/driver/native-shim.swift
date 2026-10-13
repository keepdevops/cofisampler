// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
// The cursor shim for the native ImGui driver.
//
// A browser draws its own cursor into the page (core/cursor.mjs injects one).
// A native window has no page to inject into, so cofisample moves the REAL macOS
// pointer and films it with avfoundation's -capture_cursor. That is also why
// this exists at all: driving the app through its own internals would teleport
// state in with no visible interaction, and a video where nothing appears to be
// pressed is the failure mode the whole native path is trying to avoid.
//
// Long-lived and line-driven on stdin: compiling takes seconds and `swift
// file.swift` pays it per invocation, which would be seconds per BEAT. One
// process runs for the whole capture.
//
//   raise <pid>       bring an app to the front, and confirm it got there
//   move  <x> <y>     glide, ~30 steps, eased
//   click <x> <y>     glide, pause, press, release
//   pos               report where the pointer is
//
// Plus one-shot commands (no stdin loop, argv only): frame <pid>, tree <pid>
// [maxNodes], focus, pidfor <bundleId>, trusted. See the dispatch near the
// bottom of this file.
//
// Every command answers with one line beginning `ok` or `err`, because a driver
// that cannot tell a completed move from a dropped one will happily click on
// nothing — which is exactly what happened when CGEvent posts were being
// dropped for want of Accessibility permission and the log said "clicked".

import AppKit
import CoreGraphics
import Foundation

/// Move in eased steps rather than jumping.
///
/// Not decoration: a pointer that teleports reads as a script, and the question
/// this driver exists to answer is whether the result looks operated.
func glide(to target: CGPoint, steps: Int = 30) {
    let from = CGEvent(source: nil)?.location ?? .zero
    for i in 1...steps {
        let t = Double(i) / Double(steps)
        let e = t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2
        let p = CGPoint(x: from.x + (target.x - from.x) * e,
                        y: from.y + (target.y - from.y) * e)
        CGEvent(mouseEventSource: nil, mouseType: .mouseMoved,
                mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
        usleep(8000)
    }
}

/// Where the pointer is, once the window server has caught up.
///
/// Reading CGEvent location immediately after posting returns the position
/// BEFORE the event was processed, so the arrival check failed on a move that
/// had in fact landed — intermittently, which is the worst kind. It reported
/// "cursor did not reach 172,77 — it is at 162.2,68.3", ten pixels short of a
/// target the final glide step had posted exactly. Poll instead of guessing a
/// sleep: it returns as soon as it agrees, and gives up quickly if it never does.
func settled(at target: CGPoint, timeout: Double = 0.5) -> CGPoint {
    let deadline = Date().addingTimeInterval(timeout)
    var now = CGEvent(source: nil)?.location ?? .zero
    while Date() < deadline {
        if abs(now.x - target.x) < 2 && abs(now.y - target.y) < 2 { return now }
        usleep(20_000)
        now = CGEvent(source: nil)?.location ?? .zero
    }
    return now
}

func click(at p: CGPoint) {
    glide(to: p)
    usleep(120_000)   // the pause a person makes before pressing
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown,
            mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(90_000)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp,
            mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
}

/// Scroll under the pointer, in small steps.
///
/// The pointer is moved there first and left there: a scroll event goes to
/// whatever is under the cursor, not to whatever is focused, so a scroll with
/// the pointer somewhere else silently scrolls the wrong view — and on camera
/// it looks like nothing happened.
///
/// Line-scroll units rather than pixels, because that is what a trackpad or
/// wheel sends and what apps tune their momentum for. Small steps repeated,
/// rather than one large jump, so the recording shows movement instead of a
/// teleport — the same reason glide() exists.
func scroll(at p: CGPoint, ticks: Int) {
    glide(to: p)
    usleep(80_000)
    let step = ticks < 0 ? -1 : 1
    for _ in 0..<abs(ticks) {
        CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1,
                wheel1: Int32(step), wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
        usleep(40_000)
    }
}

/// Bring an app forward and WAIT until it is actually there.
///
/// The finding that cost two takes: a click on an inactive macOS window is
/// consumed activating the window and never reaches the widget — while the
/// cursor still hovers and the control still draws its highlight, so the frame
/// looks exactly as though the press landed. Asking and sleeping a fixed guess
/// is not enough; the raise has to be confirmed before anything is pressed.
/// Raised through the ACCESSIBILITY API, not NSRunningApplication.
///
/// `activate()` quietly does nothing from here: macOS only lets an app bring
/// another one forward if the caller is itself active, and this shim is a
/// command-line tool that never becomes active. It returned success and left
/// the window exactly where it was. Setting AXFrontmost works because
/// Accessibility trust is already required to move the pointer at all — and it
/// is also how the state is READ back, so the confirmation cannot disagree with
/// the mechanism.
func raise(pid: pid_t, timeout: Double = 4.0) -> Bool {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetAttributeValue(app, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    // Raise the window too: an app can be frontmost while the window someone
    // wants filmed is still behind another of its own.
    var windows: CFTypeRef?
    if AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &windows) == .success,
       let list = windows as? [AXUIElement], let first = list.first {
        AXUIElementPerformAction(first, kAXRaiseAction as CFString)
    }
    NSRunningApplication(processIdentifier: pid)?.activate(options: [.activateAllWindows])

    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        var front: CFTypeRef?
        if AXUIElementCopyAttributeValue(app, kAXFrontmostAttribute as CFString, &front) == .success,
           (front as? Bool) == true { return true }
        if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { return true }
        usleep(80_000)
    }
    return false
}

/// The on-screen frame of a process's largest window, as JSON.
///
/// Here rather than in JavaScript-for-Automation because this process already
/// links AppKit, and the JXA version had to be parsed out of an osascript
/// string — which failed silently and returned an empty document.
func frame(pid: pid_t) -> String? {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                          kCGNullWindowID) as? [[String: Any]] ?? []
    let mine = list.filter { ($0[kCGWindowOwnerPID as String] as? pid_t) == pid }
    let rects: [[String: CGFloat]] = mine.compactMap { $0[kCGWindowBounds as String] as? [String: CGFloat] }
    // The biggest: an app can own a menu-bar item or a shadow window, and
    // filming a 1x1 one produces a video of nothing at all.
    guard let best = rects.max(by: { ($0["Width"]! * $0["Height"]!) < ($1["Width"]! * $1["Height"]!) }),
          let w = best["Width"], let h = best["Height"], w > 1, h > 1 else { return nil }
    return "{\"x\":\(best["X"]!),\"y\":\(best["Y"]!),\"w\":\(w),\"h\":\(h)}"
}

/// WHY there is no on-screen frame — hidden, minimised, off-Space, or no window.
///
/// Four causes with four different fixes, and from Node they are
/// indistinguishable: `frame` simply returns nil for all of them. Doctor used
/// to bridge that gap by guessing from the widget count, which was wrong in the
/// two most common cases, so the distinction is drawn HERE where it can
/// actually be observed.
///
/// Note what is deliberately NOT consulted: whether the bridge is answering. A
/// minimised ImGui app keeps rendering and keeps serving widgets.
func windowFault(pid: pid_t) -> String {
    if NSRunningApplication(processIdentifier: pid)?.isHidden == true {
        return "the app is hidden (⌘H) — unhide it from the Dock, or ⌘Tab to it"
    }

    // AXMinimized is per-window and needs the Accessibility grant. Without the
    // grant this silently finds nothing, which is why it is not the only check.
    let app = AXUIElementCreateApplication(pid)
    var windows: CFTypeRef?
    if AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &windows) == .success,
       let list = windows as? [AXUIElement] {
        for w in list {
            var min: CFTypeRef?
            if AXUIElementCopyAttributeValue(w, kAXMinimizedAttribute as CFString, &min) == .success,
               (min as? Bool) == true {
                return "the window is minimised — click it in the Dock to restore it"
            }
        }
    }

    // A window the window server knows about but does not report as on-screen
    // is on another Space or fully off the display. optionOnScreenOnly means
    // "on the Space you are looking at", which is the same thing cofisample films.
    let all = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements],
                                         kCGNullWindowID) as? [[String: Any]] ?? []
    let mine = all.filter { ($0[kCGWindowOwnerPID as String] as? pid_t) == pid }
    let real = mine.filter {
        let b = $0[kCGWindowBounds as String] as? [String: CGFloat] ?? [:]
        return (b["Width"] ?? 0) > 1 && (b["Height"] ?? 0) > 1
    }
    if !real.isEmpty {
        return "the window is on another Space, or entirely off the display — "
            + "switch to the desktop it is on"
    }
    return "the app has no window at all"
}

setbuf(stdout, nil)

// One-shot mode, for the questions that need no pointer and therefore no
// ── Reading the accessibility tree ───────────────────────────────────────────
//
// The ImGui driver learns what is on screen from a C++ bridge the application
// vendors. A driver for an app that never agreed to be filmed has to ask macOS
// instead, and macOS already publishes a widget tree for every process.
//
// What it publishes is the WHOLE tree, which is the hazard: rows scrolled out
// of a table and items of closed menus are all reported, with stale or zero
// rects. Nothing is filtered here — ax-map.mjs does that, where it is pure and
// testable against a recorded tree. This half only reports faithfully.

/// One string attribute, or nil when absent or empty.
///
/// Empty is folded into nil deliberately: AX reports "" for an attribute a
/// control does not set, and a caller that has to test for both writes the
/// check wrong once and then trusts it forever.
func str(_ el: AXUIElement, _ attr: String) -> String? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success else { return nil }
    if let s = v as? String { return s.isEmpty ? nil : s }
    if let n = v as? NSNumber { return n.stringValue }
    return nil
}

func axChildren(_ el: AXUIElement) -> [AXUIElement] {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &v) == .success,
          let kids = v as? [AXUIElement] else { return [] }
    return kids
}

func axActions(_ el: AXUIElement) -> [String] {
    var v: CFArray?
    guard AXUIElementCopyActionNames(el, &v) == .success, let a = v as? [String] else { return [] }
    return a
}

/// An element's own rect, which is NOT the window rect `frame(pid:)` reports.
func axRect(_ el: AXUIElement) -> CGRect? {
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

/// JSON string escaping. Hand-rolled because the alternative is JSONSerialization
/// over a dictionary tree, and a label containing a lone surrogate or a control
/// character would throw there — losing the whole tree over one bad widget.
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

/// The tree as a FLAT node list with parent indices, not as nesting.
///
/// Flat because ax-map.mjs has to reconstruct positional paths itself: the path
/// is what identifies a control when the app sets no AXIdentifier, and a mapper
/// handed a ready-made nesting would borrow a path it did not derive. Deriving
/// it is what lets the same code prove the path resolves to exactly one node.
func walkTree(_ el: AXUIElement, parent: Int, depth: Int, cap: Int,
              out: inout [String], count: inout Int) {
    if count >= cap { return }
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
    if let r = axRect(el) {
        f.append("\"rect\":{\"x\":\(Int(r.origin.x)),\"y\":\(Int(r.origin.y)),"
            + "\"w\":\(Int(r.width)),\"h\":\(Int(r.height))}")
    }
    let acts = axActions(el)
    if !acts.isEmpty { f.append("\"actions\":[\(acts.map { "\"\(esc($0))\"" }.joined(separator: ","))]") }

    out.append("{\(f.joined(separator: ","))}")
    for kid in axChildren(el) { walkTree(kid, parent: me, depth: depth + 1, cap: cap, out: &out, count: &count) }
}

/// Ask an element to scroll itself into view.
///
/// Identified by the index `tree` gave it, NOT by the role-ordinal path
/// ax-map.mjs builds. Resolving a path here would mean writing ax-map's path
/// logic a second time, in another language, and keeping the two in step
/// forever — the duplication this codebase has been bitten by before. The walk
/// below is the same deterministic depth-first walk `tree` performs, so the
/// index is a handle the shim already knows how to produce.
///
/// Measured before this was written: `AXScrollToVisible` is advertised by NONE
/// of the 660 nodes across three real applications, and performing it anyway
/// succeeded on 1 of 12 elements inside real scroll areas. So this is
/// opportunistic by design. The caller must treat failure as ordinary and say
/// something useful about it, not retry or work around it.
/// - Returns: nil when there is no such node, so the caller can tell "the tree
///   moved under us" from "the app declined to scroll". Same exit code, very
///   different cause: the first means the probe and this call disagree about
///   the tree and a retry might work, the second is simply how most of AppKit
///   behaves and no retry will help.
func scrollToVisible(pid: pid_t, index: Int) -> Bool? {
    var found: AXUIElement?
    var n = 0
    func seek(_ el: AXUIElement) {
        if found != nil { return }
        if n == index { found = el; return }
        n += 1
        for kid in axChildren(el) { seek(kid) }
    }
    seek(AXUIElementCreateApplication(pid))
    guard let el = found else { return nil }
    return AXUIElementPerformAction(el, "AXScrollToVisible" as CFString) == .success
}

func treeJson(pid: pid_t, cap: Int) -> String {
    let app = AXUIElementCreateApplication(pid)
    let name = NSRunningApplication(processIdentifier: pid)?.localizedName ?? ""
    var nodes: [String] = []
    var n = 0
    walkTree(app, parent: -1, depth: 0, cap: cap, out: &nodes, count: &n)
    return "{\"pid\":\(pid),\"app\":\"\(esc(name))\",\"nodes\":[\(nodes.joined(separator: ","))]}"
}

/// Whoever is frontmost right now, whatever process owns it.
///
/// System-wide rather than scoped to a pid, and that is the whole point. A
/// tinyfd file panel is opened with popen("osascript …"), so the dialog belongs
/// to a DIFFERENT process: asked about the app's own pid, AX sees nothing at all
/// and a frozen app looks merely idle. This is how cofisample can tell "the app
/// stopped changing" from "something else took the screen".
func focusJson() -> String {
    // NSWorkspace, NOT AXUIElementCreateSystemWide + kAXFocusedApplicationAttribute.
    //
    // The design specified the AX route; measured on macOS 26 it returns
    // kAXErrorAttributeUnsupported (-25204) — the system-wide element does not
    // answer that attribute at all, so the AX version reported pid 0 for every
    // call and would have declared "nothing has focus" during the exact freeze
    // it exists to detect. NSWorkspace answers the same question, needs no
    // Accessibility grant, and cannot regress the same way.
    guard let front = NSWorkspace.shared.frontmostApplication else {
        return "{\"pid\":0,\"name\":\"\",\"windowTitle\":\"\"}"
    }
    let owner = front.processIdentifier
    let name = front.localizedName ?? ""

    // The window title still comes from AX, scoped to that pid — there is no
    // other source for it. Absent is normal, not an error: a process showing an
    // untitled panel has focus just as much as one showing a document window.
    var title = ""
    var winRef: CFTypeRef?
    let app = AXUIElementCreateApplication(owner)
    if AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &winRef) == .success,
       let w = winRef, CFGetTypeID(w) == AXUIElementGetTypeID() {
        title = str(w as! AXUIElement, kAXTitleAttribute as String) ?? ""
    }
    return "{\"pid\":\(owner),\"name\":\"\(esc(name))\",\"windowTitle\":\"\(esc(title))\"}"
}

// Accessibility grant — asking where a window is should not require permission
// to move the mouse.
if CommandLine.arguments.count > 1 {
    let argv = Array(CommandLine.arguments.dropFirst())
    // Asking whether the pointer COULD be moved must not require permission to
    // move it — doctor has to be able to report a missing grant as the problem
    // rather than failing to run at all.
    if argv[0] == "trusted" {
        print(AXIsProcessTrusted() ? "yes" : "no"); exit(0)
    }
    // Display size without talking to Finder — `tell application "Finder"`
    // activates Finder, and Stage Manager then parks the app being filmed.
    if argv[0] == "screensize" {
        let f = NSScreen.main?.frame ?? .zero
        print("{\"w\":\(Int(f.width)),\"h\":\(Int(f.height))}"); exit(0)
    }
    if argv[0] == "frame", argv.count == 2, let pid = pid_t(argv[1]) {
        if let f = frame(pid: pid) { print(f); exit(0) }
        print("err \(windowFault(pid: pid))"); exit(1)
    }
    // Which process(es) answer to a bundle identifier — the ax driver's way of
    // turning `driver.bundleId` into a pid. NSRunningApplication, not
    // `osascript … System Events`: that round trip measured ~200ms and needs the
    // Automation permission granted separately from Accessibility, while this
    // links AppKit already and answers instantly with none. An ARRAY, not one
    // pid: the caller has to be able to refuse "two are running" rather than
    // guess, and a plain string return could not express that.
    //
    // No trust guard: asking which process is running must not require the
    // Accessibility grant that driving it does — see "frame" just above, and
    // "trusted" below, for the same reasoning.
    if argv[0] == "pidfor", argv.count == 2 {
        let pids = NSRunningApplication.runningApplications(withBundleIdentifier: argv[1])
            .map { String($0.processIdentifier) }.joined(separator: ",")
        print("{\"pids\":[\(pids)]}"); exit(0)
    }
    // Both of these DO need the grant — reading another process's tree is
    // exactly what Accessibility gates — so they are checked here rather than
    // riding on the general guard below, which would print a line-protocol
    // greeting a one-shot caller is not reading.
    if argv[0] == "tree", argv.count >= 2, let pid = pid_t(argv[1]) {
        guard AXIsProcessTrusted() else {
            print("err not trusted for Accessibility — grant it to this terminal in "
                + "System Settings > Privacy & Security > Accessibility")
            exit(2)
        }
        // Capped so a pathological tree cannot hang a capture. Electron reports
        // thousands of nodes once AXManualAccessibility is set; a real Cocoa app
        // is in the hundreds.
        let cap = argv.count >= 3 ? (Int(argv[2]) ?? 6000) : 6000
        print(treeJson(pid: pid, cap: cap)); exit(0)
    }
    if argv[0] == "scrollto", argv.count == 3, let pid = pid_t(argv[1]), let idx = Int(argv[2]) {
        guard AXIsProcessTrusted() else {
            print("err not trusted for Accessibility — grant it to this terminal in "
                + "System Settings > Privacy & Security > Accessibility")
            exit(2)
        }
        // Exit 1 rather than 2 on refusal: the caller distinguishes "the app
        // would not scroll" (ordinary, and common) from "this machine cannot
        // drive anything" (a setup problem worth stopping for).
        switch scrollToVisible(pid: pid, index: idx) {
        case .some(true):  print("ok scrolled"); exit(0)
        case .some(false): print("err the element would not scroll itself into view"); exit(1)
        case .none:        print("err no element \(idx) in this tree — it has changed since it was probed"); exit(1)
        }
    }
    if argv[0] == "focus" {
        guard AXIsProcessTrusted() else {
            print("err not trusted for Accessibility — grant it to this terminal in "
                + "System Settings > Privacy & Security > Accessibility")
            exit(2)
        }
        print(focusJson()); exit(0)
    }
    print("err unknown one-shot command"); exit(1)
}

guard AXIsProcessTrusted() else {
    print("err not trusted for Accessibility — grant it to this terminal in "
        + "System Settings > Privacy & Security > Accessibility. Without it every "
        + "CGEvent post is dropped silently and the capture films an untouched app")
    exit(2)
}
print("ok ready")

while let line = readLine(strippingNewline: true) {
    let parts = line.split(separator: " ").map(String.init)
    guard let verb = parts.first else { continue }
    switch verb {
    case "raise":
        guard parts.count == 2, let pid = Int32(parts[1]) else { print("err raise <pid>"); break }
        print(raise(pid: pid) ? "ok raised" : "err could not bring pid \(pid) to the front")
    case "scroll":
        guard parts.count == 4, let x = Double(parts[1]), let y = Double(parts[2]),
              let ticks = Int(parts[3]) else { print("err scroll <x> <y> <ticks>"); break }
        scroll(at: CGPoint(x: x, y: y), ticks: ticks)
        print("ok scrolled")
    case "move", "click":
        guard parts.count == 3, let x = Double(parts[1]), let y = Double(parts[2]) else {
            print("err \(verb) <x> <y>"); break
        }
        let p = CGPoint(x: x, y: y)
        if verb == "click" { click(at: p) } else { glide(to: p) }
        let now = settled(at: p)
        // Confirm the pointer actually arrived. A dropped post leaves it where
        // it was, and reporting success there is how a take of an untouched app
        // gets filed as a good one.
        print(abs(now.x - x) < 2 && abs(now.y - y) < 2
              ? "ok \(now.x) \(now.y)"
              : "err cursor did not reach \(x),\(y) — it is at \(now.x),\(now.y)")
    case "esc":
        // Dismiss whatever is open. State carries over between captures: one run
        // left the View menu open, and the next run's click on View CLOSED it —
        // which is a real change, so verification passed while the video showed a
        // menu shutting. Consecutive captures alternated, which reads as flakiness
        // and is not.
        for down in [true, false] {
            CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: down)?
                .post(tap: .cghidEventTap)
            usleep(30_000)
        }
        print("ok escaped")
    case "type":
        // Everything after the verb, spaces and all — a prompt is a sentence.
        let text = String(line.dropFirst("type ".count))
        if text.isEmpty { print("err type <text>"); break }
        // Unicode strings rather than virtual key codes: a key code depends on
        // the active keyboard layout, so a hard-coded one types the wrong
        // letter on a non-US layout and the video shows gibberish.
        for ch in text {
            for down in [true, false] {
                guard let e = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else { continue }
                var utf16 = Array(String(ch).utf16)
                e.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
                e.post(tap: .cghidEventTap)
            }
            // A per-character pause: this is filmed, and text appearing all at
            // once reads as a paste rather than as someone using the app.
            usleep(45_000)
        }
        print("ok typed \(text.count)")
    case "enter":
        for down in [true, false] {
            CGEvent(keyboardEventSource: nil, virtualKey: 36, keyDown: down)?
                .post(tap: .cghidEventTap)
            usleep(30_000)
        }
        print("ok entered")
    case "pos":
        let p = CGEvent(source: nil)?.location ?? .zero
        print("ok \(p.x) \(p.y)")
    case "quit":
        exit(0)
    default:
        print("err unknown command \"\(verb)\"")
    }
}
