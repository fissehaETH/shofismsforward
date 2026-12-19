package com.shoppay.verifier

import java.text.DateFormat
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Formats and parses timestamps strictly using the Android device's current
 * local timezone and locale settings (never hardcoded UTC).
 */
object DeviceTime {

    fun deviceTimeZoneId(): String = TimeZone.getDefault().id

    fun nowLocalIso(): String = formatLocalIso(System.currentTimeMillis())

    fun formatLocalIso(epochMillis: Long): String {
        return try {
            OffsetDateTime.ofInstant(
                Instant.ofEpochMilli(epochMillis),
                ZoneId.systemDefault()
            ).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME)
        } catch (_: Exception) {
            val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.getDefault())
            fmt.timeZone = TimeZone.getDefault()
            fmt.format(Date(epochMillis))
        }
    }

    fun parseToMillis(raw: String): Long? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null

        trimmed.toLongOrNull()?.let { numeric ->
            return if (numeric < 100_000_000_000L) numeric * 1000L else numeric
        }

        try {
            return OffsetDateTime.parse(trimmed, DateTimeFormatter.ISO_OFFSET_DATE_TIME)
                .toInstant()
                .toEpochMilli()
        } catch (_: Exception) {
            // Try Instant / fallback patterns
        }

        try {
            return Instant.parse(trimmed).toEpochMilli()
        } catch (_: Exception) {
            // Try SimpleDateFormat fallbacks
        }

        val patterns = listOf(
            "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
            "yyyy-MM-dd'T'HH:mm:ssXXX",
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
            "yyyy-MM-dd HH:mm:ss"
        )
        for (pattern in patterns) {
            try {
                val sdf = SimpleDateFormat(pattern, Locale.getDefault())
                sdf.timeZone = if (pattern.endsWith("'Z'")) {
                    TimeZone.getTimeZone("UTC")
                } else {
                    TimeZone.getDefault()
                }
                val parsed = sdf.parse(trimmed)
                if (parsed != null) return parsed.time
            } catch (_: Exception) {
                // continue trying next format
            }
        }
        return null
    }

    fun formatDisplayDateTime(epochMillis: Long): String {
        val fmt = DateFormat.getDateTimeInstance(
            DateFormat.MEDIUM,
            DateFormat.SHORT,
            Locale.getDefault()
        )
        fmt.timeZone = TimeZone.getDefault()
        return fmt.format(Date(epochMillis))
    }

    fun formatDisplayDateTime(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return "—"
        val millis = parseToMillis(trimmed) ?: return trimmed
        return formatDisplayDateTime(millis)
    }

    fun formatDisplayTimeOnly(epochMillis: Long = System.currentTimeMillis()): String {
        val fmt = DateFormat.getTimeInstance(DateFormat.SHORT, Locale.getDefault())
        fmt.timeZone = TimeZone.getDefault()
        return fmt.format(Date(epochMillis))
    }

    fun formatDeviceDateLabel(): String {
        val fmt = DateFormat.getDateInstance(DateFormat.MEDIUM, Locale.getDefault())
        fmt.timeZone = TimeZone.getDefault()
        return fmt.format(Date())
    }
}
