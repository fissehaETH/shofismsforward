import { useState } from 'react';
import type { FormEvent } from 'react';
import { Check, Pencil, Plus, Trash2, UserCheck } from 'lucide-react';
import type { Salesperson } from '../types';

interface SalespeopleTabProps {
  salespeople: Salesperson[];
  localStorageMeta: {
    savedAt: string | null;
    engine: 'IndexedDB' | 'LocalStorage';
  };
  onToggleOnDuty: (id: string) => Promise<void>;
  onSetAllOnDuty: (onDuty: boolean) => Promise<void>;
  onCreate: (payload: {
    name: string;
    phoneNote: string;
    telegramChatId: string;
    isOnDuty: boolean;
  }) => Promise<void>;
  onUpdate: (
    id: string,
    payload: { name: string; phoneNote: string; telegramChatId: string }
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSyncLocalToServer: () => Promise<void>;
}

export default function SalespeopleTab({
  salespeople,
  localStorageMeta,
  onToggleOnDuty,
  onSetAllOnDuty,
  onCreate,
  onUpdate,
  onDelete,
  onSyncLocalToServer,
}: SalespeopleTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phoneNote, setPhoneNote] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [assignOnDuty, setAssignOnDuty] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [bulkSwitching, setBulkSwitching] = useState(false);
  const [syncingLocal, setSyncingLocal] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const onDutyCount = salespeople.filter((s) => s.isOnDuty).length;

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setPhoneNote('');
    setTelegramChatId('');
    setAssignOnDuty(false);
  };

  const startEdit = (sp: Salesperson) => {
    setEditingId(sp.id);
    setName(sp.name);
    setPhoneNote(sp.phoneNote);
    setTelegramChatId(sp.telegramChatId);
    setAssignOnDuty(sp.isOnDuty);
    setFeedback(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      if (editingId) {
        await onUpdate(editingId, { name, phoneNote, telegramChatId });
        setFeedback({ type: 'success', text: `Updated ${name} and saved to local device.` });
      } else {
        await onCreate({ name, phoneNote, telegramChatId, isOnDuty: assignOnDuty });
        setFeedback({ type: 'success', text: `Added ${name} and saved to local device.` });
      }
      resetForm();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save salesperson.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (sp: Salesperson) => {
    setSwitchingId(sp.id);
    setFeedback(null);
    try {
      await onToggleOnDuty(sp.id);
      const nextState = !sp.isOnDuty;
      setFeedback({
        type: 'success',
        text: nextState
          ? `${sp.name} is now On Duty and will receive incoming payment alerts.`
          : `${sp.name} is now Off Duty and will not receive incoming alerts.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update salesperson status.',
      });
    } finally {
      setSwitchingId(null);
    }
  };

  const handleBulkToggle = async (onDuty: boolean) => {
    setBulkSwitching(true);
    setFeedback(null);
    try {
      await onSetAllOnDuty(onDuty);
      setFeedback({
        type: 'success',
        text: onDuty
          ? `All ${salespeople.length} salespeople are now On Duty and will receive alerts simultaneously.`
          : 'All salespeople set Off Duty.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update staff duty status.',
      });
    } finally {
      setBulkSwitching(false);
    }
  };

  const handleDelete = async (id: string) => {
    setFeedback(null);
    try {
      await onDelete(id);
      if (editingId === id) resetForm();
      setConfirmDeleteId(null);
      setFeedback({ type: 'success', text: 'Salesperson removed from local device.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete salesperson.',
      });
    }
  };

  const handleManualSync = async () => {
    setSyncingLocal(true);
    setFeedback(null);
    try {
      await onSyncLocalToServer();
      setFeedback({
        type: 'success',
        text: 'Local device salesperson parameters synced with webhook router.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Sync failed.',
      });
    } finally {
      setSyncingLocal(false);
    }
  };

  const formattedSavedTime = localStorageMeta.savedAt
    ? new Date(localStorageMeta.savedAt).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Staff Roster & Multi-Recipient On-Duty Toggles */}
      <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Salesperson Assignment
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Turn on one or multiple salespeople to send verified Telegram receipts to all of them at the same time.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {onDutyCount} on duty · {salespeople.length} total
            </span>
          </div>
        </div>

        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <span>
            Stored on local device ({localStorageMeta.engine}) · Encrypted in Google Sheets
            {formattedSavedTime ? ` · Saved ${formattedSavedTime}` : ''}
          </span>
          <div className="flex items-center gap-3">
            {salespeople.length > 1 && (
              <>
                <button
                  type="button"
                  disabled={bulkSwitching || onDutyCount === salespeople.length}
                  onClick={() => handleBulkToggle(true)}
                  className="font-medium text-slate-700 hover:text-slate-900 hover:underline disabled:opacity-40 cursor-pointer"
                >
                  All On Duty
                </button>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <button
                  type="button"
                  disabled={bulkSwitching || onDutyCount === 0}
                  onClick={() => handleBulkToggle(false)}
                  className="font-medium text-slate-700 hover:text-slate-900 hover:underline disabled:opacity-40 cursor-pointer"
                >
                  Clear All
                </button>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
              </>
            )}
            <button
              type="button"
              disabled={syncingLocal}
              onClick={handleManualSync}
              className="font-medium text-teal-700 hover:underline disabled:opacity-50 cursor-pointer"
            >
              {syncingLocal ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-6 py-3 border-b text-xs ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {salespeople.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">No salespeople configured yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Add your first salesperson using the form to start forwarding payment alerts.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {salespeople.map((sp) => (
              <div
                key={sp.id}
                className={`px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                  sp.isOnDuty ? 'bg-teal-50/40' : 'hover:bg-slate-50/60'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={sp.isOnDuty}
                    aria-label={`Toggle ${sp.name} On Duty`}
                    disabled={switchingId === sp.id}
                    onClick={() => handleToggle(sp)}
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors cursor-pointer ${
                      sp.isOnDuty
                        ? 'border-teal-700 bg-teal-700 text-white'
                        : 'border-slate-300 bg-white hover:border-teal-600'
                    }`}
                  >
                    {sp.isOnDuty && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{sp.name}</span>
                      {sp.isOnDuty && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800 border border-teal-200">
                          <UserCheck className="h-3 w-3" aria-hidden="true" />
                          On Duty
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">Chat ID {sp.telegramChatId}</span>
                      {sp.phoneNote && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{sp.phoneNote}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  <button
                    type="button"
                    disabled={switchingId === sp.id}
                    onClick={() => handleToggle(sp)}
                    className={`min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      sp.isOnDuty
                        ? 'border-teal-200 bg-white text-teal-800 hover:bg-teal-50'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {switchingId === sp.id
                      ? 'Saving...'
                      : sp.isOnDuty
                        ? 'Set Off Duty'
                        : 'Set On Duty'}
                  </button>

                  <button
                    type="button"
                    onClick={() => startEdit(sp)}
                    aria-label={`Edit ${sp.name}`}
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </button>

                  {confirmDeleteId === sp.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleDelete(sp.id)}
                        className="min-h-[36px] rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(sp.id)}
                      aria-label={`Remove ${sp.name}`}
                      className="min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-500 hover:text-red-700 hover:border-red-200 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Right Column: Add / Edit Form & Telegram Chat ID Guide */}
      <div className="lg:col-span-5 space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="font-display text-base font-semibold text-slate-900">
            {editingId ? 'Edit Salesperson' : 'Add Salesperson'}
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Enter the staff member&apos;s name and numeric Telegram Chat ID.
          </p>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="sp-name" className="block text-xs font-medium text-slate-700">
                Full Name
              </label>
              <input
                id="sp-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter full name"
                className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            <div>
              <label htmlFor="sp-chat-id" className="block text-xs font-medium text-slate-700">
                Telegram Chat ID
              </label>
              <input
                id="sp-chat-id"
                type="text"
                required
                value={telegramChatId}
                onChange={(e) => setTelegramChatId(e.target.value)}
                placeholder="Enter numeric Telegram Chat ID"
                className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            <div>
              <label htmlFor="sp-note" className="block text-xs font-medium text-slate-700">
                Phone or Shift Note
              </label>
              <input
                id="sp-note"
                type="text"
                value={phoneNote}
                onChange={(e) => setPhoneNote(e.target.value)}
                placeholder="Optional phone number or shift note"
                className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            {!editingId && (
              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={assignOnDuty}
                  onChange={(e) => setAssignOnDuty(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                Include in On-Duty alert recipients
              </label>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {submitting
                  ? 'Saving...'
                  : editingId
                    ? 'Save Changes'
                    : 'Add Salesperson'}
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Salesperson Chat ID Guide */}
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="font-display text-base font-semibold text-slate-900">
            How a Salesperson Gets Their Chat ID
          </h3>
          <ol className="mt-3 space-y-2.5 text-xs text-slate-600 leading-relaxed list-decimal list-inside">
            <li>
              In Telegram, search for{' '}
              <span className="font-mono font-medium text-slate-900">@userinfobot</span> and tap{' '}
              <strong className="font-semibold text-slate-900">Start</strong>.
            </li>
            <li>
              Copy the numeric <strong className="font-semibold text-slate-900">Id</strong> returned by the bot and paste it into the form above.
            </li>
            <li>
              Next, open your shop&apos;s Telegram Bot and tap{' '}
              <strong className="font-semibold text-slate-900">Start</strong> once. Every salesperson who is On Duty needs to start the bot once before receiving alerts.
            </li>
          </ol>
        </section>
      </div>
    </div>
  );
}
