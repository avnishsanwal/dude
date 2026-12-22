import AppKit
import WebKit

/// The main window: the live Dude site, plus what a browser normally does around a page (dialogs, uploads, downloads, links).
final class Browser: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, NSWindowDelegate {
    let window: NSWindow
    private(set) var web: WKWebView!
    var onState: ((DayState) -> Void)?
    var onNotify: ((String, String, String) -> Void)?
    private let signIn = SignIn(), location = Location()
    private var children: [NSWindow] = []
    private var retry: Timer?

    // window.print and location aren't available to pages inside an app, so these pass them on
    private static let shim = """
    (()=>{const h=window.webkit.messageHandlers.dude,w=new Map();let n=0;
    window.print=()=>h.postMessage({t:'print'});
    window.__dudeLoc=(i,r)=>{const f=w.get(i);if(!f)return;w.delete(i);r.error?f[1]&&f[1]({code:1,message:r.error}):f[0]({coords:r,timestamp:Date.now()})};
    const get=(ok,no)=>{const i=++n;w.set(i,[ok,no]);h.postMessage({t:'loc',d:i})};
    Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition:get,watchPosition:()=>0,clearWatch:()=>{}},configurable:true})})()
    """

    override init() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()
        let c = WKWebViewConfiguration()
        c.applicationNameForUserAgent = "DudeMac/" + (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1")
        c.userContentController.add(self, name: "dude")
        c.userContentController.addUserScript(WKUserScript(source: Browser.shim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // keep syncing while the window is closed, so nobody is put on a break for hiding it
        if #available(macOS 14.0, *) { c.preferences.inactiveSchedulingPolicy = .none }
        web = view(c)
        window.title = "Dude"
        window.contentView = web
        window.minSize = NSSize(width: 420, height: 500)
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("main")
    }

    private func view(_ c: WKWebViewConfiguration) -> WKWebView {
        let v = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820), configuration: c)
        v.navigationDelegate = self; v.uiDelegate = self
        v.allowsBackForwardNavigationGestures = true
        return v
    }

    func home() { retry?.invalidate(); web.load(URLRequest(url: Server.url)) }
    func reload() { Server.owns(web.url) ? _ = web.reload() : home() }
    func show() { NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil) }

    /// Runs one of the page's DudeApp commands.
    func call(_ body: String, _ args: [String: Any] = [:], done: ((Bool) -> Void)? = nil) {
        web.callAsyncJavaScript("if(!window.DudeApp)return false;" + body, arguments: args, in: nil, in: .page) { r in
            if case .success(let v) = r { done?((v as? Bool) ?? true) } else { done?(false) }
        }
    }

    // MARK: messages from the page
    func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
        let o = m.frameInfo.securityOrigin
        guard m.webView === web, m.frameInfo.isMainFrame, Server.owns(scheme: o.protocol, host: o.host, port: o.port),
              let b = m.body as? [String: Any], let t = b["t"] as? String else { return }
        let d = b["d"] as? [String: Any]
        switch t {
        case "state": if let s = DayState.from(d) { onState?(s) }
        case "notify": if let d, let id = d["id"] as? String { onNotify?(id, d["title"] as? String ?? "Dude", d["body"] as? String ?? "") }
        case "print": printPage()
        case "loc":
            guard let i = b["d"] as? Int else { return }
            location.get { [weak self] l, e in
                let r: [String: Any] = l.map { ["latitude": $0.coordinate.latitude, "longitude": $0.coordinate.longitude, "accuracy": $0.horizontalAccuracy] } ?? ["error": e ?? "No location"]
                self?.web.callAsyncJavaScript("window.__dudeLoc(i,r)", arguments: ["i": i, "r": r], in: nil, in: .page)
            }
        default: break
        }
    }

    func printPage() {
        let op = web.printOperation(with: .shared)
        op.view?.frame = web.bounds
        op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }

    // MARK: where links go
    func webView(_ v: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler done: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = a.request.url, let s = u.scheme?.lowercased() else { return done(.cancel) }
        if a.shouldPerformDownload { return done(.download) }
        if let f = a.targetFrame, !f.isMainFrame { return done(.allow) }
        if Server.owns(u) {
            if u.path == "/auth/google" { done(.cancel); google(u); return }
            return done(.allow)
        }
        if s == "about" || s == "blob" { return done(.allow) }
        done(.cancel)
        outside(u)
    }
    private func outside(_ u: URL) {
        if ["http", "https", "mailto", "tel"].contains(u.scheme?.lowercased() ?? "") { NSWorkspace.shared.open(u) }
    }
    func webView(_ v: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler done: @escaping (WKNavigationResponsePolicy) -> Void) {
        let cd = (r.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased() ?? ""
        done(!r.canShowMIMEType || cd.hasPrefix("attachment") ? .download : .allow)
    }
    /// Files and pages that open in a new tab get their own window here, because the browser may not be signed in.
    func webView(_ v: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let u = a.request.url else { return nil }
        guard Server.owns(u) || u.scheme == "blob" else { outside(u); return nil }
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 700), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        let n = view(c)
        w.title = u.lastPathComponent.isEmpty || u.path.hasPrefix("/api/") ? "Dude" : u.lastPathComponent.capitalized
        w.contentView = n; w.isReleasedWhenClosed = false; w.delegate = self
        w.center(); w.makeKeyAndOrderFront(nil)
        children.append(w)
        return n
    }
    func webViewDidClose(_ v: WKWebView) { if v !== web { v.window?.close() } }
    func windowWillClose(_ n: Notification) { children.removeAll { $0 === n.object as? NSWindow } }

    // MARK: Google sign-in
    func google(_ link: URL) {
        signIn.start(link, in: window) { [weak self] code, verifier, error in
            guard let self else { return }
            self.show()
            if let error { return self.go("/#gerr=" + (error.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")) }
            guard let code, let verifier else { return }
            self.finish(code, verifier)
        }
    }
    func finish(_ code: String, _ verifier: String) {
        web.callAsyncJavaScript("""
        try{const r=await fetch('/api/app-signin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,verifier}),credentials:'same-origin'});
        const j=await r.json();return r.ok?j.to:'/#gerr='+encodeURIComponent(j.error||'Try again.')}catch(e){return '/#gerr='+encodeURIComponent('Can’t reach Dude. Try again.')}
        """, arguments: ["code": code, "verifier": verifier], in: nil, in: .page) { [weak self] r in
            if case .success(let v) = r, let to = v as? String { self?.go(to) }
        }
    }
    private func go(_ to: String) {
        guard to.hasPrefix("/"), !to.hasPrefix("//") else { return }
        web.callAsyncJavaScript("history.replaceState(null,'',to);location.reload()", arguments: ["to": to], in: nil, in: .page)
    }

    // MARK: no connection
    func webView(_ v: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
        let x = e as NSError
        guard v === web, x.domain == NSURLErrorDomain, x.code != NSURLErrorCancelled else { return }
        onState?(DayState())
        v.loadHTMLString("""
        <meta name="color-scheme" content="light dark"><style>body{font:15px -apple-system;display:grid;place-content:center;height:90vh;text-align:center;margin:0}h1{font-size:20px;margin:0 0 6px}p{margin:0;opacity:.65}</style>
        <h1>Can’t reach Dude</h1><p>Check your internet connection. Dude tries again every few seconds.</p>
        """, baseURL: nil)
        retry?.invalidate()
        retry = Timer.scheduledTimer(withTimeInterval: 8, repeats: false) { [weak self] _ in self?.home() }
    }
    func webViewWebContentProcessDidTerminate(_ v: WKWebView) { if v === web { reload() } }

    // MARK: dialogs
    private func ask(_ v: WKWebView, _ text: String, _ buttons: [String], field: NSTextField? = nil, done: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = text; buttons.forEach { a.addButton(withTitle: $0) }; a.accessoryView = field
        guard let w = v.window, w.isVisible else { return done(a.runModal() == .alertFirstButtonReturn) }
        if let field { a.window.initialFirstResponder = field }
        a.beginSheetModal(for: w) { done($0 == .alertFirstButtonReturn) }
    }
    func webView(_ v: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping () -> Void) { ask(v, m, ["OK"]) { _ in done() } }
    func webView(_ v: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (Bool) -> Void) { ask(v, m, ["OK", "Cancel"], done: done) }
    func webView(_ v: WKWebView, runJavaScriptTextInputPanelWithPrompt m: String, defaultText t: String?, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping (String?) -> Void) {
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24)); field.stringValue = t ?? ""
        ask(v, m, ["OK", "Cancel"], field: field) { done($0 ? field.stringValue : nil) }
    }
    func webView(_ v: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping ([URL]?) -> Void) {
        let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; o.canChooseDirectories = p.allowsDirectories
        o.beginSheetModal(for: v.window ?? window) { done($0 == .OK ? o.urls : nil) }
    }

    // MARK: downloads go to the Downloads folder
    private var saved: [ObjectIdentifier: URL] = [:]
    func webView(_ v: WKWebView, navigationAction: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
    func webView(_ v: WKWebView, navigationResponse: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler done: @escaping (URL?) -> Void) {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let clean = name.replacingOccurrences(of: "/", with: "-") as NSString
        var u = dir.appendingPathComponent(clean as String), n = 2
        while FileManager.default.fileExists(atPath: u.path) {
            u = dir.appendingPathComponent("\(clean.deletingPathExtension) \(n)" + (clean.pathExtension.isEmpty ? "" : "." + clean.pathExtension)); n += 1
        }
        saved[ObjectIdentifier(d)] = u
        done(u)
    }
    func downloadDidFinish(_ d: WKDownload) {
        guard let u = saved.removeValue(forKey: ObjectIdentifier(d)) else { return }
        DistributedNotificationCenter.default().post(name: .init("com.apple.DownloadFileFinished"), object: u.path) // bounces the Downloads stack
        call("DudeApp.toast(m)", ["m": "Saved to Downloads: \(u.lastPathComponent)"])
    }
    func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) {
        saved.removeValue(forKey: ObjectIdentifier(d))
        call("DudeApp.toast(m)", ["m": "That file couldn’t be downloaded. Try again."])
    }
}
