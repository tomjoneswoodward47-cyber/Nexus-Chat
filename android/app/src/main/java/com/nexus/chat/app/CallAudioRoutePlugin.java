package com.nexus.chat.app;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "CallAudioRoute")
public class CallAudioRoutePlugin extends Plugin {
    private Integer originalMode;
    private Boolean originalSpeakerphone;
    private AudioDeviceInfo originalCommunicationDevice;
    private AudioManager.OnCommunicationDeviceChangedListener communicationDeviceListener;

    @Override
    public void load() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AudioManager audio = audioManager();
            communicationDeviceListener = (device) -> notifyListeners("routeChanged", routeObject(device));
            audio.addOnCommunicationDeviceChangedListener(getContext().getMainExecutor(), communicationDeviceListener);
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && communicationDeviceListener != null) {
            audioManager().removeOnCommunicationDeviceChangedListener(communicationDeviceListener);
        }
        restoreAudioRoute();
        super.handleOnDestroy();
    }

    private JSObject routeObject(AudioDeviceInfo device) {
        JSObject result = new JSObject();
        if (device == null) {
            result.put("route", "system");
            result.put("enabled", false);
            return result;
        }
        boolean speaker = device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
        boolean bluetooth = device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
            || device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP;
        boolean wired = device.getType() == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
            || device.getType() == AudioDeviceInfo.TYPE_WIRED_HEADSET
            || device.getType() == AudioDeviceInfo.TYPE_USB_HEADSET;
        result.put("route", speaker ? "loudspeaker" : (bluetooth ? "bluetooth" : (wired ? "wired" : "earpiece")));
        result.put("enabled", speaker);
        return result;
    }

    @PluginMethod
    public void getRoute(PluginCall call) {
        try {
            AudioManager audio = audioManager();
            boolean speaker = false;
            boolean bluetooth = false;
            boolean wired = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                AudioDeviceInfo device = audio.getCommunicationDevice();
                if (device != null) {
                    speaker = device.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
                    bluetooth = device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                        device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP;
                    wired = device.getType() == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                        device.getType() == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                        device.getType() == AudioDeviceInfo.TYPE_USB_HEADSET;
                }
            } else {
                speaker = audio.isSpeakerphoneOn();
            }
            JSObject result = new JSObject();
            result.put("route", speaker ? "loudspeaker" : (bluetooth ? "bluetooth" : (wired ? "wired" : "earpiece")));
            result.put("enabled", speaker);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("The current audio route could not be read.", error);
        }
    }

    @PluginMethod
    public synchronized void setSpeakerphone(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("The speakerphone state is required.");
            return;
        }
        Boolean active = call.getBoolean("active");
        boolean activateCommunication = active == null || active;

        try {
            AudioManager audio = audioManager();
            if (originalMode == null) {
                originalMode = audio.getMode();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    originalCommunicationDevice = audio.getCommunicationDevice();
                } else {
                    originalSpeakerphone = audio.isSpeakerphoneOn();
                }
            }
            if (activateCommunication) {
                audio.setMode(AudioManager.MODE_IN_COMMUNICATION);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (!enabled) {
                    audio.clearCommunicationDevice();
                } else {
                    int deviceType = AudioDeviceInfo.TYPE_BUILTIN_SPEAKER;
                    AudioDeviceInfo device = null;
                    for (AudioDeviceInfo output : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                        if (output.getType() == deviceType) {
                            device = output;
                            break;
                        }
                    }
                    if (device == null || !audio.setCommunicationDevice(device)) {
                        throw new IllegalStateException("The selected audio route is unavailable.");
                    }
                }
            } else {
                audio.setSpeakerphoneOn(enabled);
            }
            JSObject result = new JSObject();
            result.put("enabled", enabled);
            call.resolve(result);
        } catch (Exception error) {
            try {
                restoreAudioRoute();
            } catch (Exception restoreError) {
                error.addSuppressed(restoreError);
            }
            call.reject("The audio route could not be changed.", error);
        }
    }

    @PluginMethod
    public synchronized void reset(PluginCall call) {
        try {
            restoreAudioRoute();
            call.resolve();
        } catch (Exception error) {
            call.reject("The audio route could not be restored.", error);
        }
    }

    private AudioManager audioManager() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    private void restoreAudioRoute() {
        if (originalMode == null) return;
        AudioManager audio = audioManager();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (originalCommunicationDevice != null) audio.setCommunicationDevice(originalCommunicationDevice);
            else audio.clearCommunicationDevice();
        } else if (originalSpeakerphone != null) {
            audio.setSpeakerphoneOn(originalSpeakerphone);
        }
        audio.setMode(originalMode);
        originalMode = null;
        originalSpeakerphone = null;
        originalCommunicationDevice = null;
    }
}
