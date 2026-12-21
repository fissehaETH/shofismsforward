package com.shoppay.verifier

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context?, intent: Intent?) {
        if (context == null || intent == null) return
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }

        val appContext = context.applicationContext
        // Ensure the 15-minute safety-net periodic flush survives reboots and app updates
        SmsForwardWorker.ensurePeriodicFlush(appContext)

        val ownerId = BridgeConfig.getUserId(appContext)
            .ifEmpty { BridgeConfig.getUserEmail(appContext) }

        if (LocalDeviceStore.loadPendingForwardedMessages(appContext, ownerId).isNotEmpty()) {
            SmsForwardWorker.enqueueFlush(appContext)
        }

        if (BridgeConfig.getAuthToken(appContext).isNotEmpty() && ownerId.isNotEmpty()) {
            val staffPending = LocalDeviceStore.getStaffSyncMeta(appContext, ownerId).pendingSync
            val rulesPending = LocalDeviceStore.getRulesSyncMeta(appContext, ownerId).pendingSync
            if (staffPending || rulesPending) {
                SheetSyncWorker.enqueue(appContext)
            }
        }
    }
}
