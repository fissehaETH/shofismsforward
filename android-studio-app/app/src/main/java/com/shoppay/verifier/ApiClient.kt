package com.shoppay.verifier

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

data class OwnerProfile(
    val id: String,
    val email: String,
    val phoneNumber: String,
    val shopName: String
)

data class AuthResult(
    val token: String,
    val user: OwnerProfile,
    val sheetSyncMessage: String?
)

data class SalespersonItem(
    val id: String,
    val name: String,
    val phoneNote: String,
    val telegramChatId: String,
    val isOnDuty: Boolean,
    val createdAt: String
)

data class TransactionItem(
    val id: String,
    val bankSenderId: String,
    val bankName: String,
    val amountFormatted: String,
    val customerSender: String,
    val referenceId: String,
    val status: String,
    val statusReason: String,
    val assignedSalespersonName: String,
    val source: String,
    val timestamp: String
)

data class DashboardStats(
    val totalVerifiedToday: Double,
    val verifiedCountToday: Int,
    val sentCount: Int,
    val ignoredCount: Int,
    val failedCount: Int,
    val todaySentCount: Int = 0,
    val todayFailedCount: Int = 0,
    val deliverySuccessRate: Double? = null,
    val lastDeliveryAt: String? = null,
    val lastFailureAt: String? = null,
    val lastFailureReason: String? = null,
    val activeStaffNames: List<String>
)

data class TransactionsPayload(
    val transactions: List<TransactionItem>,
    val stats: DashboardStats
)

data class OwnerSettings(
    val bankWhitelist: List<String>,
    val hideAccountBalance: Boolean,
    val ignoreDebitsAndOtps: Boolean,
    val webhookApiKey: String,
    val hasBotToken: Boolean,
    val botTokenMasked: String,
    val botUsername: String?,
    val botTokenLockedByEnv: Boolean
)

class ApiException(val statusCode: Int, message: String) : Exception(message)

object ApiClient {

    private suspend fun requestJson(
        baseUrl: String,
        path: String,
        method: String,
        token: String? = null,
        body: JSONObject? = null
    ): JSONObject = withContext(Dispatchers.IO) {
        val cleanBase = baseUrl.trim().trimEnd('/')
        if (!cleanBase.startsWith("https://")) {
            throw ApiException(0, "Server URL must start with https://")
        }

        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$cleanBase$path").openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 15_000
                readTimeout = 25_000
                setRequestProperty("Accept", "application/json")
                setRequestProperty(BridgeConfig.CLIENT_HEADER_NAME, BridgeConfig.CLIENT_HEADER_VALUE)
                setRequestProperty(BridgeConfig.TIMEZONE_HEADER_NAME, DeviceTime.deviceTimeZoneId())
                if (!token.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $token")
                }
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                }
            }

            if (body != null) {
                OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use { writer ->
                    writer.write(body.toString())
                    writer.flush()
                }
            }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val raw = stream?.let {
                BufferedReader(InputStreamReader(it, StandardCharsets.UTF_8)).use { reader ->
                    reader.readText()
                }
            }.orEmpty()

            val parsed = try {
                if (raw.isNotBlank()) JSONObject(raw) else JSONObject()
            } catch (_: Exception) {
                JSONObject()
            }

            if (code !in 200..299) {
                val msg = parsed.optString("error").ifBlank {
                    "Request failed (HTTP $code)"
                }
                throw ApiException(code, msg)
            }

            parsed
        } finally {
            conn?.disconnect()
        }
    }

    suspend fun login(baseUrl: String, email: String, password: String): AuthResult {
        val res = requestJson(
            baseUrl = baseUrl,
            path = "/api/auth/login",
            method = "POST",
            body = JSONObject()
                .put("email", email.trim())
                .put("password", password)
        )
        return parseAuthResult(res)
    }

    suspend fun register(
        baseUrl: String,
        email: String,
        phoneNumber: String,
        shopName: String,
        password: String
    ): AuthResult {
        val res = requestJson(
            baseUrl = baseUrl,
            path = "/api/auth/register",
            method = "POST",
            body = JSONObject()
                .put("email", email.trim())
                .put("phoneNumber", phoneNumber.trim())
                .put("shopName", shopName.trim())
                .put("password", password)
        )
        return parseAuthResult(res)
    }

    private fun parseAuthResult(res: JSONObject): AuthResult {
        val u = res.getJSONObject("user")
        val sheetSync = res.optJSONObject("sheetSync")
        return AuthResult(
            token = res.getString("token"),
            user = OwnerProfile(
                id = u.getString("id"),
                email = u.getString("email"),
                phoneNumber = u.optString("phoneNumber", ""),
                shopName = u.optString("shopName", "")
            ),
            sheetSyncMessage = sheetSync?.optString("message")?.takeIf { it.isNotBlank() }
        )
    }

    suspend fun fetchSettings(baseUrl: String, token: String): OwnerSettings {
        val res = requestJson(baseUrl, "/api/settings", "GET", token)
        return parseSettings(res.getJSONObject("settings"))
    }

    suspend fun updateSettings(
        baseUrl: String,
        token: String,
        patch: JSONObject
    ): Triple<OwnerSettings, Boolean, String?> {
        val res = requestJson(baseUrl, "/api/settings", "PUT", token, patch)
        val syncObj = res.optJSONObject("sheetSync")
        val synced = syncObj?.optBoolean("synced", true) ?: true
        val syncMsg = syncObj?.optString("message")?.takeIf { it.isNotBlank() }
        return Triple(parseSettings(res.getJSONObject("settings")), synced, syncMsg)
    }

    suspend fun regenerateWebhookKey(baseUrl: String, token: String): OwnerSettings {
        val res = requestJson(baseUrl, "/api/settings/regenerate-key", "POST", token, JSONObject())
        return parseSettings(res.getJSONObject("settings"))
    }

    suspend fun testTelegram(
        baseUrl: String,
        token: String,
        sendTestPing: Boolean
    ): String {
        val res = requestJson(
            baseUrl,
            "/api/settings/test-telegram",
            "POST",
            token,
            JSONObject().put("sendTestPing", sendTestPing)
        )
        val username = res.optString("username", "").takeIf { it.isNotBlank() }
        val pingSent = res.optBoolean("pingSent", false)
        val pingError = res.optString("pingError", "")
        return when {
            sendTestPing && pingSent -> "Connected @${username ?: "bot"} and sent test ping."
            sendTestPing && pingError.isNotBlank() -> "Bot verified, ping failed: $pingError"
            username != null -> "Telegram bot @$username verified."
            else -> "Telegram bot verified."
        }
    }

    private fun parseSettings(s: JSONObject): OwnerSettings {
        val wlArr = s.optJSONArray("bankWhitelist") ?: JSONArray()
        val whitelist = ArrayList<String>(wlArr.length())
        for (i in 0 until wlArr.length()) {
            val item = wlArr.optString(i).trim()
            if (item.isNotEmpty()) whitelist.add(item)
        }
        return OwnerSettings(
            bankWhitelist = whitelist,
            hideAccountBalance = s.optBoolean("hideAccountBalance", true),
            ignoreDebitsAndOtps = s.optBoolean("ignoreDebitsAndOtps", false),
            webhookApiKey = s.optString("webhookApiKey", ""),
            hasBotToken = s.optBoolean("hasBotToken", false),
            botTokenMasked = s.optString("botTokenMasked", ""),
            botUsername = s.optString("botUsername", "").takeIf { it.isNotBlank() },
            botTokenLockedByEnv = s.optBoolean("botTokenLockedByEnv", false)
        )
    }

    suspend fun fetchTransactions(baseUrl: String, token: String): TransactionsPayload {
        val res = requestJson(baseUrl, "/api/transactions", "GET", token)
        val txArr = res.optJSONArray("transactions") ?: JSONArray()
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

        val sum = res.getJSONObject("summary")
        val activeArr = sum.optJSONArray("activeSalespeople") ?: JSONArray()
        val activeNames = ArrayList<String>(activeArr.length())
        for (i in 0 until activeArr.length()) {
            val n = activeArr.getJSONObject(i).optString("name").trim()
            if (n.isNotEmpty()) activeNames.add(n)
        }

        return TransactionsPayload(
            transactions = list,
            stats = DashboardStats(
                totalVerifiedToday = sum.optDouble("totalVerifiedToday", 0.0),
                verifiedCountToday = sum.optInt("verifiedCountToday", 0),
                sentCount = sum.optInt("sentCount", 0),
                ignoredCount = sum.optInt("ignoredCount", 0),
                failedCount = sum.optInt("failedCount", 0),
                todaySentCount = sum.optInt("todaySentCount", 0),
                todayFailedCount = sum.optInt("todayFailedCount", 0),
                deliverySuccessRate = if (sum.has("deliverySuccessRate") && !sum.isNull("deliverySuccessRate")) {
                    sum.optDouble("deliverySuccessRate")
                } else {
                    null
                },
                lastDeliveryAt = sum.optString("lastDeliveryAt", "").takeIf { it.isNotBlank() },
                lastFailureAt = sum.optString("lastFailureAt", "").takeIf { it.isNotBlank() },
                lastFailureReason = sum.optString("lastFailureReason", "").takeIf { it.isNotBlank() },
                activeStaffNames = activeNames
            )
        )
    }

    suspend fun resendTransaction(baseUrl: String, token: String, txId: String) {
        val encoded = URLEncoder.encode(txId, "UTF-8")
        requestJson(baseUrl, "/api/transactions/$encoded/resend", "POST", token, JSONObject())
    }

    suspend fun fetchSalespeople(baseUrl: String, token: String): List<SalespersonItem> {
        val res = requestJson(baseUrl, "/api/salespeople", "GET", token)
        return parseSalespeopleArray(res.optJSONArray("salespeople") ?: JSONArray())
    }

    suspend fun syncSalespeople(
        baseUrl: String,
        token: String,
        list: List<SalespersonItem>
    ): Triple<List<SalespersonItem>, Boolean, String?> {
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
        val res = requestJson(
            baseUrl,
            "/api/salespeople/sync",
            "PUT",
            token,
            JSONObject().put("salespeople", arr)
        )
        val syncObj = res.optJSONObject("sheetSync")
        val synced = syncObj?.optBoolean("synced", false) ?: true
        val message = syncObj?.optString("message")?.takeIf { it.isNotBlank() }
        return Triple(parseSalespeopleArray(res.optJSONArray("salespeople") ?: JSONArray()), synced, message)
    }

    suspend fun createSalesperson(
        baseUrl: String,
        token: String,
        name: String,
        phoneNote: String,
        telegramChatId: String,
        isOnDuty: Boolean
    ): Triple<SalespersonItem, Boolean, String?> {
        val res = requestJson(
            baseUrl,
            "/api/salespeople",
            "POST",
            token,
            JSONObject()
                .put("name", name)
                .put("phoneNote", phoneNote)
                .put("telegramChatId", telegramChatId)
                .put("isOnDuty", isOnDuty)
        )
        val s = res.getJSONObject("salesperson")
        val item = SalespersonItem(
            id = s.getString("id"),
            name = s.optString("name", ""),
            phoneNote = s.optString("phoneNote", ""),
            telegramChatId = s.optString("telegramChatId", ""),
            isOnDuty = s.optBoolean("isOnDuty", false),
            createdAt = s.optString("createdAt", "")
        )
        val syncObj = res.optJSONObject("sheetSync")
        val synced = syncObj?.optBoolean("synced", false) ?: true
        val message = syncObj?.optString("message")?.takeIf { it.isNotBlank() }
        return Triple(item, synced, message)
    }

    suspend fun updateSalespersonDuty(
        baseUrl: String,
        token: String,
        id: String,
        isOnDuty: Boolean
    ): Pair<Boolean, String?> {
        val encoded = URLEncoder.encode(id, "UTF-8")
        val res = requestJson(
            baseUrl,
            "/api/salespeople/$encoded",
            "PUT",
            token,
            JSONObject().put("isOnDuty", isOnDuty)
        )
        val syncObj = res.optJSONObject("sheetSync")
        val synced = syncObj?.optBoolean("synced", false) ?: true
        val message = syncObj?.optString("message")?.takeIf { it.isNotBlank() }
        return Pair(synced, message)
    }

    suspend fun deleteSalesperson(
        baseUrl: String,
        token: String,
        id: String
    ): Pair<Boolean, String?> {
        val encoded = URLEncoder.encode(id, "UTF-8")
        val res = requestJson(
            baseUrl,
            "/api/salespeople/$encoded",
            "DELETE",
            token
        )
        val syncObj = res.optJSONObject("sheetSync")
        val synced = syncObj?.optBoolean("synced", false) ?: true
        val message = syncObj?.optString("message")?.takeIf { it.isNotBlank() }
        return Pair(synced, message)
    }

    private fun parseSalespeopleArray(arr: JSONArray): List<SalespersonItem> {
        val list = ArrayList<SalespersonItem>(arr.length())
        for (i in 0 until arr.length()) {
            val s = arr.getJSONObject(i)
            list.add(
                SalespersonItem(
                    id = s.getString("id"),
                    name = s.optString("name", ""),
                    phoneNote = s.optString("phoneNote", ""),
                    telegramChatId = s.optString("telegramChatId", ""),
                    isOnDuty = s.optBoolean("isOnDuty", false),
                    createdAt = s.optString("createdAt", "")
                )
            )
        }
        return list
    }

    suspend fun simulateSms(
        baseUrl: String,
        token: String,
        sender: String,
        message: String,
        timestamp: String
    ): String {
        val res = requestJson(
            baseUrl,
            "/api/test-sms",
            "POST",
            token,
            JSONObject()
                .put("sender", sender.trim())
                .put("message", message.trim())
                .put("timestamp", timestamp)
        )
        val tx = res.getJSONObject("transaction")
        return "${tx.optString("status")}: ${tx.optString("statusReason")}"
    }
}
