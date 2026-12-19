package com.nexus.chat.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import java.util.Map;

/**
 * Builds and posts the incoming-call notification for Nexus Chat.
 *
 * <p>The notification is a high-importance heads-up with a full-screen intent so that a backgrounded
 * or killed app can ring like a native phone call. It is reused as the foreground notification of
 * {@link IncomingCallService} and, on the fallback path, posted directly from
 * {@link NexusMessagingService}.
 */
public final class CallNotifications {

    /** Shared call channel; also referenced by the FCM default-channel meta-data in the manifest. */
    public static final String CHANNEL_ID = "nexus-calls";

    /**
     * Action stamped on the intent that launches {@link MainActivity} from the call notification.
     * {@link MainActivity} checks for it to decide whether to forward the call to the WebView.
     */
    public static final String ACTION_INCOMING_CALL = "nexus.intent.INCOMING_CALL";

    private static final String EXTRA_CALL_ID = "callId";
    private static final String EXTRA_CHAT_ID = "chatId";
    private static final String EXTRA_FROM_USER_ID = "fromUserId";
    private static final String EXTRA_FROM_NAME = "fromName";
    private static final String EXTRA_FROM_AVATAR = "fromAvatar";
    private static final String EXTRA_KIND = "kind";
    private static final String EXTRA_SEQ = "seq";
    private static final String EXTRA_EXPIRES_AT = "expiresAt";
    private static final String EXTRA_SIP_STAGE = "sipStage";
    /** Marks a launch intent fired by the notification's Answer button, so it answers on open. */
    private static final String EXTRA_ANSWER = "answerCall";

    private CallNotifications() {}

    /** Creates the high-importance call channel once (no-op on API < 26 or if it exists). */
    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) {
            return;
        }

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.call_channel_name),
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription(context.getString(R.string.call_channel_description));
        channel.enableLights(true);
        channel.setLightColor(Color.BLUE);
        channel.enableVibration(false);

        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        // The foreground service owns the system ringtone lifecycle. Keeping the
        // channel silent prevents the notification and service from ringing twice.
        channel.setSound(null, attributes);

        manager.createNotificationChannel(channel);
    }

    /**
     * Builds the incoming-call notification: CATEGORY_CALL, max priority, ongoing, non-auto-cancel,
     * with a full-screen intent that opens {@link MainActivity}. On Android 12+ it is rendered with
     * the call template (Answer/Decline actions); the plain builder is used on older releases.
     */
    public static Notification buildIncomingCallNotification(Context context, Map<String, Object> payload) {
        ensureChannel(context);

        String fromName = stringValue(payload, "fromName", "Incoming call");
        String kind = stringValue(payload, "kind", "voice");
        String text = "video".equals(kind) ? "Incoming video call" : "Incoming voice call";

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent contentIntent = PendingIntent.getActivity(context, 0, launchIntent(context, payload, false), piFlags);
        PendingIntent fullScreenIntent = PendingIntent.getActivity(context, 1, launchIntent(context, payload, false), piFlags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_call)
            .setContentTitle(fromName)
            .setContentText(text)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            .setAutoCancel(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(contentIntent)
            .setFullScreenIntent(fullScreenIntent, true);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Person caller = new Person.Builder().setName(fromName).setImportant(true).build();

            // Answer opens the app AND reports the answer, so a tap on the notification answers the
            // call in one step (matching the iOS CallKit Answer action) instead of only opening the
            // in-app ringing screen.
            PendingIntent answerIntent = PendingIntent.getActivity(
                context, 2, launchIntent(context, payload, true), piFlags
            );

            // Decline stops the foreground service and reports the decline to the call layer so the
            // caller hears "declined" rather than ringing out to "no answer".
            Intent decline = new Intent(context, IncomingCallService.class)
                .setAction(IncomingCallService.ACTION_DECLINE)
                .putExtra(IncomingCallService.EXTRA_CALL_ID, stringValue(payload, "callId", null));
            PendingIntent declineIntent = PendingIntent.getService(context, 3, decline, piFlags);

            builder.setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declineIntent, answerIntent));
            builder.addPerson(caller);
        }

        return builder.build();
    }

    /** Posts the incoming-call notification directly (fallback when the service cannot start). */
    public static void showIncomingCall(Context context, Map<String, Object> payload) {
        try {
            NotificationManagerCompat.from(context)
                .notify(IncomingCallService.NOTIFICATION_ID, buildIncomingCallNotification(context, payload));
        } catch (SecurityException ignored) {
            // POST_NOTIFICATIONS not granted on Android 13+; nothing more we can do here.
        }
    }

    /** Clears the incoming-call notification. */
    public static void cancel(Context context) {
        NotificationManagerCompat.from(context).cancel(IncomingCallService.NOTIFICATION_ID);
    }

    /** True when the launch came from the notification's Answer button (rather than its body). */
    public static boolean isAnswerIntent(Intent intent) {
        return intent != null && intent.getBooleanExtra(EXTRA_ANSWER, false);
    }

    private static Intent launchIntent(Context context, Map<String, Object> payload, boolean answer) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(ACTION_INCOMING_CALL);
        intent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        intent.putExtra(EXTRA_CALL_ID, stringValue(payload, "callId", null));
        intent.putExtra(EXTRA_CHAT_ID, stringValue(payload, "chatId", null));
        intent.putExtra(EXTRA_FROM_USER_ID, stringValue(payload, "fromUserId", null));
        intent.putExtra(EXTRA_FROM_NAME, stringValue(payload, "fromName", null));
        intent.putExtra(EXTRA_FROM_AVATAR, stringValue(payload, "fromAvatar", null));
        intent.putExtra(EXTRA_KIND, stringValue(payload, "kind", "voice"));
        intent.putExtra(EXTRA_SEQ, stringValue(payload, "seq", "1"));
        intent.putExtra(EXTRA_EXPIRES_AT, stringValue(payload, "expiresAt", String.valueOf(System.currentTimeMillis() + 45000)));
        intent.putExtra(EXTRA_SIP_STAGE, stringValue(payload, "sipStage", "180"));
        intent.putExtra(EXTRA_ANSWER, answer);
        return intent;
    }

    private static String stringValue(Map<String, Object> payload, String key, String fallback) {
        Object value = payload == null ? null : payload.get(key);
        return value == null ? fallback : value.toString();
    }
}
