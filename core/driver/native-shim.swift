// The cursor shim for the native ImGui driver.
//
// A browser draws its own cursor into the page (core/cursor.mjs injects one).
// A native window has no page to inject into, so herocap moves the REAL macOS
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
    // "on the Space you are looking at", which is the same thing herocap films.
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
    if argv[0] == "frame", argv.count == 2, let pid = pid_t(argv[1]) {
        if let f = frame(pid: pid) { print(f); exit(0) }
        print("err \(windowFault(pid: pid))"); exit(1)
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
