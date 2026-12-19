package com.shoppay.verifier

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import java.util.UUID

class SmsReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context?, intent: Intent?) {
        if (context == null || intent == null) return
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        if (!BridgeConfig.isForwardingEnabled(context) || !BridgeConfig.isConfigured(context)) return

        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (messages.isNullOrEmpty()) return

        // Reassemble multi-part SMS segments per sender
        val groupedBodies = LinkedHashMap<String, StringBuilder>()
        val groupedTimestamps = HashMap<String, Long>()

        for (sms in messages) {
            val sender = sms.displayOriginatingAddress?.trim().orEmpty().ifEmpty { "Unknown" }
            val bodyPart = sms.displayMessageBody.orEmpty()
            groupedBodies.getOrPut(sender) { StringBuilder() }.append(bodyPart)
            if (!groupedTimestamps.containsKey(sender)) {
                groupedTimestamps[sender] = sms.timestampMillis
            }
        }

        val ownerId = BridgeConfig.getUserId(context).ifEmpty { BridgeConfig.getUserEmail(context) }
        var queuedCount = 0

        for ((sender, bodyBuilder) in groupedBodies) {
            val fullBody = bodyBuilder.toString().trim()
            if (fullBody.isEmpty()) continue

            val tsMillis = groupedTimestamps[sender] ?: System.currentTimeMillis()
            val localIso = DeviceTime.formatLocalIso(tsMillis)
            val record = ForwardedSmsRecord(
                id = "fwd_${tsMillis}_${UUID.randomUUID().toString().take(8)}",
                sender = sender,
                message = fullBody,
                timestampMillis = tsMillis,
                timestampIso = localIso,
                status = "Pending",
                statusDetail = "Saved locally — waiting for internet connection"
            )

            // Always persist locally first so messages are never lost when offline
            LocalDeviceStore.upsertForwardedMessage(context.applicationContext, ownerId, record)
            queuedCount++
        }

        if (queuedCount > 0) {
            SmsForwardWorker.enqueueFlush(context.applicationContext)
        }
    }
}
