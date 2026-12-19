package com.shoppay.verifier

import android.content.Context
import android.content.SharedPreferences

object BridgeConfig {
    const val DEFAULT_APP_URL = "https://shoppayverifier.ai.studio"
    const val CLIENT_HEADER_NAME = "X-ShopPay-Client"
    const val CLIENT_HEADER_VALUE = "android"
    const val TIMEZONE_HEADER_NAME = "X-Device-Timezone"

    private const val PREFS_NAME = "shoppay_sms_bridge"
    private const val KEY_AUTH_TOKEN = "auth_token"
    private const val KEY_USER_ID = "user_id"
    private const val KEY_USER_EMAIL = "user_email"
    private const val KEY_SHOP_NAME = "shop_name"
    private const val KEY_WEBHOOK_URL = "webhook_url"
    private const val KEY_API_KEY = "api_key"
    private const val KEY_ENABLED = "forwarding_enabled"
    private const val KEY_LAST_STATUS = "last_status"
    private const val KEY_LAST_AT = "last_at"

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getAppUrl(@Suppress("UNUSED_PARAMETER") context: Context): String = DEFAULT_APP_URL

    fun getAuthToken(context: Context): String =
        prefs(context).getString(KEY_AUTH_TOKEN, "")?.trim().orEmpty()

    fun getUserId(context: Context): String =
        prefs(context).getString(KEY_USER_ID, "")?.trim().orEmpty()

    fun getUserEmail(context: Context): String =
        prefs(context).getString(KEY_USER_EMAIL, "")?.trim().orEmpty()

    fun getShopName(context: Context): String =
        prefs(context).getString(KEY_SHOP_NAME, "")?.trim().orEmpty()

    fun saveSession(context: Context, token: String, userId: String, email: String, shopName: String) {
        prefs(context).edit()
            .putString(KEY_AUTH_TOKEN, token)
            .putString(KEY_USER_ID, userId)
            .putString(KEY_USER_EMAIL, email)
            .putString(KEY_SHOP_NAME, shopName)
            .apply()
    }

    fun clearSession(context: Context) {
        prefs(context).edit()
            .remove(KEY_AUTH_TOKEN)
            .remove(KEY_USER_ID)
            .remove(KEY_USER_EMAIL)
            .remove(KEY_SHOP_NAME)
            .remove(KEY_WEBHOOK_URL)
            .remove(KEY_API_KEY)
            .apply()
    }

    fun getWebhookUrl(context: Context): String {
        val saved = prefs(context).getString(KEY_WEBHOOK_URL, "")?.trim().orEmpty()
        return if (saved.startsWith("https://")) saved else "$DEFAULT_APP_URL/api/webhook/sms"
    }

    fun getApiKey(context: Context): String =
        prefs(context).getString(KEY_API_KEY, "")?.trim().orEmpty()

    fun isForwardingEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_ENABLED, true)

    fun setForwardingEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_ENABLED, enabled).apply()
    }

    fun saveWebhookConfig(context: Context, webhookUrl: String, apiKey: String) {
        val cleanUrl = webhookUrl.trim()
        val cleanKey = apiKey.trim()
        prefs(context).edit()
            .putString(KEY_WEBHOOK_URL, cleanUrl)
            .putString(KEY_API_KEY, cleanKey)
            .apply()
    }

    fun isConfigured(context: Context): Boolean =
        getWebhookUrl(context).startsWith("https://") && getApiKey(context).isNotEmpty()

    fun recordForwardResult(context: Context, summary: String, timestamp: String) {
        prefs(context).edit()
            .putString(KEY_LAST_STATUS, summary)
            .putString(KEY_LAST_AT, timestamp)
            .apply()
    }

    fun getLastStatus(context: Context): String =
        prefs(context).getString(KEY_LAST_STATUS, "No SMS forwarded yet.") ?: "No SMS forwarded yet."

    fun getLastAt(context: Context): String =
        prefs(context).getString(KEY_LAST_AT, "") ?: ""
}
