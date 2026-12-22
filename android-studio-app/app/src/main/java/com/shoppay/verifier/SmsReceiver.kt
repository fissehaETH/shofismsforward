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

        val appContext = context.applicationContext
        val ownerId = BridgeConfig.getUserId(appContext).ifEmpty { BridgeConfig.getUserEmail(appContext) }
        val allowedBanks = LocalDeviceStore.loadSettings(appContext, ownerId)?.bankWhitelist.orEmpty()
        var queuedCount = 0

        for ((sender, bodyBuilder) in groupedBodies) {
            val fullBody = bodyBuilder.toString().trim()
            if (fullBody.isEmpty()) continue

            val tsMillis = groupedTimestamps[sender] ?: System.currentTimeMillis()
            val localIso = DeviceTime.formatLocalIso(tsMillis)

            // 1. Always block OTP and verification-code messages on the phone (never stored raw, never sent)
            if (isOtpOrVerificationMessage(fullBody)) {
                val blockedRecord = ForwardedSmsRecord(
                    id = "blk_${tsMillis}_${UUID.randomUUID().toString().take(8)}",
                    sender = sender,
                    message = appContext.getString(R.string.sms_blocked_redacted),
                    timestampMillis = tsMillis,
                    timestampIso = localIso,
                    status = "Blocked",
                    statusDetail = appContext.getString(R.string.sms_blocked_detail)
                )
                LocalDeviceStore.upsertForwardedMessage(appContext, ownerId, blockedRecord)
                BridgeConfig.recordForwardResult(
                    appContext,
                    appContext.getString(R.string.sms_blocked_log, sender),
                    localIso
                )
                continue
            }

            // 2. Enforce the Allowed Banks list ON THE PHONE so personal/unapproved SMS never leave the device
            if (!isSenderWhitelisted(sender, allowedBanks)) {
                BridgeConfig.recordForwardResult(
                    appContext,
                    appContext.getString(R.string.sms_skipped_sender_log, sender),
                    localIso
                )
                continue
            }

            val record = ForwardedSmsRecord(
                id = LocalDeviceStore.forwardedMessageId(sender, fullBody, tsMillis),
                sender = sender,
                message = fullBody,
                timestampMillis = tsMillis,
                timestampIso = localIso,
                status = "Pending",
                statusDetail = appContext.getString(R.string.sms_saved_waiting_detail)
            )

            // Always persist encrypted locally first so messages are never lost when offline
            if (LocalDeviceStore.insertForwardedMessageIfAbsent(appContext, ownerId, record)) {
                queuedCount++
            }
        }

        if (queuedCount > 0) {
            SmsForwardWorker.enqueueFlush(appContext)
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

        fun isSenderWhitelisted(sender: String, whitelist: List<String>): Boolean {
            val normalized = sender.trim().lowercase()
            if (normalized.isEmpty()) return false
            return whitelist.any { it.trim().lowercase() == normalized }
        }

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
