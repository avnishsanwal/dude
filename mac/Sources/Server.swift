import Foundation

/// The Dude server this app opens. People who host Dude themselves can change it in Dude → Server Address.
enum Server {
    static let standard = URL(string: "https://project.dudehub.in")!

    static var url: URL {
        if let s = ProcessInfo.processInfo.environment["DUDE_URL"], let u = parse(s) { return u }
        if let s = UserDefaults.standard.string(forKey: "server"), let u = parse(s) { return u }
        return standard
    }

    /// Accepts "dude.example.com" or a full address. Only https, except on this computer.
    static func parse(_ text: String) -> URL? {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        if !s.contains("://") { s = "https://" + s }
        guard let c = URLComponents(string: s), let host = c.host, !host.isEmpty, let scheme = c.scheme?.lowercased() else { return nil }
        guard scheme == "https" || (scheme == "http" && ["localhost", "127.0.0.1"].contains(host)) else { return nil }
        var o = URLComponents(); o.scheme = scheme; o.host = host; o.port = c.port
        return o.url
    }

    static func owns(_ u: URL?) -> Bool {
        guard let u, let h = u.host else { return false }
        return owns(scheme: u.scheme ?? "", host: h, port: u.port ?? 0)
    }
    static func owns(scheme: String, host: String, port: Int) -> Bool {
        func real(_ p: Int, _ s: String) -> Int { p > 0 ? p : (s == "http" ? 80 : 443) }
        let me = url, ms = me.scheme ?? ""
        return scheme.lowercased() == ms && host.lowercased() == me.host?.lowercased() && real(port, scheme) == real(me.port ?? 0, ms)
    }
}
