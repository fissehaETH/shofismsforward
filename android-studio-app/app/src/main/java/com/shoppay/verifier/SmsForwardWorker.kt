package com.shoppay.verifier

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit

class SmsForwardWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val webhookUrl = BridgeConfig.getWebhookUrl(applicationContext)
        val apiKey = BridgeConfig.getApiKey(applicationContext)
        val ownerId = BridgeConfig.getUserId(applicationContext)
            .ifEmpty { BridgeConfig.getUserEmail(applicationContext) }

        if (!webhookUrl.startsWith("https://") || apiKey.isEmpty()) {
            BridgeConfig.recordForwardResult(
                applicationContext,
                "Waiting for sign-in / webhook key to forward queued SMS.",
                DeviceTime.nowLocalIso()
            )
            return@withContext Result.success()
        }

        val pendingList = LocalDeviceStore.loadPendingForwardedMessages(applicationContext, ownerId)
        if (pendingList.isEmpty()) {
            return@withContext Result.success()
        }

        var shouldRetry = false

        for (record in pendingList) {
            val attemptIso = DeviceTime.nowLocalIso()
            var conn: HttpURLConnection? = null
            try {
                val payload = JSONObject()
                    .put("sender", record.sender)
                    .put("message", record.message)
                    .put("timestamp", record.timestampIso)
                    .put("deviceTimezone", DeviceTime.deviceTimeZoneId())
                    .toString()

                conn = (URL(webhookUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 15_000
                    readTimeout = 20_000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    setRequestProperty("x-api-key", apiKey)
                    setRequestProperty(BridgeConfig.CLIENT_HEADER_NAME, BridgeConfig.CLIENT_HEADER_VALUE)
                    setRequestProperty(BridgeConfig.TIMEZONE_HEADER_NAME, DeviceTime.deviceTimeZoneId())
                }

                OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use { writer ->
                    writer.write(payload)
                    writer.flush()
                }

                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val bodyText = stream?.let {
                    BufferedReader(InputStreamReader(it, StandardCharsets.UTF_8)).use { reader ->
                        reader.readText()
                    }
                }.orEmpty()

                if (code in 200..299) {
                    val detail = "Forwarded to ShopPay (HTTP $code)"
                    LocalDeviceStore.updateForwardedMessageStatus(
                        context = applicationContext,
                        ownerId = ownerId,
                        id = record.id,
                        status = "Sent",
                        statusDetail = detail,
                        lastAttemptAtIso = attemptIso
                    )
                    BridgeConfig.recordForwardResult(
                        applicationContext,
                        "Forwarded SMS from ${record.sender}",
                        attemptIso
                    )
                    postStatusNotification(record.sender, "SMS forwarded to ShopPay Verifier")
                } else if (code in 400..499) {
                    val detail = "Rejected (HTTP $code): ${bodyText.take(120)}"
                    LocalDeviceStore.updateForwardedMessageStatus(
                        context = applicationContext,
                        ownerId = ownerId,
                        id = record.id,
                        status = "Failed",
                        statusDetail = detail,
                        lastAttemptAtIso = attemptIso
                    )
                    BridgeConfig.recordForwardResult(
                        applicationContext,
                        "Failed to forward SMS from ${record.sender}: HTTP $code",
                        attemptIso
                    )
                } else {
                    val detail = "Server error (HTTP $code) — will retry when ready"
                    LocalDeviceStore.updateForwardedMessageStatus(
                        context = applicationContext,
                        ownerId = ownerId,
                        id = record.id,
                        status = "Pending",
                        statusDetail = detail,
                        lastAttemptAtIso = attemptIso
                    )
                    BridgeConfig.recordForwardResult(
                        applicationContext,
                        "Server error HTTP $code; queued to retry.",
                        attemptIso
                    )
                    shouldRetry = true
                    break
                }
            } catch (ex: Exception) {
                val detail = "No internet connection — will send when online"
                LocalDeviceStore.updateForwardedMessageStatus(
                    context = applicationContext,
                    ownerId = ownerId,
                    id = record.id,
                    status = "Pending",
                    statusDetail = detail,
                    lastAttemptAtIso = attemptIso
                )
                BridgeConfig.recordForwardResult(
                    applicationContext,
                    "Offline (${ex.javaClass.simpleName}); waiting to retry.",
                    attemptIso
                )
                shouldRetry = true
                break
            } finally {
                conn?.disconnect()
            }
        }

        if (shouldRetry) Result.retry() else Result.success()
    }

    private fun postStatusNotification(sender: String, body: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                applicationContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val manager =
            applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "SMS Forwarding Activity",
            NotificationManager.IMPORTANCE_LOW
        )
        manager.createNotificationChannel(channel)

        val notification = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_shoppay_launcher)
            .setContentTitle("From $sender")
            .setContentText(body)
            .setAutoCancel(true)
            .build()

        NotificationManagerCompat.from(applicationContext).notify(sender.hashCode(), notification)
    }

    companion object {
        const val KEY_SENDER = "sender"
        const val KEY_MESSAGE = "message"
        const val KEY_TIMESTAMP = "timestamp"
        private const val CHANNEL_ID = "shoppay_sms_forward"
        private const val UNIQUE_FLUSH_WORK = "shoppay_pending_sms_flush"

        fun enqueueFlush(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = OneTimeWorkRequestBuilder<SmsForwardWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .build()

            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(UNIQUE_FLUSH_WORK, ExistingWorkPolicy.REPLACE, request)
        }
    }
}
