import AppKit
import CryptoKit
import Security

/// One-click updates from Dude's GitHub releases. Each release carries update-mac.json, signed with a key only the maintainers hold.
/// The app installs a file only if that signature is right, the file matches it and the version is newer.
final class Updater {
    struct Info: Decodable { let version: String; let sha256: String; let sig: String; let notes: String? }
    struct Problem: Error { let text: String; init(_ t: String) { text = t } }

    // the public half of the update key; the private half never leaves the maintainer's Mac (see mac/sign-update.swift)
    static let publicKey = "U2VeaUs6LdCGUQE7tuOOmQ9l+EYTk1Vsjx5X7eKjdFg="
    static let repo = "https://github.com/avnishsanwal/dude/releases"

    static let current = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
    var onFound: ((Info) -> Void)?        // a newer version is out
    private(set) var found: Info?
    private(set) var busy = false

    private static func env(_ k: String) -> String? {
        #if TESTHOOKS
        return ProcessInfo.processInfo.environment[k]
        #else
        return nil
        #endif
    }
    private var feed: URL { URL(string: Updater.env("DUDE_FEED").map { $0 + "/update-mac.json" } ?? Updater.repo + "/latest/download/update-mac.json")! }
    private func file(_ v: String) -> URL { URL(string: Updater.env("DUDE_FEED").map { $0 + "/Dude.dmg" } ?? Updater.repo + "/download/v\(v)/Dude.dmg")! }

    static func newer(_ a: String, than b: String) -> Bool {
        let x = a.split(separator: ".").map { Int($0) ?? 0 }, y = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(x.count, y.count) { let p = i < x.count ? x[i] : 0, q = i < y.count ? y[i] : 0; if p != q { return p > q } }
        return false
    }
    static func trusted(_ i: Info) -> Bool {
        guard i.version.range(of: #"^\d+(\.\d+){1,3}$"#, options: .regularExpression) != nil,
              let k = Data(base64Encoded: env("DUDE_PUBKEY") ?? publicKey), let key = try? Curve25519.Signing.PublicKey(rawRepresentation: k),
              let sig = Data(base64Encoded: i.sig) else { return false }
        return key.isValidSignature(sig, for: Data("dude-mac\n\(i.version)\n\(i.sha256)\n\(i.notes ?? "")".utf8))
    }

    private func get(_ u: URL) async throws -> Data {
        let c = URLSession(configuration: .ephemeral)
        defer { c.finishTasksAndInvalidate() }
        let (d, r) = try await c.data(for: URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 60))
        guard (r as? HTTPURLResponse)?.statusCode == 200 else { throw Problem("The update isn’t available right now. Try again later.") }
        return d
    }

    /// Looks for a newer version. nil means this one is the newest.
    @MainActor func check() async throws -> Info? {
        let i = try JSONDecoder().decode(Info.self, from: try await get(feed))
        guard Updater.trusted(i) else { throw Problem("The update couldn’t be verified, so it wasn’t used.") }
        guard Updater.newer(i.version, than: Updater.current) else { found = nil; return nil }
        found = i
        onFound?(i)
        return i
    }

    /// Downloads, checks and swaps in the new version. The caller then quits; the new version opens by itself.
    @MainActor func install(_ i: Info) async throws {
        guard !busy else { return }
        busy = true; defer { busy = false }
        let here = Bundle.main.bundleURL, fm = FileManager.default
        guard !here.path.contains("/AppTranslocation/"), fm.isWritableFile(atPath: here.deletingLastPathComponent().path) else {
            throw Problem("Move Dude to your Applications folder, open it from there and try again.")
        }
        let dmg = try await get(file(i.version))
        guard Updater.trusted(i), SHA256.hash(data: dmg).map({ String(format: "%02x", $0) }).joined() == i.sha256 else { throw Problem("The download didn’t match the update, so nothing was changed. Try again.") }
        // a folder on the same disk as the app, so the swap is a single step
        let tmp = try fm.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: here, create: true)
        defer { try? fm.removeItem(at: tmp) }
        let file = tmp.appendingPathComponent("Dude.dmg"), disk = tmp.appendingPathComponent("disk"), new = tmp.appendingPathComponent("Dude.app")
        try dmg.write(to: file)
        try await Task.detached {
            try Updater.run("/usr/bin/hdiutil", ["attach", "-quiet", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", disk.path, file.path])
            defer { try? Updater.run("/usr/bin/hdiutil", ["detach", "-quiet", "-force", disk.path]) }
            try Updater.run("/usr/bin/ditto", [disk.appendingPathComponent("Dude.app").path, new.path])
        }.value
        let info = NSDictionary(contentsOf: new.appendingPathComponent("Contents/Info.plist"))
        guard info?["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier, info?["CFBundleShortVersionString"] as? String == i.version, Updater.intact(new) else {
            throw Problem("The new version looks damaged, so nothing was changed. Try again.")
        }
        do { _ = try fm.replaceItemAt(here, withItemAt: new) }
        catch { NSLog("Update: %@", String(describing: error)); throw Problem("macOS didn’t let Dude replace itself. Allow Dude in System Settings → Privacy & Security → App Management, then try again.") }
    }

    /// Opens the new version once this one has quit.
    func reopenAfterQuit() {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", "while /bin/kill -0 \"$1\" 2>/dev/null; do /bin/sleep 0.2; done; /usr/bin/open \"$2\"", "sh", String(ProcessInfo.processInfo.processIdentifier), Bundle.main.bundlePath]
        try? p.run()
    }

    private static func run(_ tool: String, _ args: [String]) throws {
        let p = Process(); p.executableURL = URL(fileURLWithPath: tool); p.arguments = args
        try p.run(); p.waitUntilExit()
        if p.terminationStatus != 0 { throw Problem("The new version couldn’t be unpacked. Try again.") }
    }
    private static func intact(_ u: URL) -> Bool {
        var c: SecStaticCode?
        guard SecStaticCodeCreateWithPath(u as CFURL, [], &c) == errSecSuccess, let c else { return false }
        return SecStaticCodeCheckValidity(c, SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSStrictValidate), nil) == errSecSuccess
    }
}
