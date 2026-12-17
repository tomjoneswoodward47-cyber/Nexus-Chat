package com.nexus.chat.app;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import java.io.Serializable;
import java.util.HashMap;
import java.util.Map;

/**
 * Foreground service that keeps the process alive while a call is incoming/active.
 *
 * <p>Started from {@link NexusMessagingService} when a {@code type = "call"} push arrives. It runs
 * as a {@code phoneCall} foreground service on API 29+ (plain foreground service on older releases)
 * and reuses the incoming-call notification built by {@link CallNotifications}.
 */
public class IncomingCallService extends Service {

    public static final String ACTION_START = "com.nexus.chat.app.action.START_INCOMING_CALL";
    public static final String ACTION_END = "com.nexus.chat.app.action.END_INCOMING_CALL";
    public static final String EXTRA_PAYLOAD = "payload";
    public static final int NOTIFICATION_ID = 0x4E58; // "NX"
    private Ringtone ringer;
    private Vibrator vibrator;
    private boolean ringerAndVibrationStarted;

    /** Starts the service with the incoming-call payload. */
    public static void start(Context context, Map<String, Object> payload) {
        Intent intent = new Intent(context, IncomingCallService.class);
        intent.setAction(ACTION_START);
        intent.putExtra(EXTRA_PAYLOAD, new HashMap<>(payload));
        ContextCompat.startForegroundService(context, intent);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_END.equals(intent.getAction())) {
            return endIncomingCall();
        }

        HashMap<String, Object> payload = readPayload(intent);
        if (payload == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        Notification notification = CallNotifications.buildIncomingCallNotification(this, payload);
        startRingerAndVibration();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception error) {
            // Some OEMs/API levels reject the phoneCall foreground type. Fall back to a
            // plain posted notification so the incoming call stays visible.
            CallNotifications.showIncomingCall(this, payload);
        }
        return START_NOT_STICKY;
    }

    private int endIncomingCall() {
        stopRingerAndVibration();
        CallNotifications.cancel(this);
        stopSelf();
        return START_NOT_STICKY;
    }

    private void startRingerAndVibration() {
        if (ringerAndVibrationStarted) return;
        ringerAndVibrationStarted = true;
        try {
            AudioManager audio = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (audio == null || audio.getRingerMode() == AudioManager.RINGER_MODE_SILENT) return;
            ringer = RingtoneManager.getRingtone(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
            ringer.play();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (vibrator != null) {
                    vibrator.vibrate(VibrationEffect.createWaveform(new long[] { 0, 1000, 1000 }, 0));
                }
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (vibrator != null) vibrator.vibrate(new long[] { 0, 1000, 1000 }, 0);
            }
        } catch (Exception error) {
            stopRingerAndVibration();
        }
    }

    private void stopRingerAndVibration() {
        if (ringer != null) {
            try { ringer.stop(); } catch (Exception ignored) { }
            ringer = null;
        }
        if (vibrator != null) {
            try { vibrator.cancel(); } catch (Exception ignored) { }
            vibrator = null;
        }
        ringerAndVibrationStarted = false;
    }

    @Override
    public void onDestroy() {
        stopRingerAndVibration();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @SuppressWarnings("unchecked")
    private HashMap<String, Object> readPayload(Intent intent) {
        if (intent == null) {
            return null;
        }
        Serializable raw = intent.getSerializableExtra(EXTRA_PAYLOAD);
        if (raw instanceof HashMap) {
            return (HashMap<String, Object>) raw;
        }
        return null;
    }
}
