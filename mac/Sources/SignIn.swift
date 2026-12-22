import AppKit
import AuthenticationServices
import CryptoKit

/// Google sign-in in the browser. The app keeps a secret and sends only its hash, so the code that comes back works for this app alone.
final class SignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?
    private weak var window: NSWindow?

    static func random() -> String { SymmetricKey(size: .bits256).withUnsafeBytes { b64(Data($0)) } }
    static func challenge(_ v: String) -> String { b64(Data(SHA256.hash(data: Data(v.utf8)))) }
    private static func b64(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// done(code, verifier, error): all nil when the person closed the window
    func start(_ link: URL, in window: NSWindow, done: @escaping (String?, String?, String?) -> Void) {
        let verifier = SignIn.random()
        guard var c = URLComponents(url: link, resolvingAgainstBaseURL: false) else { return }
        c.queryItems = (c.queryItems ?? []).filter { $0.name != "app" } + [URLQueryItem(name: "app", value: SignIn.challenge(verifier))]
        guard let url = c.url else { return }
        self.window = window
        session?.cancel()
        let s = ASWebAuthenticationSession(url: url, callbackURLScheme: "dude-mac") { [weak self] back, err in
            // macOS may answer on a background thread; windows and pages may only be touched on the main one
            DispatchQueue.main.async {
                self?.session = nil
                guard let back else {
                    let closed = (err as? ASWebAuthenticationSessionError)?.code == .canceledLogin
                    NSLog("Google sign-in: %@", String(describing: err)); return done(nil, nil, closed ? nil : "Couldn’t open Google sign-in. Try again.")
                }
                let q = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
                if let code = q.first(where: { $0.name == "code" })?.value { done(code, verifier, nil) }
                else { done(nil, nil, q.first { $0.name == "error" }?.value ?? "Google sign-in didn’t finish. Try again.") }
            }
        }
        s.presentationContextProvider = self
        session = s
        if !s.start() { session = nil; done(nil, nil, "Couldn’t open Google sign-in. Try again.") }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window ?? NSApp.windows.first ?? NSWindow() }
}
