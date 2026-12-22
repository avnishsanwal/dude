import AppKit
import IOKit.pwr_mgt

/// Tells the app just before the Mac sleeps (lid closed, Apple menu or idle) and holds sleep for a moment so the break can be saved.
final class Power {
    var onSleep: ((@escaping () -> Void) -> Void)?
    var onWake: (() -> Void)?
    private var root: io_connect_t = 0
    private var port: IONotificationPortRef?
    private var notifier: io_object_t = 0
    // from IOKit/IOMessage.h (macros Swift can't import)
    private static let canSleep: UInt32 = 0xE000_0270, willSleep: UInt32 = 0xE000_0280

    func start() {
        let me = Unmanaged.passUnretained(self).toOpaque()
        root = IORegisterForSystemPower(me, &port, { ctx, _, type, arg in
            guard let ctx else { return }
            let p = Unmanaged<Power>.fromOpaque(ctx).takeUnretainedValue(), id = Int(bitPattern: arg)
            if type == Power.canSleep { IOAllowPowerChange(p.root, id) }
            else if type == Power.willSleep { p.sleep { IOAllowPowerChange(p.root, id) } }
        }, &notifier)
        if let port { CFRunLoopAddSource(CFRunLoopGetMain(), IONotificationPortGetRunLoopSource(port).takeUnretainedValue(), .commonModes) }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.onWake?() }
    }

    /// Lets the Mac sleep as soon as the break is saved, or after 5 seconds if the network is slow.
    private func sleep(_ allow: @escaping () -> Void) {
        var done = false
        let finish = { if !done { done = true; allow() } }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5, execute: finish)
        if let onSleep { onSleep(finish) } else { finish() }
    }
}
