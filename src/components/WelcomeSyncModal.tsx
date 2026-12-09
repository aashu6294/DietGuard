import { useEffect } from 'react';
import { Bookmark, Cloud, HardDrive, LogIn, X } from 'lucide-react';

interface WelcomeSyncModalProps {
  isOpen: boolean;
  isAuthBusy: boolean;
  authError: string | null;
  onSignIn: () => void;
  onContinueGuest: () => void;
}

export function WelcomeSyncModal({
  isOpen,
  isAuthBusy,
  authError,
  onSignIn,
  onContinueGuest,
}: WelcomeSyncModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onContinueGuest();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onContinueGuest]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#141B17]/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-sync-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onContinueGuest();
      }}
    >
      <div className="bg-white w-full max-w-md rounded-2xl border border-[#DCE2DD] shadow-2xl overflow-hidden">
        {/* Header with prominent close X */}
        <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-4 border-b border-[#EDF0ED]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#F3F8F4] border border-[#B8D4BE] flex items-center justify-center shrink-0">
              <Bookmark
                className="w-4 h-4 fill-[#14532D] text-[#14532D]"
                aria-hidden="true"
              />
            </div>
            <div>
              <h2
                id="welcome-sync-title"
                className="font-serif text-lg sm:text-xl font-semibold text-[#141B17]"
              >
                Welcome to DietGuard
              </h2>
              <p className="text-xs text-[#55635B] mt-0.5">
                Choose how you&rsquo;d like to save your favorite safe spots
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onContinueGuest}
            aria-label="Close and continue exploring"
            className="p-1.5 text-[#55635B] hover:text-[#141B17] hover:bg-[#F3F5F3] rounded-lg cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          <div className="space-y-2.5">
            <div className="p-3.5 rounded-xl bg-[#F3F8F4] border border-[#D6E5D9] flex items-start gap-3">
              <Cloud
                className="w-4 h-4 text-[#14532D] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <p className="text-xs font-semibold text-[#141B17]">
                  Sign in with Google — Sync across devices
                </p>
                <p className="text-xs text-[#3C4A42] mt-0.5 leading-relaxed">
                  Keep your saved restaurants synced between your phone and computer.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#FAFBF9] border border-[#E4E7E4] flex items-start gap-3">
              <HardDrive
                className="w-4 h-4 text-[#4A554E] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <p className="text-xs font-semibold text-[#141B17]">
                  Continue without signing in — Save on this device
                </p>
                <p className="text-xs text-[#55635B] mt-0.5 leading-relaxed">
                  Start exploring right away. Any restaurant you save stays stored on this browser.
                </p>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-[#55635B] leading-relaxed">
            Tip: Tap <strong className="font-semibold text-[#141B17]">Save</strong> on any restaurant or <strong className="font-semibold text-[#141B17]">Save Dish</strong> on any safe dish to keep your favorites in your <strong className="font-semibold text-[#141B17]">Saved</strong> list.
          </p>

          {authError ? (
            <p role="alert" className="text-xs text-[#B91C1C]">
              {authError}
            </p>
          ) : null}

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={onSignIn}
              disabled={isAuthBusy}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-xl cursor-pointer disabled:opacity-50 transition-colors"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              <span>
                {isAuthBusy
                  ? 'Signing in…'
                  : 'Sign in with Google'}
              </span>
            </button>

            <button
              type="button"
              onClick={onContinueGuest}
              className="w-full px-4 py-2.5 text-xs sm:text-sm font-medium text-[#3C4A42] bg-white border border-[#D4DCD5] hover:border-[#14532D] hover:text-[#141B17] rounded-xl cursor-pointer transition-colors"
            >
              Continue exploring without signing in
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
