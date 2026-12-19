import { useState } from 'react';
import type { FormEvent } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';

interface AuthScreenProps {
  onLogin: (payload: { email: string; password: string }) => Promise<void>;
  onRegister: (payload: {
    email: string;
    phoneNumber: string;
    shopName: string;
    password: string;
  }) => Promise<void>;
}

export default function AuthScreen({ onLogin, onRegister }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [shopName, setShopName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await onLogin({ email, password });
      } else {
        await onRegister({ email, phoneNumber, shopName, password });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            ShopPay Verifier
          </span>

          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500">
            <span>Encrypted Owner Registry</span>
            <span aria-hidden="true">·</span>
            <span>Google Sheets Sync</span>
          </div>

          <button
            type="button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
            className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {mode === 'login' ? 'Create Account' : 'Sign In'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 space-y-5 lg:pt-4">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            Encrypted shop verification and staff alert routing
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Register your shop account to isolate your incoming bank SMS rules, manage your sales team, and encrypt owner and salesperson records in Google Sheets.
          </p>

          <div className="border-t border-slate-200 pt-5 space-y-3 text-xs text-slate-600">
            <div className="flex items-start gap-2.5">
              <Lock className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Owner details and salesperson records are encrypted before syncing to Google Sheets, and passwords are salted and hashed on the server.
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Every shop owner receives a private webhook secret key and full control to edit or delete their account at any time.
              </span>
            </div>
          </div>
        </div>

        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Register Shop Owner
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
          </div>

          <h2 className="mt-6 font-display text-lg font-semibold text-slate-900">
            {mode === 'register' ? 'Create your shop owner account' : 'Sign in to your workspace'}
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {mode === 'register'
              ? 'Your email, phone number, and shop name are encrypted before being stored in Google Sheets.'
              : 'Enter the email and password you registered with.'}
          </p>

          {error && (
            <div className="mt-4 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter email address"
                className="mt-1.5 w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            {mode === 'register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="auth-phone" className="block text-xs font-medium text-slate-700">
                    Phone Number
                  </label>
                  <input
                    id="auth-phone"
                    type="tel"
                    required
                    autoComplete="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="Enter phone number"
                    className="mt-1.5 w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                </div>

                <div>
                  <label htmlFor="auth-shop" className="block text-xs font-medium text-slate-700">
                    Shop Name
                  </label>
                  <input
                    id="auth-shop"
                    type="text"
                    required
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="Enter shop name"
                    className="mt-1.5 w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={mode === 'register' ? 8 : 1}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'
                }
                className="mt-1.5 w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[42px] rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting
                ? mode === 'register'
                  ? 'Creating Encrypted Account...'
                  : 'Signing In...'
                : mode === 'register'
                  ? 'Register & Continue'
                  : 'Sign In'}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}
