package com.nexus.chat.app;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.media.MediaPlayer;
import android.media.AudioAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.app.NotificationManager;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import java.io.Serializable;
import java.util.HashMap;
import java.util.Map;
import java.time.Instant;
import java.io.File;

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
    private MediaPlayer fallbackRinger;
    private Vibrator vibrator;
    private boolean ringerAndVibrationStarted;
    private String activeCallId;
    private final Handler timeoutHandler = new Handler(Looper.getMainLooper());
    private final Runnable timeoutStop = this::endIncomingCall;

    /** Starts the service with the incoming-call payload. */
    public static void start(Context context, Map<String, Object> payload) {
        Intent intent = new Intent(context, IncomingCallService.class);
        intent.setAction(ACTION_START);
        intent.putExtra(EXTRA_PAYLOAD, new HashMap<>(payload));
        ContextCompat.startForegroundService(context, intent);
    }

    public static void end(Context context) {
        Intent intent = new Intent(context, IncomingCallService.class);
        intent.setAction(ACTION_END);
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
        activeCallId = stringValue(payload, "callId", null);

        Notification notification = CallNotifications.buildIncomingCallNotification(this, payload);
        startRingerAndVibration();
        scheduleExpiry(payload);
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

    private void scheduleExpiry(HashMap<String, Object> payload) {
        timeoutHandler.removeCallbacks(timeoutStop);
        long expiresAt = parseLong(stringValue(payload, "expiresAt", null), 0);
        if (expiresAt <= 0) return;
        long delay = Math.max(0, expiresAt - System.currentTimeMillis());
        timeoutHandler.postDelayed(timeoutStop, delay);
    }

    private void startFallbackRinger() {
        try {
            if (ringer != null) {
                try { ringer.stop(); } catch (Exception ignored) { }
            }
            fallbackRinger = MediaPlayer.create(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
            if (fallbackRinger == null) return;
            fallbackRinger.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            fallbackRinger.setLooping(true);
            fallbackRinger.start();
        } catch (Exception error) {
            stopFallbackRinger();
        }
    }

    private void stopFallbackRinger() {
        if (fallbackRinger != null) {
            try {
                if (fallbackRinger.isPlaying()) fallbackRinger.stop();
                fallbackRinger.release();
            } catch (Exception ignored) { }
            fallbackRinger = null;
        }
    }

    private void startRingerAndVibration() {
        if (ringerAndVibrationStarted) return;
        ringerAndVibrationStarted = true;
        try {
            AudioManager audio = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (audio == null) return;
            NotificationManager notifications = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            boolean dndActive = notifications != null
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                && notifications.getCurrentInterruptionFilter() != NotificationManager.INTERRUPTION_FILTER_ALL;
            int ringerMode = audio.getRingerMode();
            if (ringerMode == AudioManager.RINGER_MODE_SILENT || dndActive) return;
            if (ringerMode == AudioManager.RINGER_MODE_NORMAL) {
                String ringtoneId = getRingtoneId();
                if (!"system_default".equals(ringtoneId)) {
                    boolean presetStarted = false;
                    File cached = new File(getFilesDir(), "ringtones/" + ringtoneId + ".wav");
                    if (cached.isFile() && cached.length() > 100) {
                        fallbackRinger = MediaPlayer.create(this, android.net.Uri.fromFile(cached));
                        if (fallbackRinger != null) {
                            fallbackRinger.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build());
                            fallbackRinger.setLooping(true);
                            fallbackRinger.start();
                            presetStarted = true;
                        }
                    }
                    if (!presetStarted) {
                        int resourceId = getResources().getIdentifier("nexus_" + ringtoneId, "raw", getPackageName());
                        if (resourceId == 0) {
                            resourceId = getResources().getIdentifier(ringtoneId, "raw", getPackageName());
                        }
                        if (resourceId != 0) {
                            fallbackRinger = MediaPlayer.create(this, resourceId);
                            if (fallbackRinger != null) {
                                fallbackRinger.setAudioAttributes(new AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                    .build());
                                fallbackRinger.setLooping(true);
                                fallbackRinger.start();
                                presetStarted = true;
                            }
                        }
                    }
                    if (!presetStarted) {
                        ringer = RingtoneManager.getRingtone(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
                        if (ringer != null) {
                            ringer.setAudioAttributes(new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build());
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) ringer.setLooping(true);
                            ringer.play();
                        }
                    }
                } else {
                    ringer = RingtoneManager.getRingtone(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
                    if (ringer != null) {
                        ringer.setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build());
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) ringer.setLooping(true);
                        ringer.play();
                    }
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (vibrator != null) {
                    vibrator.vibrate(VibrationEffect.createWaveform(
                        new long[] { 0, 180, 120, 180, 520, 180, 120, 180, 620 },
                        new int[] { 0, 180, 80, 180, 0, 180, 80, 180, 0 },
                        0
                    ));
                }
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (vibrator != null) vibrator.vibrate(
                    new long[] { 0, 180, 120, 180, 520, 180, 120, 180, 620 },
                    0
                );
            }
        } catch (Exception error) {
            stopRingerAndVibration();
        }
    }

    private void stopRingerAndVibration() {
        timeoutHandler.removeCallbacks(timeoutStop);
        if (ringer != null) {
            try { ringer.stop(); } catch (Exception ignored) { }
            ringer = null;
        }
        stopFallbackRinger();
        if (vibrator != null) {
            try { vibrator.cancel(); } catch (Exception ignored) { }
            vibrator = null;
        }
        ringerAndVibrationStarted = false;
        activeCallId = null;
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

    private static String stringValue(Map<String, Object> payload, String key, String fallback) {
        Object value = payload == null ? null : payload.get(key);
        return value == null ? fallback : value.toString();
    }

    private static long parseLong(String value, long fallback) {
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

    private String getRingtoneId() {
        try {
            SharedPreferences preferences = getSharedPreferences("nexus.call", MODE_PRIVATE);
            String id = preferences.getString("ringtone", "elegant");
            return id == null || id.trim().isEmpty() ? "elegant" : id.trim();
        } catch (Exception error) {
            return "elegant";
        }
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
