package com.nexus.chat.app;

import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.DisconnectCause;
import android.telecom.TelecomManager;

public class NexusConnectionService extends ConnectionService {
    @Override
    public Connection onCreateIncomingConnection(
        android.telecom.PhoneAccountHandle accountHandle,
        ConnectionRequest request
    ) {
        Bundle extras = request.getExtras();
        String callId = extras == null ? "" : extras.getString(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, "");
        NexusConnection connection = new NexusConnection(callId, getApplicationContext());
        connection.setConnectionProperties(Connection.PROPERTY_SELF_MANAGED);
        connection.setAddress(Uri.parse("nexus://call/" + callId), TelecomManager.PRESENTATION_ALLOWED);
        connection.setRinging();
        connection.setInitialized();
        return connection;
    }

    @Override
    public Connection onCreateOutgoingConnection(
        android.telecom.PhoneAccountHandle accountHandle,
        ConnectionRequest request
    ) {
        NexusConnection connection = new NexusConnection("", getApplicationContext());
        connection.setConnectionProperties(Connection.PROPERTY_SELF_MANAGED);
        connection.setDialing();
        connection.setInitialized();
        return connection;
    }

    private static class NexusConnection extends Connection {
        private final String callId;
        private final Context context;

        NexusConnection(String callId, Context context) {
            this.callId = callId;
            this.context = context;
            setConnectionProperties(PROPERTY_SELF_MANAGED);
        }

        @Override
        public void onAnswer() {
            setActive();
            NexusPushPlugin.emitCallAction(context, "answer", callId);
        }

        @Override
        public void onAnswer(int videoState) {
            onAnswer();
        }

        @Override
        public void onReject() {
            setDisconnected(new DisconnectCause(DisconnectCause.REJECTED));
            destroy();
            NexusPushPlugin.emitCallAction(context, "decline", callId);
        }

        @Override
        public void onDisconnect() {
            setDisconnected(new DisconnectCause(DisconnectCause.LOCAL));
            destroy();
            NexusPushPlugin.emitCallAction(context, "end", callId);
        }
    }
}
