import AppKit
import Carbon.HIToolbox
import ServiceManagement
import UserNotifications

final class App: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate, NSMenuItemValidation {
    let browser = Browser(), bar = MenuBar(), power = Power(), updater = Updater()
    private var updating = false
    private var offered: (version: String, at: Date)?
    private var awake: NSObjectProtocol?
    private(set) var sleptAt: Double?     // set from the moment the Mac sleeps until it wakes
    private var unsent = false            // the break couldn't be saved before sleeping
    private var asked = false

    func applicationDidFinishLaunching(_ n: Notification) {
        NSApp.mainMenu = mainMenu()
        // timers must keep running in the background; this doesn't stop the Mac from sleeping
        awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Keeping attendance up to date")
        UNUserNotificationCenter.current().delegate = self

        browser.onState = { [weak self] s in self?.apply(s) }
        browser.onNotify = { [weak self] id, t, b in self?.notify(id, t, b) }
        bar.openWindow = { [weak self] in self?.browser.show() }
        bar.openTask = { [weak self] id in self?.browser.show(); self?.browser.call("DudeApp.open(id)", ["id": id]) }
        bar.newTask = { [weak self] in self?.newTask() }
        bar.run = { [weak self] a, id in
            self?.woke()
            self?.browser.call("return DudeApp.act(a,id)", ["a": a, "id": id ?? ""])
        }
        power.onSleep = { [weak self] done in self?.willSleep(done) ?? done() }
        power.onWake = { [weak self] in self?.woke() }
        power.start()
        // a sync every 45 seconds even if macOS slows down the hidden page
        let beat = Timer(timeInterval: 45, repeats: true) { [weak self] _ in if let s = self, s.sleptAt == nil { s.browser.call("DudeApp.beat()") } }
        RunLoop.main.add(beat, forMode: .common)
        hotKey()
        updater.onFound = { [weak self] i in self?.bar.update = (i.version, { self?.update(i) }) }
        let look = Timer(timeInterval: 4 * 3600, repeats: true) { [weak self] _ in self?.lookForUpdate() }
        look.tolerance = 600
        RunLoop.main.add(look, forMode: .common)
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.lookForUpdate() }

        browser.home()
        let login = NSAppleEventManager.shared().currentAppleEvent?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
        if !login { browser.show() } // opened at login: stay in the menu bar
        #if TESTHOOKS
        TestHooks.start(self)
        #endif
    }

    func apply(_ s: DayState) {
        bar.state = s
        let n = s.unread ?? 0
        NSApp.dockTile.badgeLabel = n > 0 ? (n > 99 ? "99+" : "\(n)") : nil
        if s.on, !asked { asked = true; UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in } }
    }

    // MARK: sleep and wake
    func willSleep(_ done: @escaping () -> Void) {
        guard sleptAt == nil else { return done() }
        let at = (Date().timeIntervalSince1970 * 1000).rounded()
        sleptAt = at; unsent = true
        browser.call("return await DudeApp.sleep(at)", ["at": at]) { [weak self] ok in if ok, self?.sleptAt == at { self?.unsent = false }; done() }
    }
    func woke() {
        guard let at = sleptAt else { return }
        let late = unsent
        sleptAt = nil; unsent = false
        report(late ? at : nil, tries: 6)
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in self?.lookForUpdate() }
    }
    /// Wi-Fi often needs a few seconds after waking, so this tries again.
    private func report(_ at: Double?, tries: Int) {
        browser.call("return await DudeApp.wake(at)", ["at": at ?? 0]) { [weak self] ok in
            guard !ok, at != nil, tries > 1 else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { if let s = self, s.sleptAt == nil { s.report(at, tries: tries - 1) } }
        }
    }

    // MARK: updates
    /// Quiet check: on opening, every few hours and after waking. Offers each version once a day; the menu bar keeps it in between.
    func lookForUpdate() {
        Task { @MainActor in
            guard !updating, let i = try? await updater.check() else { return }
            if let o = offered, o.version == i.version, Date().timeIntervalSince(o.at) < 86400 { return }
            offered = (i.version, Date())
            if browser.window.isVisible, browser.window.attachedSheet == nil { offer(i) }
            else { notify("update", "Dude \(i.version) is ready", "Click to update. It takes a few seconds.") }
        }
    }
    @objc func checkForUpdates() {
        Task { @MainActor in
            do { if let i = try await updater.check() { browser.show(); offer(i) } else { say("You have the newest version", "Dude \(Updater.current) is up to date.") } }
            catch { say("Couldn’t check for updates", (error as? Updater.Problem)?.text ?? "Check your internet connection and try again.") }
        }
    }
    private func say(_ title: String, _ text: String) {
        let a = NSAlert(); a.messageText = title; a.informativeText = text; NSApp.activate(ignoringOtherApps: true); a.runModal()
    }
    private func offer(_ i: Updater.Info) {
        let a = NSAlert(); a.messageText = "Dude \(i.version) is ready"
        a.informativeText = (i.notes.map { $0 + "\n\n" } ?? "") + "Dude closes and opens again by itself. You stay signed in, and your timers keep running."
        ["Update Now", "Later"].forEach { a.addButton(withTitle: $0) }
        a.beginSheetModal(for: browser.window) { [weak self] r in if r == .alertFirstButtonReturn { self?.update(i) } }
    }
    func update(_ i: Updater.Info) {
        guard !updating else { return }
        updating = true
        browser.call("DudeApp.toast(m)", ["m": "Updating Dude to \(i.version)…"])
        Task { @MainActor in
            do { try await updater.install(i); updater.reopenAfterQuit(); NSApp.terminate(nil) }
            catch { updating = false; NSLog("Update failed: %@", String(describing: error)); say("Dude wasn’t updated", (error as? Updater.Problem)?.text ?? "Check your internet connection and try again.") }
        }
    }

    // MARK: notifications
    func notify(_ id: String, _ title: String, _ body: String) {
        let c = UNMutableNotificationContent(); c.title = title; c.body = body; c.sound = .default; c.userInfo = ["id": id]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
    }
    func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) { done([.banner, .list, .sound]) }
    func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let id = r.notification.request.content.userInfo["id"] as? String
        DispatchQueue.main.async { self.browser.show(); if id == "update" { self.checkForUpdates() } else if let id { self.browser.call("return DudeApp.act('nopen',id)", ["id": id]) } }
        done()
    }

    // MARK: window, Dock and quitting
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { browser.show(); return true }
    func applicationSupportsSecureRestorableState(_ a: NSApplication) -> Bool { true }
    func applicationShouldTerminate(_ a: NSApplication) -> NSApplication.TerminateReply {
        // no question when the Mac itself is shutting down, restarting or logging out
        let shutdown = NSAppleEventManager.shared().currentAppleEvent?.attributeDescriptor(forKeyword: AEKeyword(kAEQuitReason)) != nil
        if bar.state.st == "in", !shutdown, !updating {
            let q = NSAlert()
            q.messageText = "Quit Dude while you’re checked in?"
            q.informativeText = "Without Dude open, you may be put on a break after a few minutes. To keep working, close the window instead: Dude stays in the menu bar."
            ["Keep Running", "Quit"].forEach { q.addButton(withTitle: $0) }
            NSApp.activate(ignoringOtherApps: true)
            if q.runModal() == .alertFirstButtonReturn { return .terminateCancel }
        }
        var left = false
        let leave = { if !left { left = true; NSApp.reply(toApplicationShouldTerminate: true) } }
        browser.call("return await DudeApp.flush()") { _ in leave() }
        let t = Timer(timeInterval: 3, repeats: false) { _ in leave() }
        RunLoop.main.add(t, forMode: .common)
        return .terminateLater
    }

    // MARK: ⌃⌥N anywhere on the Mac
    private var key: EventHotKeyRef?
    private func hotKey() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, ctx in
            guard let ctx else { return noErr }
            Unmanaged<App>.fromOpaque(ctx).takeUnretainedValue().newTask()
            return noErr
        }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), nil)
        RegisterEventHotKey(UInt32(kVK_ANSI_N), UInt32(controlKey | optionKey), EventHotKeyID(signature: 0x4455_4445, id: 1), GetApplicationEventTarget(), 0, &key)
    }
    @objc func newTask() { browser.show(); browser.call("return DudeApp.act('new')") }

    // MARK: menus
    @objc func reload() { browser.reload() }
    @objc func printPage() { browser.printPage() }
    @objc func showMain() { browser.show() }
    @objc func back() { browser.web.goBack() }
    @objc func forward() { browser.web.goForward() }
    @objc func zoomIn() { browser.web.pageZoom = min(2, browser.web.pageZoom + 0.1) }
    @objc func zoomOut() { browser.web.pageZoom = max(0.6, browser.web.pageZoom - 0.1) }
    @objc func zoomReset() { browser.web.pageZoom = 1 }
    @objc func toggleLogin() {
        do { if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() } }
        catch { let a = NSAlert(); a.messageText = "Couldn’t change this setting"; a.informativeText = "Move Dude to your Applications folder, open it from there and try again."; a.runModal() }
        if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
    }
    @objc func changeServer() {
        let a = NSAlert(); a.messageText = "Server address"
        a.informativeText = "Only change this if your company runs its own copy of Dude. Leave it empty to use \(Server.standard.host!)."
        let f = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
        f.stringValue = UserDefaults.standard.string(forKey: "server") ?? ""; f.placeholderString = Server.standard.host
        a.accessoryView = f; a.window.initialFirstResponder = f
        ["Save", "Cancel"].forEach { a.addButton(withTitle: $0) }
        guard a.runModal() == .alertFirstButtonReturn else { return }
        let t = f.stringValue.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { UserDefaults.standard.removeObject(forKey: "server") }
        else if let u = Server.parse(t) { UserDefaults.standard.set(u.absoluteString, forKey: "server") }
        else { let e = NSAlert(); e.messageText = "That address doesn’t work"; e.informativeText = "Use a secure address, such as https://dude.example.com."; e.runModal(); return }
        apply(DayState()); browser.home(); browser.show()
    }
    func validateMenuItem(_ i: NSMenuItem) -> Bool {
        if i.action == #selector(toggleLogin) { i.state = SMAppService.mainApp.status == .enabled ? .on : .off }
        if i.action == #selector(newTask) { return bar.state.on }
        return true
    }

    private func mainMenu() -> NSMenu {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let m = NSMenu(title: title); items.forEach(m.addItem)
            let i = NSMenuItem(title: title, action: nil, keyEquivalent: ""); i.submenu = m; main.addItem(i); return m
        }
        func item(_ t: String, _ a: Selector, _ k: String = "", _ mods: NSEvent.ModifierFlags = .command, mine: Bool = true) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: a, keyEquivalent: k); i.keyEquivalentModifierMask = mods; if mine { i.target = self }; return i
        }
        _ = menu("Dude", [
            item("About Dude", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), mine: false), item("Check for Updates…", #selector(checkForUpdates)), .separator(),
            item("Open at Login", #selector(toggleLogin)), item("Server Address…", #selector(changeServer)), .separator(),
            item("Hide Dude", #selector(NSApplication.hide(_:)), "h", mine: false),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option], mine: false),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:)), mine: false), .separator(),
            item("Quit Dude", #selector(NSApplication.terminate(_:)), "q", mine: false)])
        _ = menu("File", [item("New Task", #selector(newTask), "n"), .separator(), item("Print…", #selector(printPage), "p"), .separator(), item("Close Window", #selector(NSWindow.performClose(_:)), "w", mine: false)])
        _ = menu("Edit", [
            item("Undo", Selector(("undo:")), "z", mine: false), item("Redo", Selector(("redo:")), "z", [.command, .shift], mine: false), .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x", mine: false), item("Copy", #selector(NSText.copy(_:)), "c", mine: false),
            item("Paste", #selector(NSText.paste(_:)), "v", mine: false), item("Select All", #selector(NSText.selectAll(_:)), "a", mine: false)])
        _ = menu("View", [
            item("Reload", #selector(reload), "r"), item("Back", #selector(back), "["), item("Forward", #selector(forward), "]"), .separator(),
            item("Actual Size", #selector(zoomReset), "0"), item("Zoom In", #selector(zoomIn), "="), item("Zoom Out", #selector(zoomOut), "-"), .separator(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control], mine: false)])
        NSApp.windowsMenu = menu("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m", mine: false), item("Zoom", #selector(NSWindow.performZoom(_:)), mine: false), .separator(), item("Dude", #selector(showMain), "1")])
        return main
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
