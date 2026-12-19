package com.nexus.chat.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.ComponentName;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;
import android.graphics.Color;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.media.AudioManager;
import android.app.NotificationManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.JSArray;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.List;
import java.util.Map;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executors;
import org.json.JSONException;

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
    /** A native call action (answer/decline/mute) that arrived before the WebView existed. */
    private static JSObject pendingAction;
    /** Fallback pulse used when the JS layer does not supply a per-ringtone pattern. */
    private static final long[] DEFAULT_VIBRATE_PATTERN = { 0, 180, 120, 180, 520, 180, 120, 180, 620 };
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
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audio != null && audio.getRingerMode() == AudioManager.RINGER_MODE_SILENT) {
            call.resolve(new JSObject());
            return;
        }
        NotificationManager notifications = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            && notifications != null
            && notifications.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL) {
            call.resolve(new JSObject());
            return;
        }
        Vibrator device = getVibrator();
        if (device != null) {
            long[] pattern = toLongArray(call.getArray("pattern"), DEFAULT_VIBRATE_PATTERN);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                device.vibrate(VibrationEffect.createWaveform(pattern, 0));
            } else {
                device.vibrate(pattern, 0);
            }
        }
        call.resolve(new JSObject());
    }

    /** Converts a JS pattern array into a millisecond pulse array, or the fallback. */
    private static long[] toLongArray(JSArray array, long[] fallback) {
        if (array == null) return fallback;
        List<Object> values;
        try {
            values = array.toList();
        } catch (JSONException error) {
            // A malformed pattern falls back to the default pulse.
            return fallback;
        }
        if (values == null || values.size() < 2) return fallback;
        long[] pattern = new long[values.size()];
        for (int i = 0; i < values.size(); i++) {
            Object value = values.get(i);
            pattern[i] = value instanceof Number ? ((Number) value).longValue() : 0L;
        }
        return pattern;
    }

    @PluginMethod
    public void stopVibration(PluginCall call) {
        Vibrator device = getVibrator();
        if (device != null) device.cancel();
        IncomingCallService.end(getContext());
        CallNotifications.cancel(getContext());
        call.resolve(new JSObject());
    }

    @Override
    public void load() {
        instance = this;
        registerSelfManagedPhoneAccount();
        // Replay anything that arrived before the WebView existed.
        if (cachedToken != null) {
            notifyListeners("pushToken", tokenPayload(cachedToken), true);
        }
        if (pendingCall != null) {
            notifyListeners("callNotification", pendingCall, true);
        }
        if (pendingAction != null) {
            notifyListeners("callAction", pendingAction, true);
            pendingAction = null;
        }
    }

    private void registerSelfManagedPhoneAccount() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        TelecomManager telecom = (TelecomManager) getContext().getSystemService(Context.TELECOM_SERVICE);
        if (telecom == null) return;
        ComponentName component = new ComponentName(getContext(), NexusConnectionService.class);
        PhoneAccountHandle handle = new PhoneAccountHandle(component, "nexus-chat");
        PhoneAccount account = PhoneAccount.builder(handle, "Nexus Chat")
            .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
            .setHighlightColor(Color.parseColor("#2563EB"))
            .build();
        telecom.registerPhoneAccount(account);
    }

    /**
     * Emits a native call action to the web layer. The handler maps these onto the same
     * answer/decline/end/mute code paths as the in-app buttons. When the WebView is not alive yet
     * (a cold start launched from the call notification's Answer button) the action is cached and
     * replayed once the plugin loads, so a tap is never silently dropped.
     */
    public static void emitCallAction(Context context, String type, String callId) {
        JSObject data = new JSObject();
        data.put("type", type);
        data.put("callId", callId);
        if (instance != null) {
            instance.notifyListeners("callAction", data, true);
        } else {
            pendingAction = data;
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
        IncomingCallService.end(getContext());
        pendingCall = null;
        pendingAction = null;
        call.resolve();
    }

    @PluginMethod
    public void setRingtone(PluginCall call) {
        String ringtoneId = call.getString("ringtoneId");
        if (ringtoneId == null || ringtoneId.trim().isEmpty()) {
            ringtoneId = "elegant";
        }
        android.content.SharedPreferences.Editor editor = getContext()
            .getSharedPreferences("nexus.call", Context.MODE_PRIVATE)
            .edit()
            .putString("ringtone", ringtoneId.trim());
        JSArray pattern = call.getArray("vibratePattern");
        if (pattern != null) {
            try {
                List<Object> values = pattern.toList();
                if (values != null && values.size() >= 2) {
                    StringBuilder builder = new StringBuilder();
                    for (Object value : values) {
                        long pulse = value instanceof Number ? ((Number) value).longValue() : 0L;
                        if (builder.length() > 0) builder.append(',');
                        builder.append(pulse);
                    }
                    editor.putString("ringtone_pattern", builder.toString());
                }
            } catch (JSONException error) {
                // A malformed pattern simply leaves the stored pulse unchanged.
            }
        }
        editor.apply();
        call.resolve(new JSObject());
    }

    @PluginMethod
    public void downloadRingtone(PluginCall call) {
        String ringtoneId = call.getString("ringtoneId");
        String assetUrl = call.getString("assetUrl");
        if (ringtoneId == null || assetUrl == null) {
            call.reject("A ringtone id and asset URL are required.");
            return;
        }
        Executors.newSingleThreadExecutor().execute(() -> {
            HttpURLConnection connection = null;
            try {
                File directory = new File(getContext().getFilesDir(), "ringtones");
                if (!directory.exists() && !directory.mkdirs()) throw new Exception("Could not create ringtone cache.");
                // Preserve the real extension so `.mp3` and `.wav` both resolve.
                String path = new URL(assetUrl).getPath();
                int dot = path.lastIndexOf('.');
                String extension = dot >= 0 ? path.substring(dot + 1).toLowerCase() : "";
                if (extension.isEmpty()) extension = "wav";
                File file = new File(directory, ringtoneId + "." + extension);
                connection = (HttpURLConnection) new URL(assetUrl).openConnection();
                connection.setConnectTimeout(10000);
                connection.setReadTimeout(10000);
                connection.setRequestMethod("GET");
                connection.connect();
                if (connection.getResponseCode() != 200) throw new Exception("Ringtone download failed.");
                try (InputStream input = connection.getInputStream();
                     FileOutputStream output = new FileOutputStream(file)) {
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
                }
                JSObject result = new JSObject();
                result.put("uri", file.toURI().toString());
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Could not download the ringtone.", error);
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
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
