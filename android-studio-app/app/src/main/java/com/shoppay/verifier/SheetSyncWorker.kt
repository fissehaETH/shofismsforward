package com.shoppay.verifier

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class SheetSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result {
        val token = BridgeConfig.getAuthToken(applicationContext)
        val ownerId = BridgeConfig.getUserId(applicationContext)
            .ifEmpty { BridgeConfig.getUserEmail(applicationContext) }
        val baseUrl = BridgeConfig.DEFAULT_APP_URL

        if (token.isEmpty() || ownerId.isEmpty()) {
            return Result.success()
        }

        val nowIso = DeviceTime.nowLocalIso()

        var shouldRetry = false

        val staffMeta = LocalDeviceStore.getStaffSyncMeta(applicationContext, ownerId)
        if (staffMeta.pendingSync) {
            try {
                val localStaff = LocalDeviceStore.loadSalespeople(applicationContext, ownerId)
                val (syncedList, synced, msg) = ApiClient.syncSalespeople(baseUrl, token, localStaff)
                LocalDeviceStore.saveSalespeople(
                    context = applicationContext,
                    ownerId = ownerId,
                    list = syncedList,
                    pendingSync = !synced,
                    statusMessage = msg ?: "Synced",
                    syncedAt = if (synced) nowIso else null
                )
                if (!synced) shouldRetry = true
            } catch (ex: ApiException) {
                if (ex.statusCode in 400..499) return Result.failure()
                shouldRetry = true
            } catch (_: Exception) {
                shouldRetry = true
            }
        }

        val rulesMeta = LocalDeviceStore.getRulesSyncMeta(applicationContext, ownerId)
        if (rulesMeta.pendingSync) {
            val localSettings = LocalDeviceStore.loadSettings(applicationContext, ownerId)
            if (localSettings != null) {
                try {
                    val wlArr = JSONArray()
                    localSettings.bankWhitelist.forEach { wlArr.put(it) }
                    val patch = JSONObject()
                        .put("bankWhitelist", wlArr)
                        .put("hideAccountBalance", localSettings.hideAccountBalance)
                        .put("ignoreDebitsAndOtps", localSettings.ignoreDebitsAndOtps)
                    val (updated, synced, msg) = ApiClient.updateSettings(baseUrl, token, patch)
                    LocalDeviceStore.saveSettings(
                        context = applicationContext,
                        ownerId = ownerId,
                        settings = updated,
                        pendingSync = !synced,
                        statusMessage = msg ?: "Synced",
                        syncedAt = if (synced) nowIso else null
                    )
                    if (!synced) shouldRetry = true
                } catch (ex: ApiException) {
                    if (ex.statusCode in 400..499) return Result.failure()
                    shouldRetry = true
                } catch (_: Exception) {
                    shouldRetry = true
                }
            }
        }

        return if (shouldRetry) Result.retry() else Result.success()
    }

    companion object {
        private const val UNIQUE_WORK_NAME = "shoppay_background_sheet_sync"

        fun enqueue(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = OneTimeWorkRequestBuilder<SheetSyncWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
                .build()

            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(UNIQUE_WORK_NAME, ExistingWorkPolicy.REPLACE, request)
        }
    }
}
