import AVFoundation
import Capacitor

@objc(CallAudioRoutePlugin)
public class CallAudioRoutePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CallAudioRoutePlugin"
    public let jsName = "CallAudioRoute"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSpeakerphone", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getRoute", returnType: CAPPluginReturnPromise)
    ]

    private var originalCategory: AVAudioSession.Category?
    private var originalMode: AVAudioSession.Mode?
    private var originalOptions: AVAudioSession.CategoryOptions?
    private var routeObserver: NSObjectProtocol?

    override public func load() {
        routeObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.notifyListeners("routeChanged", data: self?.routeData() ?? [:])
        }
    }

    override public func unload() {
        if let routeObserver { NotificationCenter.default.removeObserver(routeObserver) }
    }

    @objc func getRoute(_ call: CAPPluginCall) {
        call.resolve(routeData())
    }

    private func routeData() -> [String: Any] {
        let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
        let port = outputs.first?.portType
        let loudspeaker = port == .builtInSpeaker
        let earpiece = port == .builtInReceiver
        let bluetooth = port == .bluetoothA2DP || port == .bluetoothHFP || port == .bluetoothLE
        let wired = port == .headphones || port == .headsetMic
        return [
            "route": loudspeaker ? "loudspeaker" : (earpiece ? "earpiece" : (bluetooth ? "bluetooth" : (wired ? "wired" : "system"))),
            "enabled": loudspeaker
        ]
    }

    @objc func setSpeakerphone(_ call: CAPPluginCall) {
        guard let enabled = call.getBool("enabled") else {
            call.reject("The speakerphone state is required.")
            return
        }
        let active = call.getBool("active") ?? true

        let session = AVAudioSession.sharedInstance()
        if originalCategory == nil {
            originalCategory = session.category
            originalMode = session.mode
            originalOptions = session.categoryOptions
        }

        do {
            try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP])
            if (active) {
                try session.setActive(true)
            }
            try session.overrideOutputAudioPort(enabled ? .speaker : .none)
            call.resolve(["enabled": enabled])
        } catch {
            call.reject("The audio route could not be changed.", nil, error)
        }
    }

    @objc func reset(_ call: CAPPluginCall) {
        guard originalCategory != nil else {
            call.resolve()
            return
        }

        do {
            let session = AVAudioSession.sharedInstance()
            try session.overrideOutputAudioPort(.none)
            if let category = originalCategory, let mode = originalMode, let options = originalOptions {
                try session.setCategory(category, mode: mode, options: options)
            }
            try session.setActive(false, options: .notifyOthersOnDeactivation)
            originalCategory = nil
            originalMode = nil
            originalOptions = nil
            call.resolve()
        } catch {
            call.reject("The audio route could not be restored.", nil, error)
        }
    }
}
