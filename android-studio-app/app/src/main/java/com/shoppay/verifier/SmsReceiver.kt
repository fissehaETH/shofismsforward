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
        if (!BridgeConfig.isForwardingEnabled(context)) return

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

            if (isOtpOrVerificationMessage(fullBody)) {
                val blockedRecord = ForwardedSmsRecord(
                    id = "blk_${tsMillis}_${UUID.randomUUID().toString().take(8)}",
                    sender = sender,
                    message = "[OTP / Verification code blocked and redacted]",
                    timestampMillis = tsMillis,
                    timestampIso = localIso,
                    status = "Blocked",
                    statusDetail = "OTP / verification-code message blocked locally (never forwarded)"
                )
                LocalDeviceStore.upsertForwardedMessage(context.applicationContext, ownerId, blockedRecord)
                BridgeConfig.recordForwardResult(
                    context.applicationContext,
                    "Blocked OTP / verification code from $sender",
                    localIso
                )
                continue
            }

            val record = ForwardedSmsRecord(
                id = "fwd_${tsMillis}_${UUID.randomUUID().toString().take(8)}",
                sender = sender,
                message = fullBody,
                timestampMillis = tsMillis,
                timestampIso = localIso,
                status = "Pending",
                statusDetail = "Saved encrypted locally — waiting for internet connection"
            )

            // Always persist encrypted locally first so messages are never lost when offline
            LocalDeviceStore.upsertForwardedMessage(context.applicationContext, ownerId, record)
            queuedCount++
        }

        if (queuedCount > 0) {
            SmsForwardWorker.enqueueFlush(context.applicationContext)
        }
    }

    companion object {
        private val OTP_REGEX = Regex(
            """\b(?:otp|one[- ]time\s*(?:password|pin|code|passcode)|verification\s*(?:code|pin|otp|link)|auth(?:entication|ori[sz]ation)?\s*code|security\s*code|login\s*code|sign[- ]?in\s*code|confirmation\s*code|reset\s*code|access\s*code|secret\s*code|2fa\s*code|mfa\s*code|passcode|do\s*not\s*share|never\s*share|is\s+your\s+(?:otp|verification|security|login|auth(?:entication)?|confirmation|access|one[- ]time)?\s*(?:code|pin|password)|(?:otp|verification|security|login|auth(?:entication)?|confirmation|access)\s*(?:code|pin)\s*(?:is|:)\s*[a-z0-9-]{4,10})\b""",
            RegexOption.IGNORE_CASE
        )
        private val USE_CODE_REGEX = Regex(
            """\b(?:use|enter|input)\s+(?:this\s+)?code\s*[:#-]?\s*\d{4,8}\b""",
            RegexOption.IGNORE_CASE
        )
        private val CODE_WITH_EXPIRY_REGEX = Regex(
            """\bcode\s*[:=-]\s*\d{4,8}\b""",
            RegexOption.IGNORE_CASE
        )
        private val EXPIRY_REGEX = Regex(
            """\b(?:valid|expire|min(?:ute)?s?|sec(?:ond)?s?|verify)\b""",
            RegexOption.IGNORE_CASE
        )

        fun isOtpOrVerificationMessage(message: String): Boolean {
            val clean = message.trim()
            if (clean.isEmpty()) return false
            if (OTP_REGEX.containsMatchIn(clean)) return true
            if (USE_CODE_REGEX.containsMatchIn(clean)) return true
            if (CODE_WITH_EXPIRY_REGEX.containsMatchIn(clean) && EXPIRY_REGEX.containsMatchIn(clean)) {
                return true
            }
            return false
        }
    }
}
