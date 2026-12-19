import { useState } from 'react';
import type { FormEvent } from 'react';
import { Lock, LogOut, Save, Trash2 } from 'lucide-react';
import type { SheetSyncStatus, UserProfile } from '../types';

interface AccountTabProps {
  user: UserProfile;
  persistentEncryptionKey: boolean;
  lastSheetSync: SheetSyncStatus | null;
  onUpdateProfile: (payload: {
    email: string;
    phoneNumber: string;
    shopName: string;
    currentPassword?: string;
    newPassword?: string;
  }) => Promise<SheetSyncStatus>;
  onDeleteAccount: (password: string) => Promise<void>;
  onSignOut: () => void;
}

export default function AccountTab({
  user,
  persistentEncryptionKey,
  lastSheetSync,
  onUpdateProfile,
  onDeleteAccount,
  onSignOut,
}: AccountTabProps) {
  const [email, setEmail] = useState(user.email);
  const [phoneNumber, setPhoneNumber] = useState(user.phoneNumber);
  const [shopName, setShopName] = useState(user.shopName);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const sheetSync = await onUpdateProfile({
        email,
        phoneNumber,
        shopName,
        currentPassword: newPassword ? currentPassword : undefined,
        newPassword: newPassword || undefined,
      });
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({
        type: 'success',
        text: sheetSync.synced
          ? 'Owner profile updated, encrypted, and synced to Google Sheets.'
          : `Owner profile updated locally (encrypted). ${sheetSync.message || ''}`.trim(),
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update owner profile.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (e: FormEvent) => {
    e.preventDefault();
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteAccount(deletePassword);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete account.');
      setDeleting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Edit Encrypted Owner Info */}
      <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Shop Owner Profile
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Your details are encrypted with AES-256-GCM before being written to Google Sheets.
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 min-h-[38px] rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>

        {feedback && (
          <div
            className={`mt-4 rounded-lg border px-3.5 py-2.5 text-xs ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="acc-shop" className="block text-xs font-medium text-slate-700">
                Shop Name
              </label>
              <input
                id="acc-shop"
                type="text"
                required
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            <div>
              <label htmlFor="acc-phone" className="block text-xs font-medium text-slate-700">
                Phone Number
              </label>
              <input
                id="acc-phone"
                type="tel"
                required
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>
          </div>

          <div>
            <label htmlFor="acc-email" className="block text-xs font-medium text-slate-700">
              Email Address
            </label>
            <input
              id="acc-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          <div className="border-t border-slate-200 pt-4 space-y-3">
            <h3 className="text-xs font-semibold text-slate-900">
              Change Password (Optional)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="acc-cur-pw"
                  className="block text-xs font-medium text-slate-700"
                >
                  Current Password
                </label>
                <input
                  id="acc-cur-pw"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Required if changing password"
                  className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />
              </div>
              <div>
                <label
                  htmlFor="acc-new-pw"
                  className="block text-xs font-medium text-slate-700"
                >
                  New Password
                </label>
                <input
                  id="acc-new-pw"
                  type="password"
                  minLength={newPassword ? 8 : undefined}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />
              </div>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 min-h-[40px] rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Encrypting & Saving...' : 'Save Owner Info'}
            </button>
          </div>
        </form>
      </section>

      {/* Right Column: Encryption & Danger Zone */}
      <div className="lg:col-span-5 space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-teal-700 shrink-0" aria-hidden="true" />
            <h3 className="font-display text-base font-semibold text-slate-900">
              Encryption &amp; Sheet Sync
            </h3>
          </div>
          <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
            <p>
              Owner ID: <span className="font-mono text-slate-900">{user.id}</span>
            </p>
            <p>
              Profile Encryption: <span className="font-medium text-slate-900">AES-256-GCM</span>{' '}
              <span aria-hidden="true">·</span>{' '}
              Password Hash: <span className="font-medium text-slate-900">Salted scrypt</span>
            </p>
            {!persistentEncryptionKey && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                Set <span className="font-mono">APP_ENCRYPTION_KEY</span> in environment secrets so encrypted Google Sheet records remain decryptable across server restarts.
              </p>
            )}
            {lastSheetSync && (
              <p
                className={`rounded-lg border px-3 py-2 ${
                  lastSheetSync.synced
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                {lastSheetSync.message ||
                  (lastSheetSync.synced
                    ? 'Google Sheet registry is in sync.'
                    : 'Waiting for Google Apps Script Code.gs deployment.')}
              </p>
            )}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Delete Owner Account
          </h3>
          <p className="mt-1 text-xs text-slate-500 leading-relaxed">
            Permanently removes your encrypted profile, settings, transaction history, and registered salespeople from this server and Google Sheets.
          </p>

          {deleteError && (
            <div className="mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800">
              {deleteError}
            </div>
          )}

          {!showDeleteConfirm ? (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="mt-4 inline-flex items-center gap-1.5 min-h-[40px] rounded-lg border border-red-200 bg-white px-4 py-2 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete My Account
            </button>
          ) : (
            <form onSubmit={handleDelete} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="del-pw"
                  className="block text-xs font-medium text-slate-700"
                >
                  Confirm your password to permanently delete
                </label>
                <input
                  id="del-pw"
                  type="password"
                  required
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Enter your password"
                  className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-red-600 focus:outline-none focus:ring-2 focus:ring-red-600/15"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={deleting || !deletePassword}
                  className="min-h-[38px] rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {deleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteConfirm(false);
                    setDeletePassword('');
                    setDeleteError(null);
                  }}
                  className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
