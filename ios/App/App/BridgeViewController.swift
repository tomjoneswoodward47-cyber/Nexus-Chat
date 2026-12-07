import Capacitor

class BridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(CallAudioRoutePlugin())
        bridge?.registerPluginInstance(NexusPushPlugin.shared)
    }
}
