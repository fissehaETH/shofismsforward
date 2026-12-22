package com.shoppay.verifier

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Telephony
import androidx.core.content.ContextCompat
import kotlin.math.abs

/**
 * Self-healing SMS inbox scanner that recovers any whitelisted bank payment SMS
 * that may have been missed if an aggressive OEM temporarily throttled the broadcast receiver.
 */
object SmsCatchUpScanner {
    private const val INITIAL_LOOKBACK_MS = 60_000L
    private const val OVERLAP_WINDOW_MS = 30_000L
    private const val DEDUPE_TIME_WINDOW_MS = 60_000L
    private const val MAX_SCAN_ROWS = 40

    fun scanAndQueueMissedSms(context: Context): Int {
        val appContext = context.applicationContext
        if (!BridgeConfig.isForwardingEnabled(appContext)) return 0
        if (!BridgeConfig.isConfigured(appContext)) return 0

        val hasReadSms = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.READ_SMS
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasReadSms) return 0

        val ownerId = BridgeConfig.getUserId(appContext)
            .ifEmpty { BridgeConfig.getUserEmail(appContext) }
        val allowedBanks = LocalDeviceStore.loadSettings(appContext, ownerId)?.bankWhitelist.orEmpty()
        if (allowedBanks.isEmpty()) return 0

        val now = System.currentTimeMillis()
        val lastScan = BridgeConfig.getLastInboxScanAt(appContext)
        if (lastScan <= 0L) {
            // First time running catch-up: start from 1 minute ago so we never flood old history
            BridgeConfig.setLastInboxScanAt(appContext, now - INITIAL_LOOKBACK_MS)
            return 0
        }

        val queryFrom = (lastScan - OVERLAP_WINDOW_MS).coerceAtLeast(now - 24L * 60L * 60L * 1000L)
        val existingRecords = LocalDeviceStore.loadForwardedMessages(appContext, ownerId).toMutableList()
        var maxSeenDate = lastScan
        var recoveredCount = 0

        try {
            val projection = arrayOf(
                Telephony.Sms.Inbox.ADDRESS,
                Telephony.Sms.Inbox.BODY,
                Telephony.Sms.Inbox.DATE
            )
            val selection = "${Telephony.Sms.Inbox.DATE} >= ?"
            val selectionArgs = arrayOf(queryFrom.toString())
            val sortOrder = "${Telephony.Sms.Inbox.DATE} ASC"

            appContext.contentResolver.query(
                Telephony.Sms.Inbox.CONTENT_URI,
                projection,
                selection,
                selectionArgs,
                sortOrder
            )?.use { cursor ->
                val addrIdx = cursor.getColumnIndex(Telephony.Sms.Inbox.ADDRESS)
                val bodyIdx = cursor.getColumnIndex(Telephony.Sms.Inbox.BODY)
                val dateIdx = cursor.getColumnIndex(Telephony.Sms.Inbox.DATE)
                if (addrIdx < 0 || bodyIdx < 0 || dateIdx < 0) return 0

                var scanned = 0
                while (cursor.moveToNext() && scanned < MAX_SCAN_ROWS) {
                    scanned++
                    val sender = cursor.getString(addrIdx)?.trim().orEmpty()
                    val body = cursor.getString(bodyIdx)?.trim().orEmpty()
                    val tsMillis = cursor.getLong(dateIdx)
                    if (tsMillis > maxSeenDate) maxSeenDate = tsMillis
                    if (sender.isEmpty() || body.isEmpty()) continue

                    // Never touch OTP/verification codes or non-whitelisted senders
                    if (SmsReceiver.isOtpOrVerificationMessage(body)) continue
                    if (!SmsReceiver.isSenderWhitelisted(sender, allowedBanks)) continue

                    val alreadySaved = existingRecords.any { rec ->
                        rec.sender.trim().equals(sender, ignoreCase = true) &&
                            rec.message.trim() == body &&
                            abs(rec.timestampMillis - tsMillis) <= DEDUPE_TIME_WINDOW_MS
                    }
                    if (alreadySaved) continue

                    val record = ForwardedSmsRecord(
                        id = LocalDeviceStore.forwardedMessageId(sender, body, tsMillis),
                        sender = sender,
                        message = body,
                        timestampMillis = tsMillis,
                        timestampIso = DeviceTime.formatLocalIso(tsMillis),
                        status = "Pending",
                        statusDetail = appContext.getString(R.string.sms_saved_waiting_detail)
                    )
                    if (LocalDeviceStore.insertForwardedMessageIfAbsent(appContext, ownerId, record)) {
                        existingRecords.add(record)
                        recoveredCount++
                    }
                }
            }

            BridgeConfig.setLastInboxScanAt(appContext, maxSeenDate.coerceAtMost(now))
        } catch (_: Exception) {
            // Never crash background monitoring if OEM blocks inbox query transiently
        }

        if (recoveredCount > 0) {
            SmsForwardWorker.enqueueFlush(appContext)
        }
        return recoveredCount
    }
}
