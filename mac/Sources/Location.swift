import CoreLocation

/// Answers the page's request for a location, used only by workspaces where people check in at the office.
final class Location: NSObject, CLLocationManagerDelegate {
    private let m = CLLocationManager()
    private var waiting: [(CLLocation?, String?) -> Void] = []

    override init() { super.init(); m.delegate = self; m.desiredAccuracy = kCLLocationAccuracyHundredMeters }

    func get(_ done: @escaping (CLLocation?, String?) -> Void) {
        waiting.append(done)
        switch m.authorizationStatus {
        case .notDetermined: m.requestWhenInUseAuthorization()
        case .denied, .restricted: finish(nil, "Location is off for Dude. Turn it on in System Settings → Privacy & Security → Location Services.")
        default: m.requestLocation()
        }
    }
    private func finish(_ l: CLLocation?, _ e: String?) { let w = waiting; waiting = []; w.forEach { $0(l, e) } }

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        guard !waiting.isEmpty, m.authorizationStatus != .notDetermined else { return }
        let w = waiting; waiting = []; w.forEach(get)
    }
    func locationManager(_ m: CLLocationManager, didUpdateLocations l: [CLLocation]) { finish(l.last, nil) }
    func locationManager(_ m: CLLocationManager, didFailWithError e: Error) { finish(nil, "Couldn’t find your location. Try again.") }
}
