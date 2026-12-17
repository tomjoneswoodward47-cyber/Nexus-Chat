import Capacitor
import UIKit
import UserNotifications
import UIKit

@objc(NexusPushPlugin)
public class NexusPushPlugin: CAPPlugin, CAPBridgedPlugin {
    public static let shared = NexusPushPlugin()

    public let identifier = "NexusPushPlugin"
    public let jsName = "NexusPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startVibration", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopVibration", returnType: CAPPluginReturnPromise)
    ]

    private var cachedToken: String?
    private var vibrationTimer: Timer?
    private let haptic = UINotificationFeedbackGenerator()

    @objc func getToken(_ call: CAPPluginCall) {
        call.resolve([
            "token": cachedToken ?? "",
            "platform": "ios"
        ])
    }

    @objc func requestPermissions(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            DispatchQueue.main.async {
                call.resolve(["granted": granted])
            }
        }
    }

    @objc func startVibration(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.vibrationTimer?.invalidate()
            self.haptic.prepare()
            let vibrate = {
                self.haptic.notificationOccurred(.warning)
            }
            vibrate()
            self.vibrationTimer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { _ in vibrate() }
            call.resolve([:])
        }
    }

    @objc func stopVibration(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.vibrationTimer?.invalidate()
            self.vibrationTimer = nil
            call.resolve([:])
        }
    }

    @objc public func notifyToken(_ hexToken: String) {
        cachedToken = hexToken
        notifyListeners("pushToken", data: [
            "token": hexToken,
            "platform": "ios"
        ])
    }

    @objc public func notifyCall(_ payload: [AnyHashable: Any]) {
        notifyListeners("callNotification", data: normalize(payload))
    }

    private func normalize(_ payload: [AnyHashable: Any]) -> [String: Any] {
        return [
            "type": payload["type"] as? String ?? "call",
            "callId": payload["callId"] as? String ?? "",
            "chatId": payload["chatId"] as? String ?? "",
            "fromUserId": payload["fromUserId"] as? String ?? "",
            "fromName": payload["fromName"] as? String ?? "",
            "fromAvatar": payload["fromAvatar"] as? String ?? "",
            "kind": payload["kind"] as? String ?? "voice"
        ]
    }
}
