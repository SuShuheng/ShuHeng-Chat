@preconcurrency import CoreLocation
import Foundation
import UIKit

/// Foreground, one-shot lookup. Only names and the ISO country code cross into the web view.
@MainActor final class ApproximateLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private let geocoder = CLGeocoder()
    private var answer: (([String: String]) -> Void)?
    private var activation: Task<Void, Never>?
    private var timeout: Task<Void, Never>?
    private var awaitingFix = false
    private var lookupID: UUID?

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyThreeKilometers
        manager.delegate = self
    }

    func request(reply: @escaping ([String: String]) -> Void) {
        guard answer == nil else { reply(["status": "busy"]); return }
        answer = reply
        activation = Task { [weak self] in
            for _ in 0..<32 {
                guard let self, !Task.isCancelled else { return }
                if UIApplication.shared.applicationState == .active {
                    self.advance()
                    return
                }
                try? await Task.sleep(for: .milliseconds(250))
            }
            self?.finish(["status": "unavailable"])
        }
    }

    private func advance() {
        guard answer != nil, activation != nil else { return }
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            guard !awaitingFix, timeout == nil else { return }
            awaitingFix = true
            manager.requestLocation()
            timeout = Task { [weak self] in
                try? await Task.sleep(for: .seconds(20))
                if !Task.isCancelled { self?.finish(["status": "unavailable"]) }
            }
        case .denied, .restricted:
            finish(["status": "denied"])
        @unknown default:
            finish(["status": "unavailable"])
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager.authorizationStatus != .notDetermined else { return }
        advance()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard answer != nil, awaitingFix, let location = locations.last,
              location.horizontalAccuracy >= 0, CLLocationCoordinate2DIsValid(location.coordinate) else {
            if awaitingFix { finish(["status": "unavailable"]) }
            return
        }
        awaitingFix = false
        let c = location.coordinate
        let coarse = CLLocation(latitude: (c.latitude * 50).rounded() / 50,
                                longitude: (c.longitude * 50).rounded() / 50)
        let id = UUID()
        lookupID = id
        geocoder.reverseGeocodeLocation(coarse, preferredLocale: Locale(identifier: "zh_CN")) { [weak self] marks, _ in
            guard let mark = marks?.first, let iso = mark.isoCountryCode else {
                Task { @MainActor in if self?.lookupID == id { self?.finish(["status": "unavailable"]) } }
                return
            }
            let payload = ["status": "located", "region": iso.uppercased(),
                           "province": mark.administrativeArea ?? "", "city": mark.locality ?? ""]
            Task { @MainActor in if self?.lookupID == id { self?.finish(payload) } }
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if awaitingFix { finish(["status": "unavailable"]) }
    }

    private func finish(_ value: [String: String]) {
        let cb = answer
        answer = nil
        activation?.cancel()
        activation = nil
        timeout?.cancel()
        timeout = nil
        awaitingFix = false
        manager.stopUpdatingLocation()
        lookupID = nil
        geocoder.cancelGeocode()
        cb?(value)
    }
}
