// Takes the scroll bars of a page with the mouse, in the system's
// WebKit, the app's engine, in a window that is on no screen. For
// `Tests/scroll-bars.sh`: the page says what it checked itself and
// where its bars are (`__state`); for each bar the mouse is pressed on
// it, dragged to its end and let go, as events given to the web view
// itself (the window is not key and must not be: that would take the
// user's keyboard), and the colour of a point of the area in a picture
// of the view says whether it scrolled, red at its start and blue at
// its end. A pointer that only moves reaches no page in such a window:
// that a bar comes out under the pointer is not checked here.
//
//   swiftc -O drag.swift -o drag && ./drag URL [-AppleShowScrollBars Always|WhenScrolling]

import AppKit
import WebKit

let arguments = CommandLine.arguments
guard arguments.count > 1, let url = URL(string: arguments[1]) else {
    FileHandle.standardError.write("usage: drag URL [-AppleShowScrollBars Always|WhenScrolling]\n".data(using: .utf8)!)
    exit(2)
}
let width = 900.0, height = 600.0
let deadline = Date().addingTimeInterval(30)

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(
    contentRect: NSRect(x: -4000, y: -4000, width: width, height: height),
    styleMask: [.borderless], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
let view = WKWebView(frame: window.contentView!.bounds, configuration: configuration)
// A window nobody sees counts as hidden otherwise: no frames, no timers.
view.setValue(false, forKey: "windowOcclusionDetectionEnabled")
window.contentView!.addSubview(view)
window.orderFrontRegardless()
view.load(URLRequest(url: url))

let bars = NSScroller.preferredScrollerStyle == .legacy ? "shown always" : "shown while scrolling"
var failed = false

func say(_ what: String, _ wrong: String?) {
    if let wrong = wrong {
        failed = true
        FileHandle.standardError.write("FAILED  \(what): \(wrong)\n".data(using: .utf8)!)
    } else {
        print("ok      \(what)")
    }
}

func stop(_ why: String) -> Never {
    FileHandle.standardError.write("scroll bars: \(why)\n".data(using: .utf8)!)
    exit(1)
}

/// A mouse event at a point of the page (from its top left corner).
func mouse(_ type: NSEvent.EventType, _ at: [Double]) -> NSEvent {
    NSEvent.mouseEvent(
        with: type, location: NSPoint(x: at[0], y: height - at[1]), modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
        eventNumber: 0, clickCount: 1, pressure: type == .leftMouseDown || type == .leftMouseDragged ? 1 : 0)!
}

func after(_ seconds: Double, _ then: @escaping () -> Void) {
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: then)
}

/// The colour at a point of the page, as "red", "blue" or its numbers.
func colour(_ at: [Double], _ then: @escaping (String) -> Void) {
    view.takeSnapshot(with: nil) { image, _ in
        guard let tiff = image?.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
            let c = bitmap.colorAt(x: Int(at[0] / width * Double(bitmap.pixelsWide)), y: Int(at[1] / height * Double(bitmap.pixelsHigh)))?
                .usingColorSpace(.sRGB)
        else { stop("no picture of the page") }
        let (r, g, b) = (c.redComponent, c.greenComponent, c.blueComponent)
        then(r > 0.8 && b < 0.2 ? "red" : b > 0.8 && r < 0.2 ? "blue" : String(format: "%.2f %.2f %.2f", r, g, b))
    }
}

/// The drags one after the other, then the end.
func drag(_ rest: ArraySlice<[String: Any]>) {
    guard let next = rest.first else { exit(failed ? 1 : 0) }
    guard let what = next["what"] as? String, let from = next["from"] as? [Double], let to = next["to"] as? [Double],
        let look = next["look"] as? [Double], from.count == 2, to.count == 2, look.count == 2
    else { stop("the page named a drag without its points") }
    let name = "\(what), the system's bars \(bars)"
    colour(look) { before in
        if before != "red" {
            say(name, "its start is not what the area shows first (\(before))")
            return drag(rest.dropFirst())
        }
        view.mouseMoved(with: mouse(.mouseMoved, from))
        after(0.2) {
            view.mouseDown(with: mouse(.leftMouseDown, from))
            var step = 0
            Timer.scheduledTimer(withTimeInterval: 0.03, repeats: true) { timer in
                step += 1
                let k = Double(step) / 10
                view.mouseDragged(with: mouse(.leftMouseDragged, [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k]))
                if step < 10 { return }
                timer.invalidate()
                after(0.2) {
                    view.mouseUp(with: mouse(.leftMouseUp, to))
                    after(0.3) {
                        colour(look) { now in
                            say(name, now == "blue" ? nil : "a press on its bar dragged to the end left it where it was (\(now) in its middle)")
                            drag(rest.dropFirst())
                        }
                    }
                }
            }
        }
    }
}

/// The clicks one after the other, then the drags.
func click(_ rest: ArraySlice<[String: Any]>, _ then: @escaping () -> Void) {
    guard let next = rest.first else { return then() }
    guard let what = next["what"] as? String, let at = next["at"] as? [Double], at.count == 2, let opened = next["opened"] as? [String]
    else { stop("the page named a click without its point") }
    view.mouseMoved(with: mouse(.mouseMoved, at))
    after(0.2) {
        view.mouseDown(with: mouse(.leftMouseDown, at))
        after(0.05) {
            view.mouseUp(with: mouse(.leftMouseUp, at))
            after(0.5) {
                view.evaluateJavaScript("window.__opened") { result, _ in
                    let saw = result as? [String] ?? []
                    say("\(what), the system's bars \(bars)", saw == opened ? nil : "opened \(saw)")
                    click(rest.dropFirst(), then)
                }
            }
        }
    }
}

var started = false
Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { timer in
    if started { return }
    if Date() > deadline { stop("the page did not get ready in time") }
    view.evaluateJavaScript("window.__state || ''") { result, _ in
        guard !started, let text = result as? String, !text.isEmpty, let data = text.data(using: .utf8),
            let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return }
        started = true
        if let error = state["error"] as? String { stop("the page said: \(error)") }
        for check in state["checks"] as? [[String: Any]] ?? [] {
            say(check["what"] as? String ?? "?", check["ok"] as? Bool == true ? nil : check["saw"] as? String ?? "?")
        }
        // A moment for the frame to be drawn.
        after(0.5) {
            click(ArraySlice(state["clicks"] as? [[String: Any]] ?? [])) { drag(ArraySlice(state["drags"] as? [[String: Any]] ?? [])) }
        }
    }
}
app.run()
