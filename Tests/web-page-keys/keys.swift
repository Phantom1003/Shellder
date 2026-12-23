// Clicks in a web page's preview and types, in the system's WebKit in a
// window that is on no screen, for `Tests/web-page-keys.sh`: the events
// are given to the web view itself (the window is not key and must not
// be: that would take the user's keyboard). A copy goes to the general
// pasteboard, which is put back as it was.
//
//   swiftc -O keys.swift -o keys && ./keys URL

import AppKit
import WebKit

guard CommandLine.arguments.count > 1, let url = URL(string: CommandLine.arguments[1]) else { exit(2) }
let height = 600.0
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: -4000, y: -4000, width: 900, height: height), styleMask: [.borderless], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
let view = WKWebView(frame: window.contentView!.bounds, configuration: configuration)
view.setValue(false, forKey: "windowOcclusionDetectionEnabled")
window.contentView!.addSubview(view)
window.orderFrontRegardless()
window.makeFirstResponder(view)
view.load(URLRequest(url: url))

var failed = false
func check(_ what: String, _ ok: Bool, _ saw: Any) {
    if ok { print("ok      \(what)") } else { failed = true; print("FAILED  \(what): \(saw)") }
}
/// Let the web view work for a while.
func wait(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }
func ask(_ script: String) -> String {
    var answer: String?
    view.evaluateJavaScript(script) { result, _ in answer = result as? String ?? "" }
    let end = Date().addingTimeInterval(5)
    while answer == nil && Date() < end { wait(0.02) }
    return answer ?? ""
}
func object(_ text: String) -> [String: Any] { (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:] }
func look() -> [String: Any] { object(ask("window.__look()")) }

func mouse(_ type: NSEvent.EventType, _ x: Double, _ y: Double, _ count: Int = 1) -> NSEvent {
    NSEvent.mouseEvent(with: type, location: NSPoint(x: x, y: height - y), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: count, pressure: type == .leftMouseUp ? 0 : 1)!
}
func click(_ x: Double, _ y: Double) {
    view.mouseDown(with: mouse(.leftMouseDown, x, y)); wait(0.05)
    view.mouseUp(with: mouse(.leftMouseUp, x, y)); wait(0.4)
}
/// Held long enough for the page to look at the focus meanwhile.
func drag(_ x: Double, _ y: Double, to: Double) {
    view.mouseDown(with: mouse(.leftMouseDown, x, y)); wait(0.3)
    for i in 1...8 { view.mouseDragged(with: mouse(.leftMouseDragged, x + (to - x) * Double(i) / 8, y)); wait(0.05) }
    view.mouseUp(with: mouse(.leftMouseUp, to, y)); wait(0.4)
}
func key(_ characters: String, _ code: UInt16, _ flags: NSEvent.ModifierFlags = []) {
    for type in [NSEvent.EventType.keyDown, .keyUp] {
        let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
            context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code)!
        if type == .keyDown { if flags.contains(.command) { if !view.performKeyEquivalent(with: e) { view.keyDown(with: e) } } else { view.keyDown(with: e) } } else { view.keyUp(with: e) }
        wait(0.05)
    }
    wait(0.6)
}

let deadline = Date().addingTimeInterval(20)
var state: [String: Any] = [:]
while state.isEmpty && Date() < deadline { wait(0.2); state = object(ask("window.__state || ''")) }
guard let x = state["x"] as? Double, let y = state["y"] as? Double else { print("FAILED  the page: \(state)"); exit(1) }

let board = NSPasteboard.general
let kept = (board.pasteboardItems ?? []).map { item -> NSPasteboardItem in
    let copy = NSPasteboardItem()
    for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
    return copy
}

func putBack() { board.clearContents(); if !kept.isEmpty { board.writeObjects(kept) } }
// Whatever hangs, the clipboard is put back.
Thread.detachNewThread {
    Thread.sleep(forTimeInterval: 90)
    print("FAILED  not done after 90 seconds"); fflush(stdout)
    putBack()
    exit(1)
}

click(x + 400, y + 300)
var saw = look()
check("a click in the page is told to the window's page", (saw["presses"] as? Int ?? 0) >= 1, saw)
key("f", 3, .command)
check("⌘F after a click in the page opens the search", look()["find"] as? Bool == true, look())
key("\u{1b}", 53)
check("Esc closes it", look()["find"] as? Bool == false, look())

click(x + 60, y + 155)
key("f", 3, .command)
check("⌘F after a click on a place that takes the keyboard", look()["find"] as? Bool == true, look())
key("\u{1b}", 53)

_ = ask("window.__reset(); ''")
click(x + 400, y + 300)
let arrow: NSEvent.ModifierFlags = [.function, .numericPad]
key("\u{F701}", 125, arrow)
var top = look()["top"] as? Int ?? -1
check("↓ scrolls the page", top > 10 && top < 200, top)
key(" ", 49)
let page = look()["top"] as? Int ?? -1
check("Space scrolls a page", page > top + 300, page)
key("\u{F701}", 125, arrow.union(.command))
top = look()["top"] as? Int ?? -1
check("⌘↓ goes to the end", top > 5000, top)
key("\u{F700}", 126, arrow.union(.command))
check("⌘↑ goes to the start", look()["top"] as? Int == 0, look())

func place(_ what: String, _ at: Int, back: Bool, forward: Bool) {
    let saw = look(), top = saw["top"] as? Int ?? -1
    check(what, abs(top - at) < 60 && saw["back"] as? Bool == back && saw["forward"] as? Bool == forward, saw)
}
_ = ask("window.__reset(); ''")
click(x + 60, y + 215)
place("a link into the page is followed", 3000, back: true, forward: false)
key("\u{F702}", 123, arrow.union(.command))
place("⌘← goes back to where it was", 0, back: false, forward: true)
key("\u{F703}", 124, arrow.union(.command))
place("⌘→ goes forward again", 3000, back: true, forward: false)
key("\u{F702}", 123, arrow.union(.command))
click(x + 60, y + 215)
place("the same link is followed again", 3000, back: true, forward: false)
key("\u{F702}", 123, arrow.union(.command))

drag(x + 20, y + 32, to: x + 300)
check("text is selected with the mouse", (look()["chosen"] as? String ?? "").contains("needle bold"), look())
board.clearContents()
NSApp.sendAction(#selector(NSText.copy(_:)), to: view, from: nil); wait(0.5)
let text = board.string(forType: .string) ?? "", html = board.string(forType: .html) ?? ""
check("a copy has the page's selection", text.contains("needle bold"), text)
check("and its formatting", html.contains("bold</b>"), html)

func copied() -> (text: String, html: String) {
    board.clearContents()
    NSApp.sendAction(#selector(NSText.copy(_:)), to: view, from: nil); wait(0.5)
    return (board.string(forType: .string) ?? "", board.string(forType: .html) ?? "")
}
// Not from the words still selected: that would drag them, which waits
// for the real mouse to be let go.
click(x + 400, y + 300)
_ = ask("window.__beside(); ''")
drag(x + 20, y + 32, to: x + 300)
var got = copied()
check("a copy is the page's, not what was selected beside it before", got.text.contains("needle bold") && !got.text.contains("beside"), got)
click(x + 400, y + 300)
_ = ask("document.getSelection().removeAllRanges(); window.__choose('web'); ''")
got = copied()
check("a link is copied with its own address", got.html.contains("https://example.com/x") && !got.html.contains("srcdoc"), got)
_ = ask("window.__choose('code', 0, 7); ''")
got = copied()
check("a part of a program keeps its lines", got.text == "one\ntwo" && got.html.contains("<pre"), got)
key("f", 3, .command)
_ = ask("const i = document.querySelector('#box .search input'); i.value = 'sought'; i.select(); ''")
got = copied()
check("a copy in the search field is the field's", got.text == "sought", got)
key("\u{1b}", 53)
click(x + 400, y + 300)
key("a", 0, .command)
check("⌘A selects the page", (look()["chosen"] as? String ?? "").contains("a place"), look())

click(x + 60, y + 95)
key("h", 4); key("i", 34)
check("a field of the page is typed in", look()["field"] as? String == "hi", look())

putBack()
exit(failed ? 1 : 0)
