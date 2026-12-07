import Capacitor
import UIKit
import UserNotifications

@objc(NexusPushPlugin)
public class NexusPushPlugin: CAPPlugin, CAPBridgedPlugin {
    public static let shared = NexusPushPlugin()

    public let identifier = "NexusPushPlugin"
    public let jsName = "NexusPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise)
    ]

    private var cachedToken: String?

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
