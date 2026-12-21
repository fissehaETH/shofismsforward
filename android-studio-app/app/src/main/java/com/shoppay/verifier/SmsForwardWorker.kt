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
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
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
                "Saved locally — waiting for sign-in / webhook key to forward queued SMS.",
                DeviceTime.nowLocalIso()
            )
            return@withContext Result.retry()
        }

        // Loop until the queue is completely drained so SMS arriving mid-flush are sent right away
        var shouldRetry = false
        var safetyPasses = 0

        while (safetyPasses < 25) {
            safetyPasses++
            val pendingList = LocalDeviceStore.loadPendingForwardedMessages(applicationContext, ownerId)
            if (pendingList.isEmpty()) {
                break
            }

            var sentAnyInPass = false

            for (record in pendingList) {
                val attemptIso = DeviceTime.nowLocalIso()
                var conn: HttpURLConnection? = null
                try {
                    val payload = JSONObject()
                        .put("clientMessageId", record.id)
                        .put("sender", record.sender)
                        .put("message", record.message)
                        .put("timestamp", record.timestampIso)
                        .put("deviceTimezone", DeviceTime.deviceTimeZoneId())
                        .toString()

                    conn = (URL(webhookUrl).openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 15_000
                        readTimeout = 25_000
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
                            attemptIso,
                            succeeded = true
                        )
                        postStatusNotification(record.sender, "SMS forwarded to ShopPay Verifier")
                        sentAnyInPass = true
                    } else if (code == 400 || code == 403 || code == 404 || code == 422) {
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
                            attemptIso,
                            succeeded = false
                        )
                    } else {
                        // 401 (key mismatch/rotating), 408, 429, 500-599 (e.g., captive portal or Telegram outage)
                        // Stay Pending so no message is ever lost!
                        val detail = when (code) {
                            401 -> "Key mismatch (HTTP 401) — queued to retry after sync"
                            408, 429 -> "Temporarily busy (HTTP $code) — retrying automatically"
                            else -> "Connection/server issue (HTTP $code) — will retry automatically"
                        }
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
                            "HTTP $code; keeping message queued to retry.",
                            attemptIso,
                            succeeded = false
                        )
                        shouldRetry = true
                        break
                    }
                } catch (ex: Exception) {
                    val detail = "No internet connection — saved encrypted locally, will send when online"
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
                        "Offline (${ex.javaClass.simpleName}); waiting for connection.",
                        attemptIso,
                        succeeded = false
                    )
                    shouldRetry = true
                    break
                } finally {
                    conn?.disconnect()
                }
            }

            if (shouldRetry || !sentAnyInPass) {
                break
            }
        }

        if (shouldRetry || LocalDeviceStore.loadPendingForwardedMessages(applicationContext, ownerId).isNotEmpty()) {
            Result.retry()
        } else {
            Result.success()
        }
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
        private const val CHANNEL_ID = "shoppay_sms_forward"
        private const val UNIQUE_FLUSH_WORK = "shoppay_pending_sms_flush"
        private const val UNIQUE_PERIODIC_FLUSH_WORK = "shoppay_periodic_sms_flush"

        fun enqueueFlush(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = OneTimeWorkRequestBuilder<SmsForwardWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .build()

            // KEEP avoids canceling an in-flight HTTP request when a new SMS arrives;
            // the running worker loops until the entire queue is empty.
            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(UNIQUE_FLUSH_WORK, ExistingWorkPolicy.KEEP, request)
        }

        fun ensurePeriodicFlush(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val periodicRequest = PeriodicWorkRequestBuilder<SmsForwardWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()

            WorkManager.getInstance(context.applicationContext)
                .enqueueUniquePeriodicWork(
                    UNIQUE_PERIODIC_FLUSH_WORK,
                    ExistingPeriodicWorkPolicy.KEEP,
                    periodicRequest
                )
        }
    }
}
