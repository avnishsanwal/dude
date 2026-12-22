// Signs a Windows release so installed apps accept it. Used by windows/release.sh.
//   swift sign-update.swift key                         makes the key if there isn't one, and prints its public half
//   swift sign-update.swift <setup.exe> <version> <notes>     prints update-windows.json
// The private key lives outside the repository, readable only by you. Anyone who has it can publish updates: keep a safe copy.
import CryptoKit
import Foundation
let path = URL(fileURLWithPath: ProcessInfo.processInfo.environment["DUDE_WINDOWS_KEY"] ?? NSHomeDirectory() + "/.config/dude/windows-update.key")
func load() -> P256.Signing.PrivateKey? {
    guard let t = try? String(contentsOf: path, encoding: .utf8), let d = Data(base64Encoded: t.trimmingCharacters(in: .whitespacesAndNewlines)) else { return nil }
    return try? .init(rawRepresentation: d)
}
let a = CommandLine.arguments
if a.count == 2, a[1] == "key" {
    if load() == nil {
        guard !FileManager.default.fileExists(atPath: path.path) else { fatalError("The key file exists but can't be read") }
        try! FileManager.default.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard FileManager.default.createFile(atPath: path.path, contents: Data(P256.Signing.PrivateKey().rawRepresentation.base64EncodedString().utf8), attributes: [.posixPermissions: 0o600]) else { fatalError("Couldn't write the key") }
    }
    print(load()!.publicKey.rawRepresentation.base64EncodedString())
} else if a.count == 4, let k = load(), let zip = FileManager.default.contents(atPath: a[1]) {
    let hash = SHA256.hash(data: zip).map { String(format: "%02x", $0) }.joined()
    let sig = try! k.signature(for: Data("dude-windows\n\(a[2])\n\(hash)\n\(a[3])".utf8)).rawRepresentation.base64EncodedString()
    let out = try! JSONSerialization.data(withJSONObject: ["version": a[2], "sha256": hash, "sig": sig, "notes": a[3]], options: [.prettyPrinted, .sortedKeys])
    print(String(decoding: out, as: UTF8.self))
} else { FileHandle.standardError.write(Data("No key, or wrong arguments\n".utf8)); exit(1) }
