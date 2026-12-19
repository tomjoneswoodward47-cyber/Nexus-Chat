package com.nexus.chat.app;

import android.content.Context;
import android.os.Build;
import androidx.annotation.NonNull;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.HashMap;
import java.util.Map;
import java.time.Instant;

/**
 * Receives Firebase Cloud Messaging traffic for Nexus Chat.
 *
 * <p>This service is intentionally call-only: a message is acted on solely when its data payload
 * carries {@code type = "call"}. Anything else is ignored so that this native path never competes
 * with the app's other notification surfaces.
 *
 * <p>It lives in the {@code gms} source set, not {@code main}, so the Firebase-free {@code foss}
 * flavour neither compiles it nor registers it in the manifest.
 */
public class NexusMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        NexusPushPlugin.emitToken(getApplicationContext(), token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        super.onMessageReceived(message);

        Map<String, String> data = message.getData();
        String messageType = data == null ? null : data.get("type");
        if (data == null || !("call".equals(messageType) || "call_state".equals(messageType))) {
            return;
        }

        Map<String, Object> payload = new HashMap<>();
        payload.put("type", "call");
        payload.put("callId", data.get("callId"));
        payload.put("chatId", data.get("chatId"));
        payload.put("fromUserId", data.get("fromUserId"));
        payload.put("fromName", data.get("fromName"));
        payload.put("fromAvatar", data.get("fromAvatar"));
        payload.put("kind", "video".equals(data.get("kind")) ? "video" : "voice");
        payload.put("seq", parsePositiveLong(data.get("seq"), 1));
        payload.put("expiresAt", parsePositiveLong(data.get("expiresAt"), System.currentTimeMillis() + 45000));
        payload.put("sipStage", "183".equals(data.get("sipStage")) ? "183" : "180");
        payload.put("status", data.get("status"));

        Context context = getApplicationContext();
        String status = data.get("status");
        if ("ACCEPTED".equals(status) || "DECLINED".equals(status)
            || "CANCELED".equals(status) || "MISSED".equals(status)
            || "ENDED".equals(status)) {
            IncomingCallService.end(context);
            return;
        }
        try {
            IncomingCallService.start(context, payload);
        } catch (Exception error) {
            // Foreground-service start can be rejected on some OEM/API combinations;
            // fall back to posting the incoming-call notification directly.
            CallNotifications.showIncomingCall(context, payload);
        }

    }

    private static long parsePositiveLong(String value, long fallback) {
        try {
            long parsed = Long.parseLong(value);
            return parsed > 0 ? parsed : fallback;
        } catch (Exception error) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    long parsed = Instant.parse(value).toEpochMilli();
                    return parsed > 0 ? parsed : fallback;
                } catch (Exception ignored) { }
            }
            return fallback;
        }
    }
}
