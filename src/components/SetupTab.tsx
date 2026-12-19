import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { AndroidBridgeStatus, AppSettingsPublic } from '../types';

interface SetupTabProps {
  settings: AppSettingsPublic;
  onSaveBotToken: (token: string) => Promise<void>;
  onTestTelegram: (options: {
    telegramBotToken?: string;
    sendTestPing: boolean;
  }) => Promise<{
    ok: boolean;
    username?: string;
    pingSent?: boolean;
    pingError?: string;
  }>;
  onRegenerateKey: () => Promise<void>;
  onFetchAppsScriptCode: () => Promise<string>;
  onDownloadAndroidProject: () => Promise<void>;
}

function readAndroidBridgeStatus(): AndroidBridgeStatus | null {
  if (typeof window === 'undefined' || !window.ShopPayAndroid?.getStatusJson) {
    return null;
  }
  try {
    return JSON.parse(window.ShopPayAndroid.getStatusJson()) as AndroidBridgeStatus;
  } catch {
    return null;
  }
}

export default function SetupTab({
  settings,
  onSaveBotToken,
  onTestTelegram,
  onRegenerateKey,
  onFetchAppsScriptCode,
  onDownloadAndroidProject,
}: SetupTabProps) {
  const [botTokenInput, setBotTokenInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [sendTestPing, setSendTestPing] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [confirmRegen, setConfirmRegen] = useState(false);

  const [savingToken, setSavingToken] = useState(false);
  const [testingBot, setTestingBot] = useState(false);
  const [regenLoading, setRegenLoading] = useState(false);
  const [downloadingAndroid, setDownloadingAndroid] = useState(false);
  const [appsScriptCode, setAppsScriptCode] = useState<string | null>(null);
  const [loadingScript, setLoadingScript] = useState(false);
  const [androidStatus, setAndroidStatus] = useState<AndroidBridgeStatus | null>(() =>
    readAndroidBridgeStatus()
  );
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const refreshAndroidStatus = useCallback(() => {
    setAndroidStatus(readAndroidBridgeStatus());
  }, []);

  useEffect(() => {
    const handler = () => refreshAndroidStatus();
    window.addEventListener('shoppay-android-status', handler);
    return () => window.removeEventListener('shoppay-android-status', handler);
  }, [refreshAndroidStatus]);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/webhook/sms`
      : '/api/webhook/sms';

  const jsonPayloadTemplate = JSON.stringify(
    {
      sender: '{from}',
      message: '{message}',
      timestamp: '{timestamp}',
    },
    null,
    2
  );

  const macroDroidPayloadTemplate = JSON.stringify(
    {
      sender: '{sms_number}',
      message: '{sms_message}',
    },
    null,
    2
  );

  const copyText = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard fallback not needed in modern browsers
    }
  };

  const handleLoadAppsScript = async () => {
    if (appsScriptCode !== null) {
      setAppsScriptCode(null);
      return;
    }
    setLoadingScript(true);
    try {
      const code = await onFetchAppsScriptCode();
      setAppsScriptCode(code);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load Apps Script code.',
      });
    } finally {
      setLoadingScript(false);
    }
  };

  const handleCopyAppsScript = async () => {
    try {
      const code = appsScriptCode ?? (await onFetchAppsScriptCode());
      if (!appsScriptCode) setAppsScriptCode(code);
      await copyText('appscript', code);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to copy Apps Script code.',
      });
    }
  };

  const handleSaveToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!botTokenInput.trim()) return;
    setSavingToken(true);
    setFeedback(null);
    try {
      await onSaveBotToken(botTokenInput.trim());
      setBotTokenInput('');
      setFeedback({
        type: 'success',
        text: 'Telegram Bot Token saved securely on the server.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save Telegram Bot Token.',
      });
    } finally {
      setSavingToken(false);
    }
  };

  const handleTestBot = async () => {
    setTestingBot(true);
    setFeedback(null);
    try {
      const result = await onTestTelegram({
        telegramBotToken: botTokenInput.trim() || undefined,
        sendTestPing,
      });
      if (botTokenInput.trim()) setBotTokenInput('');
      const botLabel = result.username ? `@${result.username}` : 'Bot';
      if (sendTestPing && result.pingSent) {
        setFeedback({
          type: 'success',
          text: `Connected to ${botLabel} and sent a test ping to your On-Duty salesperson.`,
        });
      } else if (sendTestPing && result.pingError) {
        setFeedback({
          type: 'error',
          text: `Bot ${botLabel} verified, but test ping failed: ${result.pingError}`,
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Telegram Bot ${botLabel} verified and ready.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Telegram connection test failed.',
      });
    } finally {
      setTestingBot(false);
    }
  };

  const handleRegenerateKey = async () => {
    setRegenLoading(true);
    setFeedback(null);
    try {
      await onRegenerateKey();
      setConfirmRegen(false);
      setFeedback({
        type: 'success',
        text: 'Generated a new Webhook API Secret Key. If using the Android Studio app, it syncs automatically when open.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to regenerate key.',
      });
    } finally {
      setRegenLoading(false);
    }
  };

  const handleDownloadAndroid = async () => {
    setDownloadingAndroid(true);
    setFeedback(null);
    try {
      await onDownloadAndroidProject();
      setFeedback({
        type: 'success',
        text: 'Downloaded ShopPayVerifier-Android.zip. Open the folder in Android Studio to build and install the APK.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to download Android Studio project.',
      });
    } finally {
      setDownloadingAndroid(false);
    }
  };

  const handleSyncToAndroidBridge = () => {
    if (!window.ShopPayAndroid?.syncWebhookConfig || !settings.webhookApiKey) return;
    window.ShopPayAndroid.syncWebhookConfig(webhookUrl, settings.webhookApiKey);
    refreshAndroidStatus();
    setFeedback({
      type: 'success',
      text: 'Synced Webhook URL and API key directly to this Android device.',
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Telegram Bot & Webhook Credentials */}
      <div className="lg:col-span-6 space-y-6">
        {feedback && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Shared Telegram Bot Token Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Shared Telegram Bot
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                This bot token is shared across all registered accounts. Every salesperson only needs to tap Start once on this bot to receive their shop&apos;s alerts.
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs flex items-center justify-between gap-3">
            <span className="text-slate-600">
              {settings.hasBotToken ? (
                <>
                  Shared Token:{' '}
                  <span className="font-mono font-medium text-slate-900">
                    {settings.botTokenMasked}
                  </span>
                </>
              ) : (
                'No shared Telegram Bot Token configured yet'
              )}
            </span>
            {settings.botUsername && (
              <span className="font-mono font-medium text-teal-700">
                @{settings.botUsername}
              </span>
            )}
          </div>

          <form onSubmit={handleSaveToken} className="mt-4 space-y-3">
            {settings.botTokenLockedByEnv ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                Managed via server environment secret (<span className="font-mono">TELEGRAM_BOT_TOKEN</span>) and shared across all users.
              </p>
            ) : (
              <div>
                <label htmlFor="bot-token" className="block text-xs font-medium text-slate-700">
                  {settings.hasBotToken ? 'Replace Shared Bot Token' : 'Shared Telegram Bot Token'}
                </label>
                <input
                  id="bot-token"
                  type="password"
                  value={botTokenInput}
                  onChange={(e) => setBotTokenInput(e.target.value)}
                  placeholder="Paste @BotFather HTTP API token"
                  className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={sendTestPing}
                onChange={(e) => setSendTestPing(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Also send a test ping message to your currently On-Duty salespeople
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!settings.botTokenLockedByEnv && (
                <button
                  type="submit"
                  disabled={savingToken || !botTokenInput.trim()}
                  className="min-h-[40px] rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {savingToken ? 'Saving...' : 'Save Shared Token'}
                </button>
              )}

              <button
                type="button"
                disabled={
                  testingBot ||
                  (!settings.hasBotToken && (!botTokenInput.trim() || Boolean(settings.botTokenLockedByEnv)))
                }
                onClick={handleTestBot}
                className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {testingBot ? 'Testing...' : 'Test Bot Connection'}
              </button>
            </div>
          </form>
        </section>

        {/* Webhook URL & API Secret Key */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Webhook Endpoint &amp; API Key
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Use this endpoint and secret key in your Android SMS Forwarder app.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Webhook URL (HTTP POST)
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={webhookUrl}
                className="flex-1 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 select-all"
              />
              <button
                type="button"
                onClick={() => copyText('url', webhookUrl)}
                className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
              >
                {copiedField === 'url' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy
                  </>
                )}
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-medium text-slate-700">
                Required Header: <span className="font-mono">x-api-key</span>
              </label>
              {confirmRegen ? (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    disabled={regenLoading}
                    onClick={handleRegenerateKey}
                    className="font-medium text-red-700 hover:underline cursor-pointer"
                  >
                    {regenLoading ? 'Rotating...' : 'Confirm Rotate'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRegen(false)}
                    className="text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRegen(true)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Regenerate Key
                </button>
              )}
            </div>

            <div className="mt-1.5 flex items-center gap-2">
              <div className="relative flex-1">
                <KeyRound
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type={showApiKey ? 'text' : 'password'}
                  readOnly
                  value={settings.webhookApiKey}
                  className="w-full min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-10 py-2 font-mono text-xs text-slate-800 select-all"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((prev) => !prev)}
                  aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  {showApiKey ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <button
                type="button"
                onClick={() => copyText('key', settings.webhookApiKey)}
                className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0 cursor-pointer"
              >
                {copiedField === 'key' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Google Sheets Apps Script Code */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Google Sheets Apps Script Registry
            </h2>
            <p className="mt-1 text-xs text-slate-500 leading-relaxed">
              Encrypted owner profiles and salesperson records sync to your Google Sheet via this Apps Script Web App URL.
            </p>
          </div>

          {settings.appsScriptUrl && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-700 break-all">
              {settings.appsScriptUrl}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyAppsScript}
              className="inline-flex items-center gap-1.5 min-h-[38px] rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {copiedField === 'appscript' ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Copied Code.gs
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Apps Script Code
                </>
              )}
            </button>
            <button
              type="button"
              disabled={loadingScript}
              onClick={handleLoadAppsScript}
              className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {loadingScript
                ? 'Loading...'
                : appsScriptCode !== null
                  ? 'Hide Code.gs'
                  : 'View Code.gs'}
            </button>
          </div>

          {appsScriptCode !== null && (
            <pre className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-3.5 font-mono text-[11px] text-slate-100 leading-relaxed">
              {appsScriptCode}
            </pre>
          )}
        </section>
      </div>

      {/* Right Column: Native Android Studio SMS App & Fallback Webhook Docs */}
      <div className="lg:col-span-6 space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Standalone Android App (No Browser Redirects or Third-Party Apps)
              </h2>
              <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                Build the included native Kotlin Android Studio project to sign in, manage staff and whitelists, and read incoming bank SMS directly on your phone while communicating over HTTPS with{' '}
                <span className="font-mono text-slate-700">https://shoppayverifier.ai.studio</span>.
              </p>
            </div>
            <Smartphone className="h-5 w-5 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
          </div>

          {androidStatus?.isAndroidApp ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs text-slate-700">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium text-slate-900">
                    RECEIVE_SMS: {androidStatus.receiveSmsGranted ? 'Granted' : 'Needed'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-900">
                    READ_SMS: {androidStatus.readSmsGranted ? 'Granted' : 'Needed'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-900">
                    Battery: {androidStatus.batteryUnrestricted ? 'Unrestricted' : 'Restricted'}
                  </span>
                </div>
                <p className="text-slate-600">
                  Forwarding: {androidStatus.forwardingEnabled ? 'Active' : 'Paused'} · Webhook Linked:{' '}
                  {androidStatus.webhookConfigured ? 'Yes' : 'Pending'}
                </p>
                <p className="font-mono text-[11px] text-slate-500 break-all">
                  Last event: {androidStatus.lastStatus}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.ShopPayAndroid?.requestSmsPermissions()}
                  className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Grant SMS Permissions
                </button>
                <button
                  type="button"
                  onClick={() => window.ShopPayAndroid?.requestBatteryUnrestricted()}
                  className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Allow Background Run
                </button>
                <button
                  type="button"
                  onClick={() =>
                    window.ShopPayAndroid?.setForwardingEnabled(!androidStatus.forwardingEnabled)
                  }
                  className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {androidStatus.forwardingEnabled ? 'Pause Forwarding' : 'Resume Forwarding'}
                </button>
                <button
                  type="button"
                  onClick={handleSyncToAndroidBridge}
                  className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Sync Key to Phone
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={downloadingAndroid}
                  onClick={handleDownloadAndroid}
                  className="inline-flex items-center gap-2 min-h-[40px] rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  {downloadingAndroid
                    ? 'Packaging Android Studio Project...'
                    : 'Download Android Studio Project (.zip)'}
                </button>
                <span className="text-xs text-slate-500">
                  Standalone Kotlin app · Connects to shoppayverifier.ai.studio
                </span>
              </div>

              <ol className="space-y-3.5 text-sm text-slate-700 pt-1">
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-100 font-mono text-xs font-semibold text-slate-900">
                    1
                  </span>
                  <div>
                    <p className="font-medium text-slate-900">
                      Open the project in Android Studio
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
                      Unzip <span className="font-mono text-slate-700">ShopPayVerifier-Android.zip</span>, open the folder in Android Studio, and wait for Gradle sync.
                    </p>
                  </div>
                </li>

                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-100 font-mono text-xs font-semibold text-slate-900">
                    2
                  </span>
                  <div>
                    <p className="font-medium text-slate-900">
                      Install onto the phone receiving bank SMS
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
                      Click <strong className="text-slate-700">Run</strong> over USB or use{' '}
                      <strong className="text-slate-700">Build → Build APK(s)</strong> and install the APK on your Android phone.
                    </p>
                  </div>
                </li>

                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-100 font-mono text-xs font-semibold text-slate-900">
                    3
                  </span>
                  <div>
                    <p className="font-medium text-slate-900">
                      Sign in directly inside the Android app
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
                      Sign in natively (no browser window opens), then go to the <strong className="text-slate-700">SMS Bridge</strong> tab and tap{' '}
                      <strong className="text-slate-700">Grant SMS Permissions</strong> and{' '}
                      <strong className="text-slate-700">Allow Background Run</strong>.
                    </p>
                  </div>
                </li>

                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-100 font-mono text-xs font-semibold text-slate-900">
                    4
                  </span>
                  <div>
                    <p className="font-medium text-slate-900">
                      Automatic background forwarding
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
                      Android&apos;s native <span className="font-mono text-slate-700">SmsReceiver</span> captures multi-part bank SMS and forwards them via <span className="font-mono text-slate-700">WorkManager</span> straight to{' '}
                      <span className="font-mono text-slate-700">https://shoppayverifier.ai.studio/api/webhook/sms</span>.
                    </p>
                  </div>
                </li>
              </ol>
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <details>
            <summary className="cursor-pointer list-none flex items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Optional: Webhook Payload Format &amp; MacroDroid Reference
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  JSON format accepted by <span className="font-mono">/api/webhook/sms</span> if you test manually or use another tool.
                </p>
              </div>
              <span className="text-xs font-medium text-teal-700 whitespace-nowrap shrink-0">
                Expand
              </span>
            </summary>

            <div className="mt-4 pt-4 border-t border-slate-200 space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">Standard JSON Body</span>
                  <button
                    type="button"
                    onClick={() => copyText('json', jsonPayloadTemplate)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    {copiedField === 'json' ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="mt-1.5 rounded-lg border border-slate-200 bg-slate-900 p-3.5 font-mono text-xs text-slate-100 overflow-x-auto">
                  {jsonPayloadTemplate}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">MacroDroid Body</span>
                  <button
                    type="button"
                    onClick={() => copyText('macrodroid', macroDroidPayloadTemplate)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    {copiedField === 'macrodroid' ? 'Copied' : 'Copy MacroDroid Body'}
                  </button>
                </div>
                <pre className="mt-1.5 rounded-lg border border-slate-200 bg-slate-900 p-3.5 font-mono text-xs text-slate-100 overflow-x-auto">
                  {macroDroidPayloadTemplate}
                </pre>
              </div>
            </div>
          </details>
        </section>
      </div>
    </div>
  );
}
