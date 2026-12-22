package com.shoppay.verifier

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors

/**
 * Persistent foreground service keeping ShopPay Verifier alive 24/7.
 * Uses foregroundServiceType="specialUse" so Android 15 does not impose the 6-hour dataSync limit.
 */
class MonitorService : Service() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private var networkCallbackRegistered = false

    private val watchdogRunnable = object : Runnable {
        override fun run() {
            if (!shouldStayRunning(applicationContext)) {
                stopSelf()
                return
            }
            SmsForwardWorker.ensurePeriodicFlush(applicationContext)
            runCatchUpAndFlushAsync()
            mainHandler.postDelayed(this, WATCHDOG_INTERVAL_MS)
        }
    }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runCatchUpAndFlushAsync()
        }
    }

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP || !shouldStayRunning(applicationContext)) {
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }

        val notification = buildNotification()
        try {
            val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            } else {
                0
            }
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgsType)
        } catch (_: Exception) {
            isRunning = false
            stopSelf()
            return START_NOT_STICKY
        }

        isRunning = true
        registerNetworkWatcher()
        SmsForwardWorker.ensurePeriodicFlush(applicationContext)
        mainHandler.removeCallbacks(watchdogRunnable)
        mainHandler.post(watchdogRunnable)

        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (!shouldStayRunning(applicationContext)) return
        scheduleRestartAlarm(applicationContext, 5_000L)
    }

    override fun onDestroy() {
        isRunning = false
        mainHandler.removeCallbacks(watchdogRunnable)
        unregisterNetworkWatcher()
        ioExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun runCatchUpAndFlushAsync() {
        if (ioExecutor.isShutdown) return
        ioExecutor.execute {
            val pm = getSystemService(POWER_SERVICE) as? PowerManager
            val wakeLock = pm?.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "ShopPayVerifier:MonitorWake"
            )?.apply {
                setReferenceCounted(false)
            }
            try {
                wakeLock?.acquire(15_000L)
                SmsCatchUpScanner.scanAndQueueMissedSms(applicationContext)

                val ownerId = BridgeConfig.getUserId(applicationContext)
                    .ifEmpty { BridgeConfig.getUserEmail(applicationContext) }
                if (LocalDeviceStore.loadPendingForwardedMessages(applicationContext, ownerId).isNotEmpty()) {
                    SmsForwardWorker.enqueueFlush(applicationContext)
                }
                if (BridgeConfig.getAuthToken(applicationContext).isNotEmpty() &&
                    (LocalDeviceStore.getStaffSyncMeta(applicationContext, ownerId).pendingSync ||
                        LocalDeviceStore.getRulesSyncMeta(applicationContext, ownerId).pendingSync)
                ) {
                    SheetSyncWorker.enqueue(applicationContext)
                }
            } catch (_: Exception) {
                // Keep monitoring loop alive regardless of transient errors
            } finally {
                try {
                    if (wakeLock?.isHeld == true) wakeLock.release()
                } catch (_: Exception) {
                    // Ignore
                }
            }
        }
    }

    private fun registerNetworkWatcher() {
        if (networkCallbackRegistered) return
        try {
            val cm = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
            val request = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            cm.registerNetworkCallback(request, networkCallback)
            networkCallbackRegistered = true
        } catch (_: Exception) {
            // Fall back cleanly to watchdog + WorkManager constraints
        }
    }

    private fun unregisterNetworkWatcher() {
        if (!networkCallbackRegistered) return
        try {
            val cm = getSystemService(CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.unregisterNetworkCallback(networkCallback)
        } catch (_: Exception) {
            // Ignore
        } finally {
            networkCallbackRegistered = false
        }
    }

    private fun ensureChannel() {
        val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.monitor_notif_channel),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            setShowBadge(false)
            enableVibration(false)
            enableLights(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPendingIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notif_shield)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(getString(R.string.monitor_notif_text))
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(contentPendingIntent)
            .build()
    }

    private fun stopForegroundCompat() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    }

    companion object {
        private const val CHANNEL_ID = "shoppay_monitor_24_7"
        private const val NOTIFICATION_ID = 2407
        private const val WATCHDOG_INTERVAL_MS = 5 * 60_000L
        private const val ACTION_START = "com.shoppay.verifier.action.MONITOR_START"
        private const val ACTION_STOP = "com.shoppay.verifier.action.MONITOR_STOP"

        @Volatile
        var isRunning: Boolean = false
            private set

        fun shouldStayRunning(context: Context): Boolean =
            BridgeConfig.isForwardingEnabled(context) && BridgeConfig.isConfigured(context)

        fun startIfEligible(context: Context) {
            val appContext = context.applicationContext
            if (!shouldStayRunning(appContext) || isRunning) return
            try {
                val intent = Intent(appContext, MonitorService::class.java).apply {
                    action = ACTION_START
                }
                ContextCompat.startForegroundService(appContext, intent)
            } catch (_: Exception) {
                // On Android 12+ background start restrictions, WorkManager keeps retrying safely
                SmsForwardWorker.ensurePeriodicFlush(appContext)
            }
        }

        fun stop(context: Context) {
            val appContext = context.applicationContext
            try {
                val intent = Intent(appContext, MonitorService::class.java).apply {
                    action = ACTION_STOP
                }
                appContext.stopService(intent)
            } catch (_: Exception) {
                // Ignore
            } finally {
                isRunning = false
            }
        }

        private fun scheduleRestartAlarm(context: Context, delayMs: Long) {
            try {
                val restartIntent = Intent(context, MonitorService::class.java).apply {
                    action = ACTION_START
                }
                val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    PendingIntent.getForegroundService(
                        context,
                        NOTIFICATION_ID,
                        restartIntent,
                        PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                    )
                } else {
                    PendingIntent.getService(
                        context,
                        NOTIFICATION_ID,
                        restartIntent,
                        PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                    )
                }
                val am = context.getSystemService(ALARM_SERVICE) as AlarmManager
                am.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    System.currentTimeMillis() + delayMs,
                    pi
                )
            } catch (_: Exception) {
                // WorkManager periodic watchdog covers restart fallback
            }
        }
    }
}
