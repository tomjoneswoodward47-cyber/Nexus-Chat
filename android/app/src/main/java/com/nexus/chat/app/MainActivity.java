package com.nexus.chat.app;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import java.util.HashMap;
import java.util.Map;
import java.time.Instant;
import android.os.Build;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallAudioRoutePlugin.class);
        registerPlugin(NexusPushPlugin.class);
        super.onCreate(savedInstanceState);
        // Cold-start full-screen launch from the incoming-call notification.
        handleCallIntent(getIntent());
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleCallIntent(intent);
    }

    /**
     * Forwards the incoming-call extras carried by the notification's full-screen/content intent to
     * the web layer via the NexusPush plugin so a cold start rings the in-app call UI.
     */
    private void handleCallIntent(Intent intent) {
        if (intent == null || !CallNotifications.ACTION_INCOMING_CALL.equals(intent.getAction())) {
            return;
        }

        Map<String, Object> payload = new HashMap<>();
        payload.put("type", "call");
        payload.put("callId", intent.getStringExtra("callId"));
        payload.put("chatId", intent.getStringExtra("chatId"));
        payload.put("fromUserId", intent.getStringExtra("fromUserId"));
        payload.put("fromName", intent.getStringExtra("fromName"));
        payload.put("fromAvatar", intent.getStringExtra("fromAvatar"));
        payload.put("kind", intent.getStringExtra("kind"));
        payload.put("seq", parsePositiveLong(intent.getStringExtra("seq"), 1));
        payload.put("expiresAt", parsePositiveLong(intent.getStringExtra("expiresAt"), System.currentTimeMillis() + 45000));
        payload.put("sipStage", "183".equals(intent.getStringExtra("sipStage")) ? "183" : "180");

        boolean answered = CallNotifications.isAnswerIntent(intent);
        // Clear the action so a re-delivered intent (config change / process restore) does not re-ring.
        intent.setAction(null);
        NexusPushPlugin.emitCall(this, payload);
        // A tap on the notification's Answer button answers the call in one step. The action is held
        // by the call layer until the ringing session exists (it may arrive before the WebView has
        // finished handling the call payload above), so it is never lost to the startup race.
        if (answered) {
            Object callId = payload.get("callId");
            if (callId != null) NexusPushPlugin.emitCallAction(this, "answer", callId.toString());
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
