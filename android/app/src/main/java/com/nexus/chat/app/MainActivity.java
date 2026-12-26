package com.nexus.chat.app;

import android.content.Intent;
import android.os.Bundle;
import android.os.Build;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.HashMap;
import java.util.Map;
import java.time.Instant;

public class MainActivity extends BridgeActivity {
    // Latest system-bar insets, in physical pixels, as reported by the window.
    private int insetTopPx = 0;
    private int insetBottomPx = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallAudioRoutePlugin.class);
        registerPlugin(NexusPushPlugin.class);
        super.onCreate(savedInstanceState);
        publishSafeAreaInsets();
        // Cold-start full-screen launch from the incoming-call notification.
        handleCallIntent(getIntent());
    }

    /**
     * Publishes the real system-bar insets to the web layer as the
     * `--native-inset-top` / `--native-inset-bottom` CSS variables. Android 15+
     * draws the app edge-to-edge, but the Android WebView can report 0 for
     * env(safe-area-inset-*) even while it is drawing under a system bar, which
     * left the bottom navigation underneath a 3-button navigation bar and
     * untappable. index.css takes the max of env() and these values so the
     * header and bottom navigation always clear the bars.
     */
    private void publishSafeAreaInsets() {
        final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        ViewCompat.setOnApplyWindowInsetsListener(webView, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            insetTopPx = bars.top;
            insetBottomPx = bars.bottom;
            applySafeAreaInsets(webView);
            return windowInsets;
        });
        // The insets listener usually fires while the WebView still shows
        // about:blank, so the variables are re-applied once the app document has
        // actually loaded and its <html> element exists.
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView loaded) {
                applySafeAreaInsets(loaded);
            }
        });
        ViewCompat.requestApplyInsets(webView);
    }

    /**
     * Writes the stored insets onto the document root. The insets are physical
     * pixels, so they are divided by the display density to match the CSS pixel
     * (dp) grid the WebView lays out on under `width=device-width`.
     */
    private void applySafeAreaInsets(WebView webView) {
        if (webView == null) return;
        float density = getResources().getDisplayMetrics().density;
        int top = Math.round(insetTopPx / density);
        int bottom = Math.round(insetBottomPx / density);
        String js = "document.documentElement.style.setProperty('--native-inset-top','" + top + "px');"
                + "document.documentElement.style.setProperty('--native-inset-bottom','" + bottom + "px');";
        webView.post(() -> webView.evaluateJavascript(js, null));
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
