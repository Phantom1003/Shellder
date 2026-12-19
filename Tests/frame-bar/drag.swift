// Takes the scroll bar of the frame in a page with the mouse, in the
// system's WebKit, the app's engine, in a window that is on no screen.
// For `Tests/frame-bar.sh`: the page says where the bar is (`__state`),
// the mouse is pressed on it, dragged down and let go, as events given
// to the web view itself (the window is not key and must not be: that
// would take the user's keyboard), and the colour of the page's middle
// in a picture of the view says whether the frame scrolled: the frame
// is sandboxed, nothing can be read out of it. The picture
// (`takeSnapshot`) leaves a frame's own scroll bars out, so how the bar
// looks is not checked here.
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

func finish(_ why: String?) -> Never {
    if let why = why {
        FileHandle.standardError.write("frame bar, the system's bars \(bars): \(why)\n".data(using: .utf8)!)
        exit(1)
    }
    print("frame bar, the system's bars \(bars): the drag scrolled the frame")
    exit(0)
}

/// A mouse event at a point of the page (from its top left corner).
func mouse(_ type: NSEvent.EventType, _ x: Double, _ y: Double) -> NSEvent {
    NSEvent.mouseEvent(
        with: type, location: NSPoint(x: x, y: height - y), modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
        eventNumber: 0, clickCount: 1, pressure: type == .leftMouseDown || type == .leftMouseDragged ? 1 : 0)!
}

func after(_ seconds: Double, _ then: @escaping () -> Void) {
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: then)
}

/// The colour at a point of the page, as "red", "blue" or its numbers.
func colour(_ x: Double, _ y: Double, _ then: @escaping (String) -> Void) {
    view.takeSnapshot(with: nil) { image, _ in
        guard let tiff = image?.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
            let c = bitmap.colorAt(x: Int(x / width * Double(bitmap.pixelsWide)), y: Int(y / height * Double(bitmap.pixelsHigh)))?
                .usingColorSpace(.sRGB)
        else { finish("no picture of the page") }
        let (r, g, b) = (c.redComponent, c.greenComponent, c.blueComponent)
        then(r > 0.8 && b < 0.2 ? "red" : b > 0.8 && r < 0.2 ? "blue" : String(format: "%.2f %.2f %.2f", r, g, b))
    }
}

func drag(_ x: Double, _ from: Double, _ to: Double, _ look: [Double]) {
    colour(look[0], look[1]) { before in
        if before != "red" { finish("the page's top is not what the frame shows first (\(before))") }
        view.mouseMoved(with: mouse(.mouseMoved, x - 60, from))
        view.mouseMoved(with: mouse(.mouseMoved, x, from))
        after(0.2) {
            view.mouseDown(with: mouse(.leftMouseDown, x, from))
            var step = 0
            Timer.scheduledTimer(withTimeInterval: 0.03, repeats: true) { timer in
                step += 1
                view.mouseDragged(with: mouse(.leftMouseDragged, x, from + (to - from) * Double(step) / 10))
                if step < 10 { return }
                timer.invalidate()
                after(0.2) {
                    view.mouseUp(with: mouse(.leftMouseUp, x, to))
                    after(0.3) {
                        colour(look[0], look[1]) { now in
                            finish(now == "blue" ? nil : "a press on the bar dragged to the bottom left the frame where it was (\(now) in its middle)")
                        }
                    }
                }
            }
        }
    }
}

var started = false
Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { timer in
    if started { return }
    if Date() > deadline { finish("the page did not get ready in time") }
    view.evaluateJavaScript("window.__state || ''") { result, _ in
        guard !started, let text = result as? String, !text.isEmpty, let data = text.data(using: .utf8),
            let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return }
        started = true
        if let error = state["error"] as? String { finish("the page said: \(error)") }
        guard let x = state["x"] as? Double, let from = state["from"] as? Double, let to = state["to"] as? Double,
            let look = state["look"] as? [Double], look.count == 2
        else { finish("the page did not say where the bar is: \(text)") }
        // A moment for the frame to be drawn.
        after(0.5) { drag(x, from, to, look) }
    }
}
app.run()
