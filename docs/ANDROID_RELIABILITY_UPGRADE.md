# Shofi SMS Forward — Android reliability upgrade

## Product scope

This project remains an Android-first SMS-to-Telegram forwarding application. The upgrade must preserve the current bank sender allowlist, OTP/verification-message blocking, balance masking, encrypted on-device queue, Telegram delivery, account setup, and existing staff/recipient routing. Do not introduce a new web product or unrelated business-management modules.

## Work started on this branch

### Implemented

- **Server database recovery:** the server now keeps a last-known-good JSON backup before replacing the live database.
- **Corruption handling:** startup attempts to recover from the backup if the primary database is unreadable. If neither file is valid, startup fails with a clear error instead of silently creating an empty database over customer data.
- **Deterministic SMS IDs:** the live SMS receiver and inbox catch-up scanner now derive the same ID from sender, body, and timestamp.
- **Duplicate-safe insertion:** a synchronized insert-if-absent operation prevents repeated receiver/catch-up paths from replacing an already delivered record with a new Pending record.
- **Catch-up scan consistency:** newly recovered records are included in the in-memory scan set, preventing duplicates within one scan.

### Preserved

- Existing SMS sender allowlist enforcement on the Android device.
- Existing OTP and verification-message blocking.
- Existing local encryption via Android Keystore.
- Existing offline queue, WorkManager retry, and monitor service.
- Existing backend routes, account/session format, Telegram integration, and Google Sheets synchronization.

## Required implementation sequence

### 1. Protect production data before deployment

1. Take a full backup of the deployed `data/` directory, especially `shoppay-db.json`.
2. Verify that `APP_ENCRYPTION_KEY` is set to a stable secret in the production environment.
3. Keep the same key across restarts and deployments. Do not rotate it without a tested re-encryption migration.
4. If the application has ever encrypted data without a configured `APP_ENCRYPTION_KEY`, investigate the current deployment before restarting it: the old fallback was process-ephemeral and may already have made those encrypted values unreadable after a restart.
5. Keep the database directory on persistent storage. The JSON backup protects against some file corruption, not loss of an ephemeral container or disk.

### 2. Backend security and operations

- Move to a persistent database (SQLite with a single-instance deployment, or PostgreSQL for multiple instances) before running multiple server instances. Google Sheets should remain an integration/reporting destination, not the transactional database.
- Add a tested session-expiration and revocation design with refresh/re-authentication support before changing the current long-lived token format.
- Add per-account rate limits for sign-in, registration, password reset, and webhook requests.
- Validate request bodies and impose route-specific payload limits.
- Keep API keys, Telegram tokens, and encryption keys out of logs and client responses.
- Add a documented backup/restore procedure and test restoring a backup in a staging environment.
- Add health checks for database readability and Telegram/Sheets integration availability without exposing secrets.

### 3. Android forwarding reliability

- Keep the encrypted local queue as the source of truth until the server confirms delivery.
- Confirm that retries use the same stable client message ID, and verify backend idempotency for that ID before claiming exactly-once delivery. Network retries can otherwise produce duplicate Telegram sends if the server sends successfully but the response is lost.
- Review retry classification: permanent client errors should be visible and actionable; transient network, rate-limit, and server errors should remain retryable.
- Test the receiver and catch-up scanner together on dual-SIM and multipart SMS devices.
- Confirm pending messages are never removed before delivery is confirmed.
- Verify WorkManager constraints and monitor-service behavior on supported Android versions and common OEM battery-management implementations.
- Keep OTP and verification-message blocking ahead of persistence and forwarding.

### 4. Android user experience

Keep the navigation simple:
- **Home:** forwarding enabled/paused, Telegram connection, enabled banks, last successful delivery, and a small count of pending/failed messages.
- **History:** delivered, pending, failed, and blocked records with safe previews and a retry action for retryable failures.
- **Banks & Rules:** sender allowlist, balance masking, and debit/OTP filtering.
- **Recipients:** existing staff/recipient management, without adding enterprise roles.
- **Settings:** permissions, battery guidance, privacy, language, account, and app version.

Move the SMS simulator and technical diagnostics out of the ordinary user flow. Do not delete them if they are useful for support; place them under a developer/support section.

### 5. Privacy and permissions

- Explain why SMS access is needed before requesting it.
- Forward only messages from explicitly enabled bank sender IDs.
- Continue blocking OTP, PIN, password, and verification messages.
- Make notification previews configurable and default to not exposing full financial message content on the lock screen.
- Offer a clear local-history deletion control and document what is retained on the server and in Google Sheets.
- Review Google Play SMS permission eligibility and policy requirements before Play Store publication. Do not assume that technical permission availability means Play distribution is permitted.

## Release acceptance tests

| Area | Required test | Pass condition |
|---|---|---|
| Filtering | SMS from disabled sender | Not queued or forwarded |
| Filtering | OTP / verification SMS | Blocked and redacted |
| Filtering | Enabled bank transaction SMS | Queued and forwarded |
| Multipart | Multipart bank SMS | Reassembled and forwarded once |
| Deduplication | Same SMS delivered through receiver and catch-up | One local record |
| Deduplication | Repeated receiver event | Existing Sent record is not reset |
| Offline | Network unavailable on receipt | Encrypted Pending record remains |
| Recovery | Network restored | Pending message retries |
| Delivery | Telegram succeeds but HTTP response is lost | Backend idempotency prevents a second Telegram send |
| Restart | Device reboot with pending messages | Queue remains and flush resumes when permitted |
| Permissions | SMS permission revoked | Clear warning; no crash |
| Background | Battery restrictions enabled | App explains that Android may delay background work |
| Privacy | Balance masking enabled | Sensitive balance is absent from forwarded text |
| Storage | Primary JSON file damaged, backup valid | Backup is restored |
| Storage | Both database files damaged | Server fails safely; does not create an empty database |
| Regression | Existing login, recipients, bank settings, and Telegram test | Existing workflows continue to work |

## Deployment notes

- Deploy backend and Android changes as a coordinated release.
- Build and test the Android project with the repository's Gradle/Android Gradle Plugin versions before distributing an APK/AAB.
- Test with a staging backend and non-production Telegram bot first.
- Keep the previous APK and a verified server data backup available for rollback.
- Do not merge or publish a release until the encryption-key and database-backup checks are complete.
