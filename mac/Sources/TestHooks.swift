#if TESTHOOKS
import AppKit
import WebKit

/// Only in test builds (./build.sh test): reads commands from standard input so the app can be checked by a script.
enum TestHooks {
    static func start(_ a: App) {
        DispatchQueue.global().async { while let l = readLine() { DispatchQueue.main.async { run(l, a) } } }
    }
    static func say(_ s: String) { print(s); fflush(stdout) }
    static func run(_ line: String, _ a: App) {
        let p = line.split(separator: " ", maxSplits: 1).map(String.init), arg = p.count > 1 ? p[1] : ""
        switch p.first {
        case "js": a.browser.web.callAsyncJavaScript(arg, arguments: [:], in: nil, in: .page) { r in
            switch r { case .success(let v): say("js " + "\(v)".replacingOccurrences(of: "\n", with: " ")); case .failure(let e): say("js ERR \((e as NSError).userInfo)") } }
        case "bar": say("bar \(a.bar.face)")
        case "menu":
            let m = NSMenu(); a.bar.menuNeedsUpdate(m)
            say("menu " + m.items.map { $0.isSeparatorItem ? "|" : $0.title + ($0.submenu.map { "[" + $0.items.map(\.title).joined(separator: ", ") + "]" } ?? "") }.joined(separator: " / "))
        case "pick":
            let m = NSMenu(); a.bar.menuNeedsUpdate(m)
            let all = m.items + m.items.flatMap { $0.submenu?.items ?? [] }
            if let i = all.first(where: { $0.title.hasPrefix(arg) }), let act = i.action { NSApp.sendAction(act, to: i.target, from: i); say("pick ok") } else { say("pick MISSING") }
        case "badge": say("badge \(NSApp.dockTile.badgeLabel ?? "none")")
        case "sleep": a.willSleep { say("sleep ok") }
        case "wake": a.woke(); say("wake ok")
        case "close": a.browser.window.performClose(nil); say("close visible=\(a.browser.window.isVisible)")
        case "show": a.browser.show(); say("show visible=\(a.browser.window.isVisible)")
        case "windows": say("windows " + NSApp.windows.filter(\.isVisible).map(\.title).joined(separator: ","))
        case "google": a.browser.google(URL(string: arg)!); say("google started")
        case "version": say("version \(Updater.current)")
        case "check": Task { @MainActor in do { say("check " + (try await a.updater.check()?.version ?? "newest")) } catch { say("check ERR \((error as? Updater.Problem)?.text ?? "\(error)")") } }
        case "install": Task { @MainActor in do { try await a.updater.install(a.updater.found!); say("install ok") } catch { say("install ERR \((error as? Updater.Problem)?.text ?? "\(error)")") } }
        case "alert": let w = a.browser.window.attachedSheet; say("alert " + (w.map { v in func t(_ x: NSView) -> [String] { ((x as? NSTextField).map { [$0.stringValue] } ?? []) + ((x as? NSButton).map { ["[" + $0.title + "]"] } ?? []) + x.subviews.flatMap(t) }; return t(v.contentView!).joined(separator: " ").replacingOccurrences(of: "\n", with: " ") } ?? "none"))
        case "press": func b(_ x: NSView) -> NSButton? { if let y = x as? NSButton, y.title == arg { return y }; return x.subviews.lazy.compactMap(b).first }
            if let v = a.browser.window.attachedSheet?.contentView, let y = b(v) { say("press ok"); y.performClick(nil) } else { say("press MISSING") }
        case "finish": let c = arg.split(separator: " ").map(String.init); a.browser.finish(c[0], c[1]); say("finish sent")
        case "notes": UNCheck.list { say("notes " + $0) }
        case "snap": a.browser.web.takeSnapshot(with: nil) { i, _ in
            if let t = i?.tiffRepresentation, let r = NSBitmapImageRep(data: t) { try? r.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: arg)) }; say("snap ok") }
        case "exit": exit(0)
        default: say("?")
        }
    }
}
import UserNotifications
enum UNCheck {
    static func list(_ done: @escaping (String) -> Void) {
        let c = UNUserNotificationCenter.current()
        c.getNotificationSettings { s in c.getDeliveredNotifications { n in done("auth=\(s.authorizationStatus.rawValue) delivered=" + n.map(\.request.content.title).joined(separator: ";")) } }
    }
}
#endif
