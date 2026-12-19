import Capacitor
import UIKit
import UserNotifications
import CallKit
import AVFoundation
import UIKit

@objc(NexusPushPlugin)
public class NexusPushPlugin: CAPPlugin, CAPBridgedPlugin, CXProviderDelegate {
    public static let shared = NexusPushPlugin()

    public let identifier = "NexusPushPlugin"
    public let jsName = "NexusPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismissCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRingtone", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadRingtone", returnType: CAPPluginReturnPromise)
    ]

    private var cachedToken: String?
    private var callProvider: CXProvider?
    private var callProviderConfiguration: CXProviderConfiguration?
    private var callUuidByCallId: [String: UUID] = [:]
    private var callIdByUuid: [UUID: String] = [:]
    private var ringtonePlayer: AVAudioPlayer?

    override public func load() {
        let configuration = CXProviderConfiguration(localizedName: "Nexus Chat")
        configuration.supportedHandleTypes = [.generic]
        configuration.maximumCallGroups = 1
        configuration.maximumCallsPerCallGroup = 1
        configuration.includesCallsInRecents = false
        configuration.iconTemplateImageData = nil
        callProviderConfiguration = configuration
        let provider = CXProvider(configuration: configuration)
        provider.setDelegate(self, queue: DispatchQueue.main)
        callProvider = provider
    }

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

    @objc func dismissCall(_ call: CAPPluginCall) {
        let callId = call.getString("callId") ?? ""
        stopRingtone()
        endCallKitCall(callId: callId)
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: callId.isEmpty ? [] : ["nexus-call-\(callId)"])
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: callId.isEmpty ? [] : ["nexus-call-\(callId)"])
        call.resolve([:])
    }

    @objc func setRingtone(_ call: CAPPluginCall) {
        let ringtoneId = call.getString("ringtoneId") ?? "elegant"
        UserDefaults.standard.set(ringtoneId, forKey: "nexus.call.ringtone")
        let configuration = CXProviderConfiguration(localizedName: "Nexus Chat")
        configuration.supportedHandleTypes = [.generic]
        configuration.maximumCallGroups = 1
        configuration.maximumCallsPerCallGroup = 1
        configuration.includesCallsInRecents = false
        let provider = CXProvider(configuration: configuration)
        provider.setDelegate(self, queue: DispatchQueue.main)
        callProvider = provider
        call.resolve([:])
    }

    @objc func downloadRingtone(_ call: CAPPluginCall) {
        guard let ringtoneId = call.getString("ringtoneId"),
              let assetUrl = call.getString("assetUrl"),
              let url = URL(string: assetUrl) else {
            call.reject("A ringtone id and asset URL are required.")
            return
        }
        URLSession.shared.downloadTask(with: url) { location, _, error in
            guard error == nil, let location = location else {
                call.reject("Could not download the ringtone.")
                return
            }
            do {
                let directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
                    .appendingPathComponent("ringtones", isDirectory: true)
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                let fileExtension = url.pathExtension.isEmpty ? "wav" : url.pathExtension
                let destination = directory.appendingPathComponent("\(ringtoneId).\(fileExtension)")
                try? FileManager.default.removeItem(at: destination)
                try FileManager.default.moveItem(at: location, to: destination)
                call.resolve(["uri": destination.absoluteString])
            } catch {
                call.reject("Could not cache the ringtone.", nil, error)
            }
        }.resume()
    }

    @objc public func notifyToken(_ hexToken: String) {
        cachedToken = hexToken
        notifyListeners("pushToken", data: [
            "token": hexToken,
            "platform": "ios"
        ])
    }

    @objc public func notifyCall(_ payload: [AnyHashable: Any]) {
        let data = normalize(payload)
        notifyListeners("callNotification", data: data)
        let callId = String(data["callId"] as? String ?? "")
        let status = String(data["status"] as? String ?? "").uppercased()
        if status == "RINGING" || payload["type"] as? String == "call" {
            reportIncomingCall(callId: callId, name: String(data["fromName"] as? String ?? "Nexus user"), hasVideo: data["kind"] as? String == "video")
        } else if ["ACCEPTED", "DECLINED", "CANCELED", "MISSED", "ENDED"].contains(status) {
            endCallKitCall(callId: callId)
        }
    }

    private func reportIncomingCall(callId: String, name: String, hasVideo: Bool) {
        guard !callId.isEmpty else { return }
        if callUuidByCallId[callId] != nil { return }
        let uuid = UUID()
        callUuidByCallId[callId] = uuid
        callIdByUuid[uuid] = callId
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: callId)
        update.localizedCallerName = name
        update.hasVideo = hasVideo
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsHolding = false
        update.supportsDTMF = false
        callProvider?.reportNewIncomingCall(with: uuid, update: update) { error in
            if let error = error {
                NSLog("Nexus CallKit incoming call report failed: \(error.localizedDescription)")
            }
            self.startRingtone()
        }
    }

    /// Resolves a preset id to its own file, trying `.mp3` before `.wav`, first
    /// in the downloaded app-support cache, then the bundled `ringtones/`
    /// folder, then the bundle root.
    private func ringtoneURL(for id: String) -> URL? {
        let fileManager = FileManager.default
        let supportDirectory = try? fileManager.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        for fileExtension in ["mp3", "wav"] {
            if let directory = supportDirectory {
                let cached = directory.appendingPathComponent("ringtones/\(id).\(fileExtension)")
                if fileManager.fileExists(atPath: cached.path) { return cached }
            }
            if let bundled = Bundle.main.url(forResource: id, withExtension: fileExtension, subdirectory: "ringtones") { return bundled }
            if let root = Bundle.main.url(forResource: id, withExtension: fileExtension) { return root }
        }
        return nil
    }

    private func startRingtone() {
        stopRingtone()
        let ringtoneId = UserDefaults.standard.string(forKey: "nexus.call.ringtone") ?? "elegant"
        // Fall back to `/ringtones/default.*` so a call still rings once any file
        // is dropped in; if nothing exists yet, sound stays off — the CallKit UI
        // still appears and the call keeps its lifecycle.
        guard let url = ringtoneURL(for: ringtoneId) ?? ringtoneURL(for: "default") else { return }
        do {
            let player = try AVAudioPlayer(contentsOf: url)
            player.numberOfLoops = -1
            player.volume = 1.0
            player.prepareToPlay()
            player.play()
            ringtonePlayer = player
        } catch {
            NSLog("Nexus ringtone playback failed: \(error.localizedDescription)")
        }
    }

    private func stopRingtone() {
        ringtonePlayer?.stop()
        ringtonePlayer = nil
    }

    private func endCallKitCall(callId: String) {
        stopRingtone()
        guard let uuid = callUuidByCallId[callId] else { return }
        callProvider?.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
        callUuidByCallId.removeValue(forKey: callId)
        callIdByUuid.removeValue(forKey: uuid)
    }

    public func providerDidReset(_ provider: CXProvider) {
        stopRingtone()
        callUuidByCallId.removeAll()
        callIdByUuid.removeAll()
    }

    public func providerDidBegin(_ provider: CXProvider) {}

    public func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        stopRingtone()
        let callId = callIdByUuid[action.callUUID] ?? action.callUUID.uuidString
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP])
            try session.setActive(true)
        } catch {
            NSLog("Nexus CallKit audio session activation failed: \(error.localizedDescription)")
        }
        action.fulfill()
        notifyListeners("callAction", data: ["type": "answer", "callId": callId])
    }

    public func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        stopRingtone()
        let callId = callIdByUuid[action.callUUID] ?? action.callUUID.uuidString
        endCallKitCall(callId: callId)
        action.fulfill()
        notifyListeners("callAction", data: ["type": "decline", "callId": callId])
    }

    public func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        // Carry the call id so the mute maps onto the right call when more than one is known.
        let callId = callIdByUuid[action.callUUID] ?? action.callUUID.uuidString
        notifyListeners("callAction", data: ["type": "mute", "callId": callId, "muted": action.isMuted])
        action.fulfill()
    }

    private func normalize(_ payload: [AnyHashable: Any]) -> [String: Any] {
        return [
            "type": payload["type"] as? String ?? "call",
            "callId": payload["callId"] as? String ?? "",
            "chatId": payload["chatId"] as? String ?? "",
            "fromUserId": payload["fromUserId"] as? String ?? "",
            "fromName": payload["fromName"] as? String ?? "",
            "fromAvatar": payload["fromAvatar"] as? String ?? "",
            "kind": payload["kind"] as? String ?? "voice",
            "status": String(payload["status"] as? String ?? (payload["type"] as? String == "call_state" ? "ENDED" : "RINGING")).uppercased(),
            "seq": positiveInt(payload["seq"], fallback: 0),
            "expiresAt": payload["expiresAt"] as? String ?? ""
        ]
    }

    private func positiveInt(_ value: Any?, fallback: Int) -> Int {
        if let number = value as? NSNumber { return number.intValue }
        if let text = value as? String, let parsed = Int(text) { return parsed }
        return fallback
    }
}
