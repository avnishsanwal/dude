import Foundation

/// What the page says about today. It sends this whenever something changes; the app counts the seconds in between.
struct DayState: Decodable, Equatable {
    struct Break: Decodable, Equatable { let name: String; let start: Double }
    struct Kind: Decodable, Equatable { let k: String; let n: String; let mn: Int }
    struct Timer: Decodable, Equatable { let id: String; let title: String; let start: Double }
    var on = false
    var name: String?
    var st: String?          // none, in, break, out or leave
    var worked: Double?      // ms, when the clock isn't running
    var since: Double?       // moment working time would have started without breaks, when it is
    var brk: Break?
    var brks: [Kind]?
    var tm: [Timer]?
    var unread: Int?

    static func from(_ any: Any?) -> DayState? {
        guard let any, JSONSerialization.isValidJSONObject(any), let d = try? JSONSerialization.data(withJSONObject: any) else { return nil }
        return try? JSONDecoder().decode(DayState.self, from: d)
    }

    var working: Bool { st == "in" || st == "break" }
    static func ms(since t: Double) -> Double { max(0, Date().timeIntervalSince1970 * 1000 - t) }
    var workedMs: Double { if let s = since, s > 0 { return DayState.ms(since: s) }; return worked ?? 0 }

    static func short(_ ms: Double) -> String { let m = Int(ms / 60000); return String(format: "%d:%02d", m / 60, m % 60) }
    static func long(_ ms: Double) -> String { let m = Int(ms / 60000); return m >= 60 ? "\(m / 60)h \(m % 60)m" : "\(m)m" }
}
