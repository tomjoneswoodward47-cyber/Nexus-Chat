package com.nexus.chat.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Map;

/**
 * Native bridge for incoming-call push.
 *
 * <p>The web layer reaches this plugin as {@code globalThis.Capacitor.Plugins.NexusPush} and uses:
 * <ul>
 *   <li>{@code getToken()} -> {@code { token, platform }}</li>
 *   <li>{@code requestPermissions()} -> {@code { granted }} (Android 13+ POST_NOTIFICATIONS)</li>
 *   <li>{@code addListener('pushToken', cb)} -> {@code { token, platform }}</li>
 *   <li>{@code addListener('callNotification', cb)} -> incoming-call payload</li>
 * </ul>
 *
 * <p>FCM tokens and messages can arrive while the WebView (and therefore this plugin instance) is
 * not alive. To cover that cold-start case the helpers {@link #emitToken(Context, String)} and
 * {@link #emitCall(Context, Map)} cache the latest values statically and replay them through
 * Capacitor's retained-event mechanism, both when the plugin loads and when a listener attaches.
 */
@CapacitorPlugin(
    name = "NexusPush",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class NexusPushPlugin extends Plugin {

    private static NexusPushPlugin instance;
    private static String cachedToken;
    private static JSObject pendingCall;
    private Vibrator vibrator;

    private Vibrator getVibrator() {
        if (vibrator != null) return vibrator;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager manager = getContext().getSystemService(VibratorManager.class);
            vibrator = manager == null ? null : manager.getDefaultVibrator();
        } else {
            vibrator = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
        }
        return vibrator;
    }

    @PluginMethod
    public void startVibration(PluginCall call) {
        Vibrator device = getVibrator();
        if (device != null) {
            long[] pattern = new long[] { 0, 1000, 1000 };
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                device.vibrate(VibrationEffect.createWaveform(pattern, 0));
            } else {
                device.vibrate(pattern, 0);
            }
        }
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void stopVibration(PluginCall call) {
        Vibrator device = getVibrator();
        if (device != null) device.cancel();
        CallNotifications.cancel(getContext());
        call.resolve(new JSObject());
    }

    @Override
    public void load() {
        instance = this;
        // Replay anything that arrived before the WebView existed.
        if (cachedToken != null) {
            notifyListeners("pushToken", tokenPayload(cachedToken), true);
        }
        if (pendingCall != null) {
            notifyListeners("callNotification", pendingCall, true);
        }
    }

    @PluginMethod
    public void getToken(PluginCall call) {
        call.resolve(tokenPayload(cachedToken));
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        // POST_NOTIFICATIONS is only a runtime permission on Android 13+.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            resolvePermission(call, true);
            return;
        }
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            resolvePermission(call, true);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsCallback");
    }

    @PluginMethod
    public void dismissCall(PluginCall call) {
        Intent intent = new Intent(getContext(), IncomingCallService.class);
        intent.setAction(IncomingCallService.ACTION_END);
        getContext().startService(intent);
        pendingCall = null;
        call.resolve();
    }

    @PermissionCallback
    private void notificationsCallback(PluginCall call) {
        resolvePermission(call, getPermissionState("notifications") == PermissionState.GRANTED);
    }

    private void resolvePermission(PluginCall call, boolean granted) {
        JSObject result = new JSObject();
        result.put("granted", granted);
        call.resolve(result);
    }

    // ---------------------------------------------------------------------
    // Static helpers used by NexusMessagingService and MainActivity.
    // ---------------------------------------------------------------------

    /** Caches the latest FCM registration token and replays it to JS if the bridge is alive. */
    public static void emitToken(Context context, String token) {
        cachedToken = token;
        if (instance != null) {
            instance.notifyListeners("pushToken", tokenPayload(token), true);
        }
    }

    /** Caches the latest incoming-call payload and replays it to JS if the bridge is alive. */
    public static void emitCall(Context context, Map<String, Object> payload) {
        JSObject data = new JSObject();
        if (payload != null) {
            for (Map.Entry<String, Object> entry : payload.entrySet()) {
                data.put(entry.getKey(), entry.getValue());
            }
        }
        pendingCall = data;
        if (instance != null) {
            instance.notifyListeners("callNotification", data, true);
        }
    }

    private static JSObject tokenPayload(String token) {
        JSObject result = new JSObject();
        result.put("token", token);
        result.put("platform", "android");
        return result;
    }
}
