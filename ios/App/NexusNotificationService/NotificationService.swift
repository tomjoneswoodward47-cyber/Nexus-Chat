import UserNotifications

/// Notification Service Extension for Nexus Chat incoming calls.
///
/// Runs even when the host app is backgrounded, suspended, or terminated. It
/// enriches the APNs alert (sender name + call kind) and marks it time-sensitive
/// so it is delivered immediately on iOS 15+.
class NotificationService: UNNotificationServiceExtension {

    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttemptContent: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        self.bestAttemptContent = request.content.mutableCopy() as? UNMutableNotificationContent

        guard let content = bestAttemptContent else {
            contentHandler(request.content)
            return
        }

        let userInfo = content.userInfo
        if (userInfo["type"] as? String) == "call" {
            let fromName = (userInfo["fromName"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Someone"
            let kind = ((userInfo["kind"] as? String) ?? "voice").lowercased()
            let callKind = (kind == "video") ? "video" : "voice"

            content.title = fromName
            content.body = "Incoming \(callKind) call"
            content.sound = .default
            if #available(iOS 15.0, *) {
                content.interruptionLevel = .timeSensitive
            }
        }

        contentHandler(content)
    }

    override func serviceExtensionTimeWillExpire() {
        if let contentHandler = contentHandler, let content = bestAttemptContent {
            contentHandler(content)
        }
    }
}
