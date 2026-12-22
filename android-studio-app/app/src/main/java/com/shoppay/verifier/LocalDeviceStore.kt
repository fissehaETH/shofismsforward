package com.shoppay.verifier

import android.content.Context
import android.content.SharedPreferences
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

data class LocalSyncMeta(
    val pendingSync: Boolean,
    val lastSyncedAt: String,
    val statusMessage: String
)

data class ForwardedSmsRecord(
    val id: String,
    val sender: String,
    val message: String,
    val timestampMillis: Long,
    val timestampIso: String,
    val status: String, // "Pending", "Sent", "Failed", "Blocked"
    val statusDetail: String,
    val attempts: Int = 0,
    val lastAttemptAtIso: String = ""
)

object LocalDeviceStore {

    private const val PREFS_NAME = "shoppay_local_device_db"
    private const val MAX_FORWARDED_HISTORY = 200

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun scopedKey(ownerId: String, suffix: String): String {
        val safeOwner = ownerId.trim().ifEmpty { "default" }
        return "owner_${safeOwner}_$suffix"
    }

    // -------------------------------------------------------------------------
    // Salespeople (Local Storage + Pending Google Sheets Sync)
    // -------------------------------------------------------------------------
    fun hasSavedSalespeople(context: Context, ownerId: String): Boolean =
        prefs(context).contains(scopedKey(ownerId, "salespeople"))

    fun loadSalespeople(context: Context, ownerId: String): List<SalespersonItem> {
        val raw = SecureDeviceStorage.getDecryptedString(
            prefs(context),
            scopedKey(ownerId, "salespeople")
        ) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            val list = ArrayList<SalespersonItem>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                list.add(
                    SalespersonItem(
                        id = o.optString("id"),
                        name = o.optString("name"),
                        phoneNote = o.optString("phoneNote"),
                        telegramChatId = o.optString("telegramChatId"),
                        isOnDuty = o.optBoolean("isOnDuty", false),
                        createdAt = o.optString("createdAt")
                    )
                )
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun saveSalespeople(
        context: Context,
        ownerId: String,
        list: List<SalespersonItem>,
        pendingSync: Boolean,
        statusMessage: String,
        syncedAt: String? = null
    ) {
        val arr = JSONArray()
        for (sp in list) {
            arr.put(
                JSONObject()
                    .put("id", sp.id)
                    .put("name", sp.name)
                    .put("phoneNote", sp.phoneNote)
                    .put("telegramChatId", sp.telegramChatId)
                    .put("isOnDuty", sp.isOnDuty)
                    .put("createdAt", sp.createdAt)
            )
        }
        val editor = prefs(context).edit()
            .putString(scopedKey(ownerId, "salespeople"), SecureDeviceStorage.encrypt(arr.toString()))
            .putBoolean(scopedKey(ownerId, "staff_pending"), pendingSync)
            .putString(scopedKey(ownerId, "staff_status"), statusMessage)
        if (syncedAt != null) {
            editor.putString(scopedKey(ownerId, "staff_synced_at"), syncedAt)
        }
        editor.apply()
    }

    fun getStaffSyncMeta(context: Context, ownerId: String): LocalSyncMeta = LocalSyncMeta(
        pendingSync = prefs(context).getBoolean(scopedKey(ownerId, "staff_pending"), false),
        lastSyncedAt = prefs(context).getString(scopedKey(ownerId, "staff_synced_at"), "") ?: "",
        statusMessage = prefs(context).getString(
            scopedKey(ownerId, "staff_status"),
            "Stored locally on this device"
        ) ?: "Stored locally on this device"
    )

    // -------------------------------------------------------------------------
    // Settings & Bank Whitelist (Local Storage + Pending Google Sheets Sync)
    // -------------------------------------------------------------------------
    fun loadSettings(context: Context, ownerId: String): OwnerSettings? {
        val raw = SecureDeviceStorage.getDecryptedString(
            prefs(context),
            scopedKey(ownerId, "settings")
        ) ?: return null
        return try {
            val s = JSONObject(raw)
            val wlArr = s.optJSONArray("bankWhitelist") ?: JSONArray()
            val wl = ArrayList<String>(wlArr.length())
            for (i in 0 until wlArr.length()) {
                val item = wlArr.optString(i).trim()
                if (item.isNotEmpty()) wl.add(item)
            }
            OwnerSettings(
                bankWhitelist = wl,
                hideAccountBalance = s.optBoolean("hideAccountBalance", true),
                ignoreDebitsAndOtps = s.optBoolean("ignoreDebitsAndOtps", false),
                webhookApiKey = s.optString("webhookApiKey", ""),
                hasBotToken = s.optBoolean("hasBotToken", false),
                botTokenMasked = s.optString("botTokenMasked", ""),
                botUsername = s.optString("botUsername", "").takeIf { it.isNotBlank() },
                botTokenLockedByEnv = s.optBoolean("botTokenLockedByEnv", false)
            )
        } catch (_: Exception) {
            null
        }
    }

    fun saveSettings(
        context: Context,
        ownerId: String,
        settings: OwnerSettings,
        pendingSync: Boolean,
        statusMessage: String,
        syncedAt: String? = null
    ) {
        val wlArr = JSONArray()
        settings.bankWhitelist.forEach { wlArr.put(it) }
        val json = JSONObject()
            .put("bankWhitelist", wlArr)
            .put("hideAccountBalance", settings.hideAccountBalance)
            .put("ignoreDebitsAndOtps", settings.ignoreDebitsAndOtps)
            .put("webhookApiKey", settings.webhookApiKey)
            .put("hasBotToken", settings.hasBotToken)
            .put("botTokenMasked", settings.botTokenMasked)
            .put("botUsername", settings.botUsername ?: "")
            .put("botTokenLockedByEnv", settings.botTokenLockedByEnv)

        val editor = prefs(context).edit()
            .putString(scopedKey(ownerId, "settings"), SecureDeviceStorage.encrypt(json.toString()))
            .putBoolean(scopedKey(ownerId, "rules_pending"), pendingSync)
            .putString(scopedKey(ownerId, "rules_status"), statusMessage)
        if (syncedAt != null) {
            editor.putString(scopedKey(ownerId, "rules_synced_at"), syncedAt)
        }
        editor.apply()
    }

    fun getRulesSyncMeta(context: Context, ownerId: String): LocalSyncMeta = LocalSyncMeta(
        pendingSync = prefs(context).getBoolean(scopedKey(ownerId, "rules_pending"), false),
        lastSyncedAt = prefs(context).getString(scopedKey(ownerId, "rules_synced_at"), "") ?: "",
        statusMessage = prefs(context).getString(
            scopedKey(ownerId, "rules_status"),
            "Stored locally on this device"
        ) ?: "Stored locally on this device"
    )

    // -------------------------------------------------------------------------
    // Transactions Cache (Local Offline Viewing)
    // -------------------------------------------------------------------------
    fun loadTransactions(context: Context, ownerId: String): TransactionsPayload? {
        val raw = SecureDeviceStorage.getDecryptedString(
            prefs(context),
            scopedKey(ownerId, "transactions")
        ) ?: return null
        return try {
            val root = JSONObject(raw)
            val txArr = root.optJSONArray("transactions") ?: JSONArray()
            val list = ArrayList<TransactionItem>(txArr.length())
            for (i in 0 until txArr.length()) {
                val t = txArr.getJSONObject(i)
                list.add(
                    TransactionItem(
                        id = t.getString("id"),
                        bankSenderId = t.optString("bankSenderId", ""),
                        bankName = t.optString("bankName", ""),
                        amountFormatted = t.optString("amountFormatted", "—"),
                        customerSender = t.optString("customerSender", "—"),
                        referenceId = t.optString("referenceId", "—"),
                        status = t.optString("status", ""),
                        statusReason = t.optString("statusReason", ""),
                        assignedSalespersonName = t.optString("assignedSalespersonName", "Unassigned"),
                        source = t.optString("source", ""),
                        timestamp = t.optString("timestamp", "")
                    )
                )
            }
            val s = root.getJSONObject("stats")
            val staffArr = s.optJSONArray("activeStaffNames") ?: JSONArray()
            val names = ArrayList<String>(staffArr.length())
            for (i in 0 until staffArr.length()) {
                names.add(staffArr.getString(i))
            }
            TransactionsPayload(
                transactions = list,
                stats = DashboardStats(
                    totalVerifiedToday = s.optDouble("totalVerifiedToday", 0.0),
                    verifiedCountToday = s.optInt("verifiedCountToday", 0),
                    sentCount = s.optInt("sentCount", 0),
                    ignoredCount = s.optInt("ignoredCount", 0),
                    failedCount = s.optInt("failedCount", 0),
                    todaySentCount = s.optInt("todaySentCount", 0),
                    todayFailedCount = s.optInt("todayFailedCount", 0),
                    deliverySuccessRate = if (s.has("deliverySuccessRate") && !s.isNull("deliverySuccessRate")) {
                        s.optDouble("deliverySuccessRate")
                    } else {
                        null
                    },
                    lastDeliveryAt = s.optString("lastDeliveryAt", "").takeIf { it.isNotBlank() },
                    lastFailureAt = s.optString("lastFailureAt", "").takeIf { it.isNotBlank() },
                    lastFailureReason = s.optString("lastFailureReason", "").takeIf { it.isNotBlank() },
                    activeStaffNames = names
                )
            )
        } catch (_: Exception) {
            null
        }
    }

    fun saveTransactions(context: Context, ownerId: String, payload: TransactionsPayload) {
        val txArr = JSONArray()
        for (tx in payload.transactions.take(60)) {
            txArr.put(
                JSONObject()
                    .put("id", tx.id)
                    .put("bankSenderId", tx.bankSenderId)
                    .put("bankName", tx.bankName)
                    .put("amountFormatted", tx.amountFormatted)
                    .put("customerSender", tx.customerSender)
                    .put("referenceId", tx.referenceId)
                    .put("status", tx.status)
                    .put("statusReason", tx.statusReason)
                    .put("assignedSalespersonName", tx.assignedSalespersonName)
                    .put("source", tx.source)
                    .put("timestamp", tx.timestamp)
            )
        }
        val namesArr = JSONArray()
        payload.stats.activeStaffNames.forEach { namesArr.put(it) }
        val statsObj = JSONObject()
            .put("totalVerifiedToday", payload.stats.totalVerifiedToday)
            .put("verifiedCountToday", payload.stats.verifiedCountToday)
            .put("sentCount", payload.stats.sentCount)
            .put("ignoredCount", payload.stats.ignoredCount)
            .put("failedCount", payload.stats.failedCount)
            .put("todaySentCount", payload.stats.todaySentCount)
            .put("todayFailedCount", payload.stats.todayFailedCount)
            .put("deliverySuccessRate", payload.stats.deliverySuccessRate ?: JSONObject.NULL)
            .put("lastDeliveryAt", payload.stats.lastDeliveryAt ?: "")
            .put("lastFailureAt", payload.stats.lastFailureAt ?: "")
            .put("lastFailureReason", payload.stats.lastFailureReason ?: "")
            .put("activeStaffNames", namesArr)

        val root = JSONObject()
            .put("transactions", txArr)
            .put("stats", statsObj)

        SecureDeviceStorage.putEncryptedString(
            prefs(context),
            scopedKey(ownerId, "transactions"),
            root.toString()
        )
    }

    // -------------------------------------------------------------------------
    // Forwarded SMS Messages (Local Persistent History + Offline Pending Queue)
    // -------------------------------------------------------------------------
    private const val KEY_FORWARDED_MESSAGES = "forwarded_sms_queue_v1"

    fun loadForwardedMessages(context: Context, ownerId: String = ""): List<ForwardedSmsRecord> {
        val key = if (ownerId.isNotBlank()) scopedKey(ownerId, "forwarded_sms") else KEY_FORWARDED_MESSAGES
        val raw = SecureDeviceStorage.getDecryptedString(prefs(context), key)
            ?: if (ownerId.isNotBlank()) {
                SecureDeviceStorage.getDecryptedString(prefs(context), KEY_FORWARDED_MESSAGES)
            } else {
                null
            }
            ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            val list = ArrayList<ForwardedSmsRecord>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val tsMillis = o.optLong("timestampMillis", 0L).let {
                    if (it > 0L) it else DeviceTime.parseToMillis(o.optString("timestampIso", "")) ?: 0L
                }
                list.add(
                    ForwardedSmsRecord(
                        id = o.optString("id"),
                        sender = o.optString("sender"),
                        message = o.optString("message"),
                        timestampMillis = tsMillis,
                        timestampIso = o.optString("timestampIso"),
                        status = o.optString("status", "Pending"),
                        statusDetail = o.optString("statusDetail", ""),
                        attempts = o.optInt("attempts", 0),
                        lastAttemptAtIso = o.optString("lastAttemptAtIso", "")
                    )
                )
            }
            list.sortedByDescending { it.timestampMillis }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun loadPendingForwardedMessages(context: Context, ownerId: String = ""): List<ForwardedSmsRecord> {
        val primary = loadForwardedMessages(context, ownerId)
        val merged = LinkedHashMap<String, ForwardedSmsRecord>()
        for (rec in primary) {
            if (rec.status.equals("Pending", ignoreCase = true)) {
                merged[rec.id] = rec
            }
        }
        // Also pick up any messages captured while ownerId was blank/default
        if (ownerId.isNotBlank()) {
            for (rec in loadForwardedMessages(context, "")) {
                if (rec.status.equals("Pending", ignoreCase = true) && !merged.containsKey(rec.id)) {
                    merged[rec.id] = rec
                }
            }
        }
        return merged.values.sortedBy { it.timestampMillis }
    }

    @Synchronized
    fun upsertForwardedMessage(
        context: Context,
        ownerId: String,
        record: ForwardedSmsRecord
    ) {
        val existing = loadForwardedMessages(context, ownerId).toMutableList()
        val idx = existing.indexOfFirst { it.id == record.id }
        if (idx >= 0) {
            existing[idx] = record
        } else {
            existing.add(0, record)
        }
        saveForwardedList(context, ownerId, existing)
    }

    /**
     * Stable ID shared by the live SMS receiver and inbox catch-up scanner.
     * This prevents the same SMS being queued twice by overlapping recovery paths.
     */
    fun forwardedMessageId(sender: String, message: String, timestampMillis: Long): String {
        val input = "$sender\u0000$timestampMillis\u0000$message"
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(input.toByteArray(Charsets.UTF_8))
        val suffix = digest.copyOfRange(0, 8).joinToString("") { "%02x".format(it) }
        return "fwd_${timestampMillis}_${suffix}"
    }

    @Synchronized
    fun insertForwardedMessageIfAbsent(
        context: Context,
        ownerId: String,
        record: ForwardedSmsRecord
    ): Boolean {
        val ownerRecords = loadForwardedMessages(context, ownerId)
        val defaultRecords = if (ownerId.isNotBlank()) {
            loadForwardedMessages(context, "")
        } else {
            emptyList()
        }
        if (ownerRecords.any { it.id == record.id } || defaultRecords.any { it.id == record.id }) {
            return false
        }

        saveForwardedList(context, ownerId, ownerRecords.toMutableList().apply { add(0, record) })
        return true
    }

    @Synchronized
    fun updateForwardedMessageStatus(
        context: Context,
        ownerId: String,
        id: String,
        status: String,
        statusDetail: String,
        lastAttemptAtIso: String,
        incrementAttempts: Boolean = true
    ): ForwardedSmsRecord? {
        val targetOwner = if (ownerId.isNotBlank() && loadForwardedMessages(context, ownerId).any { it.id == id }) {
            ownerId
        } else {
            ""
        }
        val existing = loadForwardedMessages(context, targetOwner).toMutableList()
        val idx = existing.indexOfFirst { it.id == id }
        if (idx < 0) return null
        val prev = existing[idx]
        val updated = prev.copy(
            status = status,
            statusDetail = statusDetail,
            attempts = if (incrementAttempts) prev.attempts + 1 else prev.attempts,
            lastAttemptAtIso = lastAttemptAtIso
        )
        existing[idx] = updated
        saveForwardedList(context, targetOwner, existing)
        return updated
    }

    private fun saveForwardedList(
        context: Context,
        ownerId: String,
        list: List<ForwardedSmsRecord>
    ) {
        // Never evict Pending messages — keep ALL pending messages until delivered!
        // Only trim completed (Sent/Failed) history to MAX_FORWARDED_HISTORY.
        val pending = list.filter { it.status.equals("Pending", ignoreCase = true) }
            .sortedByDescending { it.timestampMillis }
        val nonPending = list.filterNot { it.status.equals("Pending", ignoreCase = true) }
            .sortedByDescending { it.timestampMillis }
            .take(MAX_FORWARDED_HISTORY)
        val combined = (pending + nonPending)
            .sortedByDescending { it.timestampMillis }

        val arr = JSONArray()
        for (rec in combined) {
            arr.put(
                JSONObject()
                    .put("id", rec.id)
                    .put("sender", rec.sender)
                    .put("message", rec.message)
                    .put("timestampMillis", rec.timestampMillis)
                    .put("timestampIso", rec.timestampIso)
                    .put("status", rec.status)
                    .put("statusDetail", rec.statusDetail)
                    .put("attempts", rec.attempts)
                    .put("lastAttemptAtIso", rec.lastAttemptAtIso)
            )
        }
        val key = if (ownerId.isNotBlank()) scopedKey(ownerId, "forwarded_sms") else KEY_FORWARDED_MESSAGES
        SecureDeviceStorage.putEncryptedString(
            prefs(context),
            key,
            arr.toString(),
            synchronous = true
        )
    }

    fun clearOwnerCache(context: Context, ownerId: String) {
        if (ownerId.isBlank()) return
        prefs(context).edit()
            .remove(scopedKey(ownerId, "salespeople"))
            .remove(scopedKey(ownerId, "staff_pending"))
            .remove(scopedKey(ownerId, "staff_status"))
            .remove(scopedKey(ownerId, "staff_synced_at"))
            .remove(scopedKey(ownerId, "settings"))
            .remove(scopedKey(ownerId, "rules_pending"))
            .remove(scopedKey(ownerId, "rules_status"))
            .remove(scopedKey(ownerId, "rules_synced_at"))
            .remove(scopedKey(ownerId, "transactions"))
            .apply()
    }
}
