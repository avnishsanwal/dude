// Draws Dude's icon at every size macOS needs: swift icon.swift <folder>.iconset
import AppKit
let out = URL(fileURLWithPath: CommandLine.arguments[1])
for (pt, scale) in [(16, 1), (16, 2), (32, 1), (32, 2), (128, 1), (128, 2), (256, 1), (256, 2), (512, 1), (512, 2)] {
    let px = CGFloat(pt * scale), u = px / 1024
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(px), pixelsHigh: Int(px), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSColor(srgbRed: 0.067, green: 0.067, blue: 0.075, alpha: 1).setFill()
    NSBezierPath(roundedRect: NSRect(x: 100 * u, y: 100 * u, width: 824 * u, height: 824 * u), xRadius: 185 * u, yRadius: 185 * u).fill()
    // the ":D" mark, on the same 512 grid as docs/assets/logo/dude-icon.svg, with bigger dots at tiny sizes
    let k = 824 * u / 512
    func p(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: 100 * u + x * k, y: 100 * u + (512 - y) * k) }
    let small = px <= 32, r: CGFloat = small ? 44 : 35
    NSColor(srgbRed: 0.486, green: 0.522, blue: 0.91, alpha: 1).setFill()
    for y: CGFloat in small ? [186, 326] : [190, 322] {
        let c = p(small ? 134 : 137, y); NSBezierPath(ovalIn: NSRect(x: c.x - r * k, y: c.y - r * k, width: 2 * r * k, height: 2 * r * k)).fill()
    }
    let d = NSBezierPath(); d.windingRule = .evenOdd
    d.move(to: p(226, 122)); d.line(to: p(286, 122))
    d.appendArc(withCenter: p(286, 256), radius: 134 * k, startAngle: 90, endAngle: -90, clockwise: true)
    d.line(to: p(226, 390)); d.appendArc(withCenter: p(226, 372), radius: 18 * k, startAngle: 270, endAngle: 180, clockwise: true)
    d.line(to: p(208, 140)); d.appendArc(withCenter: p(226, 140), radius: 18 * k, startAngle: 180, endAngle: 90, clockwise: true); d.close()
    d.move(to: p(272, 186)); d.line(to: p(286, 186))
    d.appendArc(withCenter: p(286, 256), radius: 70 * k, startAngle: 90, endAngle: -90, clockwise: true)
    d.line(to: p(272, 326)); d.close()
    NSColor.white.setFill(); d.fill()
    try! rep.representation(using: .png, properties: [:])!.write(to: out.appendingPathComponent("icon_\(pt)x\(pt)\(scale == 2 ? "@2x" : "").png"))
}
