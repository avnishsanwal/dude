import AppKit

/// The menu bar item: today's status and the running timer at a glance, with check-in, breaks and check-out.
final class MenuBar: NSObject, NSMenuDelegate {
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var shown = ""
    var state = DayState() { didSet { if state != oldValue { refresh() } } }
    var run: ((String, String?) -> Void)?
    var openTask: ((String) -> Void)?
    var newTask: (() -> Void)?
    var openWindow: (() -> Void)?
    var update: (version: String, go: () -> Void)?

    override init() {
        super.init()
        let m = NSMenu(); m.delegate = self; m.autoenablesItems = false
        item.menu = m
        item.button?.imagePosition = .imageLeading
        item.button?.font = .monospacedDigitSystemFont(ofSize: NSFont.systemFontSize(for: .small) + 1, weight: .regular)
        refresh()
        let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.refresh() }
        t.tolerance = 0.3
        RunLoop.main.add(t, forMode: .common)
    }

    /// (symbol, text beside it, what VoiceOver and the tooltip say)
    var face: (String, String, String) {
        guard state.on else { return ("circle.dashed", "", "Dude: not signed in") }
        if let b = state.brk { let t = DayState.ms(since: b.start); return ("cup.and.saucer.fill", DayState.short(t), "\(b.name): \(DayState.long(t))") }
        if let t = state.tm?.first, state.st == "in" {
            let e = DayState.ms(since: t.start); return ("play.circle.fill", DayState.short(e), "\(t.id) \(t.title): \(DayState.long(e))")
        }
        switch state.st {
        case "in": return ("checkmark.circle", "", "Checked in: \(DayState.long(state.workedMs)) worked")
        case "out": return ("moon", "", "Checked out: \(DayState.long(state.workedMs)) worked")
        case "leave": return ("sun.max", "", "On leave today")
        default: return ("circle", "", "Not checked in yet")
        }
    }

    private func refresh() {
        let f = face, key = f.0 + f.1 + f.2
        guard key != shown, let b = item.button else { return }
        shown = key
        let img = NSImage(systemSymbolName: f.0, accessibilityDescription: f.2); img?.isTemplate = true
        b.image = img
        b.title = f.1.isEmpty ? "" : " " + f.1
        b.toolTip = f.2
        b.setAccessibilityLabel(f.2)
    }

    func menuNeedsUpdate(_ m: NSMenu) {
        m.removeAllItems()
        if let update { add(m, "Update to Dude \(update.version)", "arrow.down.circle.fill", update.go); m.addItem(.separator()) }
        let head = NSMenuItem(title: face.2, action: nil, keyEquivalent: ""); head.isEnabled = false
        if state.on, state.st == "in" { head.title = "Working: \(DayState.long(state.workedMs)) today" }
        m.addItem(head)
        if state.on {
            for t in state.tm ?? [] {
                let name = t.title.count > 42 ? t.title.prefix(41) + "…" : Substring(t.title)
                add(m, "\(t.id)  \(name)  ·  \(DayState.long(DayState.ms(since: t.start)))", "play.fill") { [weak self] in self?.openTask?(t.id) }
            }
            m.addItem(.separator())
            switch state.st {
            case "none": add(m, "Check In", "arrow.right.circle") { [weak self] in self?.run?("checkin", nil) }
            case "break":
                add(m, "Resume Work", "play.circle") { [weak self] in self?.run?("resume", nil) }
                add(m, "Check Out", "arrow.left.circle") { [weak self] in self?.run?("checkout", nil) }
            case "in":
                let b = NSMenuItem(title: "Take a Break", action: nil, keyEquivalent: "")
                b.image = NSImage(systemSymbolName: "cup.and.saucer", accessibilityDescription: nil)
                if let kinds = state.brks, !kinds.isEmpty {
                    let sub = NSMenu(); sub.autoenablesItems = false
                    for k in kinds { add(sub, k.mn > 0 ? "\(k.n)  ·  \(k.mn) min" : k.n, nil) { [weak self] in self?.run?("brk", k.k) } }
                    b.submenu = sub
                } else { b.title = "Break Time Used for Today"; b.isEnabled = false }
                m.addItem(b)
                add(m, "Check Out", "arrow.left.circle") { [weak self] in self?.run?("checkout", nil) }
            default: break
            }
            m.addItem(.separator())
            let n = add(m, "New Task…", "plus.circle") { [weak self] in self?.newTask?() }
            n.keyEquivalent = "n"; n.keyEquivalentModifierMask = [.control, .option]
        }
        let unread = state.unread ?? 0
        add(m, unread > 0 ? "Open Dude  (\(unread) unread)" : "Open Dude", "macwindow") { [weak self] in self?.openWindow?() }
        m.addItem(.separator())
        m.addItem(NSMenuItem(title: "Quit Dude", action: #selector(NSApplication.terminate(_:)), keyEquivalent: ""))
    }

    @discardableResult
    private func add(_ m: NSMenu, _ title: String, _ symbol: String?, _ go: @escaping () -> Void) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: #selector(hit(_:)), keyEquivalent: "")
        i.target = self; i.representedObject = go
        if let symbol { i.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil) }
        m.addItem(i); return i
    }
    @objc private func hit(_ i: NSMenuItem) { (i.representedObject as? () -> Void)?() }
}
