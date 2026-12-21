import { Download, Smartphone } from 'lucide-react';

const ANDROID_APP_DOWNLOAD_URL =
  'https://github.com/fissehaETH/shofismsforward/releases/download/shofismsforward/shofiSms.Forward.apk';

export default function App() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <header className="bg-[#F8FAFC] border-b border-[#E2E8F0]">
        <div className="max-w-3xl mx-auto px-6 h-16 flex items-center justify-between">
          <span className="font-display text-lg font-bold tracking-tight text-[#0F172A]">
            ShopPay Verifier
          </span>
          <span className="text-xs font-medium text-[#64748B]">
            Android App Only
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <section className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden text-center">
          <div className="p-8">
            <div className="mx-auto mb-5 h-12 w-12 rounded-xl bg-[#F0FDFA] border border-[#CCFBF1] flex items-center justify-center text-[#0F766E]">
              <Smartphone className="h-6 w-6" aria-hidden="true" />
            </div>

            <h1 className="font-display text-2xl font-bold text-[#0F172A] tracking-tight">
              Use the Android App
            </h1>

            <p className="mt-3 text-sm text-[#475569] leading-relaxed">
              Web browser access is disabled for ShopPay Verifier. Open the app on your Android phone to sign in, manage salespeople, view stored forwarded SMS messages, and receive bank payment alerts.
            </p>
          </div>

          <div className="px-8 py-6 bg-[#F8FAFC] border-t border-[#E2E8F0]">
            <a
              href={ANDROID_APP_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F766E] px-5 py-3 text-sm font-semibold text-white hover:bg-[#115E59] transition-colors cursor-pointer"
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
