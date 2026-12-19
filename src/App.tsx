import { Download, Smartphone } from 'lucide-react';

const ANDROID_APP_DOWNLOAD_URL =
  'https://github.com/fissehaETH/smsforward/releases/download/v1.0.0/sms.forward.apk';

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-slate-900 text-white border-b border-slate-800">
        <div className="max-w-3xl mx-auto px-6 h-16 flex items-center justify-between">
          <span className="font-display text-lg font-bold tracking-tight">
            ShopPay Verifier
          </span>
          <span className="text-xs font-medium text-slate-300">
            Android App Only
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <section className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-8 shadow-sm text-center">
          <div className="mx-auto mb-5 h-12 w-12 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700">
            <Smartphone className="h-6 w-6" aria-hidden="true" />
          </div>

          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            Use the Android App
          </h1>

          <p className="mt-3 text-sm text-slate-600 leading-relaxed">
            Web browser access is disabled for ShopPay Verifier. Open the app on your Android phone to sign in, manage salespeople, view stored forwarded SMS messages, and receive bank payment alerts.
          </p>

          <div className="mt-6 pt-6 border-t border-slate-200">
            <a
              href={ANDROID_APP_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 transition-colors cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download Shop Pay Verifier App
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
