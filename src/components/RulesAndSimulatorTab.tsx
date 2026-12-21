import { useState } from 'react';
import type { FormEvent } from 'react';
import { CheckCircle2, Play, Plus, ShieldCheck, X } from 'lucide-react';
import type { AppSettingsPublic, SheetSyncStatus, SimulateSmsResponse } from '../types';

interface RulesAndSimulatorTabProps {
  settings: AppSettingsPublic;
  onUpdateSettings: (patch: {
    bankWhitelist?: string[];
    hideAccountBalance?: boolean;
    ignoreDebitsAndOtps?: boolean;
  }) => Promise<SheetSyncStatus | void>;
  onSimulateSms: (payload: {
    sender: string;
    message: string;
  }) => Promise<SimulateSmsResponse>;
}

export default function RulesAndSimulatorTab({
  settings,
  onUpdateSettings,
  onSimulateSms,
}: RulesAndSimulatorTabProps) {
  const [newBankId, setNewBankId] = useState('');
  const [savingRule, setSavingRule] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [whitelistFeedback, setWhitelistFeedback] = useState<{
    type: 'success' | 'info';
    text: string;
  } | null>(null);

  const [simSender, setSimSender] = useState('');
  const [simMessage, setSimMessage] = useState('');
  const [simulating, setSimulating] = useState(false);
  const [simResult, setSimResult] = useState<SimulateSmsResponse | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  const handleAddBank = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newBankId.trim();
    if (!cleaned) return;
    if (settings.bankWhitelist.some((b) => b.toLowerCase() === cleaned.toLowerCase())) {
      setRuleError(`"${cleaned}" is already in the whitelist.`);
      setWhitelistFeedback(null);
      return;
    }

    setSavingRule(true);
    setRuleError(null);
    setWhitelistFeedback(null);
    try {
      const sheetSync = await onUpdateSettings({
        bankWhitelist: [...settings.bankWhitelist, cleaned],
      });
      setNewBankId('');
      if (sheetSync?.synced) {
        setWhitelistFeedback({
          type: 'success',
          text: 'Bank sender whitelist saved and encrypted in Google Sheets.',
        });
      } else if (sheetSync?.message) {
        setWhitelistFeedback({
          type: 'info',
          text: sheetSync.message,
        });
      }
    } catch (err) {
      setRuleError(err instanceof Error ? err.message : 'Failed to update whitelist.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleRemoveBank = async (bankId: string) => {
    setSavingRule(true);
    setRuleError(null);
    setWhitelistFeedback(null);
    try {
      const sheetSync = await onUpdateSettings({
        bankWhitelist: settings.bankWhitelist.filter((b) => b !== bankId),
      });
      if (sheetSync?.synced) {
        setWhitelistFeedback({
          type: 'success',
          text: 'Bank sender whitelist updated and encrypted in Google Sheets.',
        });
      } else if (sheetSync?.message) {
        setWhitelistFeedback({
          type: 'info',
          text: sheetSync.message,
        });
      }
    } catch (err) {
      setRuleError(err instanceof Error ? err.message : 'Failed to remove sender ID.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleToggleSetting = async (
    key: 'hideAccountBalance' | 'ignoreDebitsAndOtps',
    nextValue: boolean
  ) => {
    setSavingRule(true);
    setRuleError(null);
    try {
      await onUpdateSettings({ [key]: nextValue });
    } catch (err) {
      setRuleError(err instanceof Error ? err.message : 'Failed to update setting.');
    } finally {
      setSavingRule(false);
    }
  };

  const handleRunSimulation = async (e: FormEvent) => {
    e.preventDefault();
    setSimulating(true);
    setSimError(null);
    try {
      const response = await onSimulateSms({
        sender: simSender,
        message: simMessage,
      });
      setSimResult(response);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Simulation failed.');
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Whitelist & Filter Rules */}
      <div className="lg:col-span-5 space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Bank Sender Whitelist
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Only SMS messages from these official bank or mobile-money sender IDs are processed. Saved encrypted in Google Sheets.
          </p>

          {ruleError && (
            <div className="mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800">
              {ruleError}
            </div>
          )}

          {whitelistFeedback && !ruleError && (
            <div
              className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
                whitelistFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              {whitelistFeedback.text}
            </div>
          )}

          <form onSubmit={handleAddBank} className="mt-4 flex items-center gap-2">
            <input
              type="text"
              value={newBankId}
              onChange={(e) => setNewBankId(e.target.value)}
              placeholder="Enter bank SMS sender ID"
              className="flex-1 min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
            <button
              type="submit"
              disabled={savingRule || !newBankId.trim()}
              className="inline-flex items-center gap-1 min-h-[40px] rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add ID
            </button>
          </form>

          <div className="mt-4 border border-slate-200 rounded-lg divide-y divide-slate-200">
            {settings.bankWhitelist.length === 0 ? (
              <p className="p-3 text-xs text-slate-500">
                No bank sender IDs allowed. Add at least one sender ID above.
              </p>
            ) : (
              settings.bankWhitelist.map((bankId) => (
                <div
                  key={bankId}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-sm"
                >
                  <span className="font-mono text-xs font-medium text-slate-900">{bankId}</span>
                  <button
                    type="button"
                    disabled={savingRule}
                    onClick={() => handleRemoveBank(bankId)}
                    aria-label={`Remove ${bankId} from whitelist`}
                    className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-red-700 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Privacy & Filter Toggles */}
        <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="p-5 flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Hide Account Balance</h3>
              <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                Strips your total remaining balance from bank alerts and replaces it with{' '}
                <span className="font-mono text-slate-700">[Balance Hidden]</span> before sending to staff.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.hideAccountBalance}
              aria-label="Toggle Hide Account Balance"
              disabled={savingRule}
              onClick={() =>
                handleToggleSetting('hideAccountBalance', !settings.hideAccountBalance)
              }
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                settings.hideAccountBalance ? 'bg-teal-700' : 'bg-slate-200'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                  settings.hideAccountBalance ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="p-5 flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Ignore Outgoing Debits &amp; Promos
              </h3>
              <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                Requires incoming deposit keywords (credited, received, transferred to) and blocks withdrawals or promos. OTP and verification-code messages are <span className="font-medium text-slate-700">always blocked</span> even when this switch is off.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.ignoreDebitsAndOtps}
              aria-label="Toggle Ignore Outgoing Debits and OTPs"
              disabled={savingRule}
              onClick={() =>
                handleToggleSetting('ignoreDebitsAndOtps', !settings.ignoreDebitsAndOtps)
              }
              className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                settings.ignoreDebitsAndOtps ? 'bg-teal-700' : 'bg-slate-200'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                  settings.ignoreDebitsAndOtps ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </section>
      </div>

      {/* Right Column: Interactive SMS Simulator */}
      <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Interactive SMS Simulator
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Test how an incoming bank SMS is filtered, sanitized, logged, and forwarded to your On-Duty salesperson.
            </p>
          </div>
          <ShieldCheck className="h-5 w-5 text-teal-700 shrink-0" aria-hidden="true" />
        </div>

        <form onSubmit={handleRunSimulation} className="mt-4 space-y-4">
          <div>
            <label htmlFor="sim-sender" className="block text-xs font-medium text-slate-700">
              SMS Sender ID
            </label>
            <input
              id="sim-sender"
              type="text"
              required
              value={simSender}
              onChange={(e) => setSimSender(e.target.value)}
              placeholder="Enter SMS sender ID"
              className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          <div>
            <label htmlFor="sim-message" className="block text-xs font-medium text-slate-700">
              Incoming Bank SMS Body
            </label>
            <textarea
              id="sim-message"
              required
              rows={4}
              value={simMessage}
              onChange={(e) => setSimMessage(e.target.value)}
              placeholder="Paste an incoming SMS message to test..."
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 leading-relaxed focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          {simError && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800">
              {simError}
            </div>
          )}

          <button
            type="submit"
            disabled={simulating}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] rounded-lg bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            {simulating ? 'Running Pipeline...' : 'Simulate Incoming SMS'}
          </button>
        </form>

        {/* Live Pipeline Breakdown */}
        {simResult && (
          <div className="mt-6 border border-slate-200 rounded-xl divide-y divide-slate-200 bg-slate-50/50">
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <CheckCircle2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
                Pipeline Result: {simResult.transaction.status}
              </div>
              <span className="text-xs text-slate-500">
                {simResult.transaction.statusReason}
              </span>
            </div>

            <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <span className="text-slate-500 block">Bank Whitelist</span>
                <span className="mt-0.5 font-medium text-slate-900 block">
                  {simResult.pipeline.whitelisted ? 'Allowed' : 'Blocked'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Credit Filter</span>
                <span className="mt-0.5 font-medium text-slate-900 block">
                  {simResult.pipeline.creditApproved ? 'Credit Confirmed' : 'Filtered Out'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Balance Sanitized</span>
                <span className="mt-0.5 font-medium text-slate-900 block">
                  {simResult.pipeline.balanceMasked ? 'Yes ([Balance Hidden])' : 'No balance found'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Extracted Amount</span>
                <span className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums block">
                  {simResult.pipeline.extractedAmount}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Sender Name</span>
                <span className="mt-0.5 font-medium text-slate-900 block">
                  {simResult.pipeline.extractedSender}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Reference ID</span>
                <span className="mt-0.5 font-mono text-slate-900 tabular-nums block">
                  {simResult.pipeline.extractedRef}
                </span>
              </div>
            </div>

            <div className="p-4">
              <span className="text-xs font-medium text-slate-500 block">
                Sanitized Message Logged &amp; Forwarded
              </span>
              <p className="mt-1.5 font-mono text-xs text-slate-800 leading-relaxed bg-white border border-slate-200 rounded-lg p-3">
                {simResult.transaction.sanitizedMessage}
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
