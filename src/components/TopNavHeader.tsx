import { Bookmark, LogIn, LogOut, MessageSquarePlus, ShieldCheck } from 'lucide-react';
import type { SearchMode } from '../types';

interface TopNavHeaderProps {
  activeMode: SearchMode;
  onSelectMode: (mode: SearchMode) => void;
  onGoHome?: () => void;
  onOpenFeedback: () => void;
  totalSavedCount: number;
  onOpenSaved: () => void;
  googleUserEmail: string | null;
  googleUserName: string | null;
  isAuthBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  isAdmin: boolean;
  onOpenAdmin: () => void;
}

export function TopNavHeader({
  activeMode,
  onSelectMode,
  onGoHome,
  onOpenFeedback,
  totalSavedCount,
  onOpenSaved,
  googleUserEmail,
  googleUserName,
  isAuthBusy,
  onSignIn,
  onSignOut,
  isAdmin,
  onOpenAdmin,
}: TopNavHeaderProps) {
  const firstName =
    googleUserName?.trim().split(/\s+/)[0] ||
    googleUserEmail?.split('@')[0] ||
    'Account';

  return (
    <header className="bg-white border-b border-[#E4E7E4]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onGoHome?.();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="font-serif text-lg sm:text-xl font-semibold tracking-tight text-[#141B17] whitespace-nowrap shrink-0"
        >
          DietGuard
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-[#4A554E]"
        >
          <button
            type="button"
            onClick={() => onSelectMode('food')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors duration-150 cursor-pointer ${
              activeMode === 'food'
                ? 'border-[#14532D] text-[#141B17]'
                : 'border-transparent hover:text-[#141B17]'
            }`}
          >
            Find Dish
          </button>
          <button
            type="button"
            onClick={() => onSelectMode('restaurant')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors duration-150 cursor-pointer ${
              activeMode === 'restaurant'
                ? 'border-[#14532D] text-[#141B17]'
                : 'border-transparent hover:text-[#141B17]'
            }`}
          >
            Menu Details
          </button>
          <button
            type="button"
            onClick={() => onSelectMode('city')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors duration-150 cursor-pointer ${
              activeMode === 'city'
                ? 'border-[#14532D] text-[#141B17]'
                : 'border-transparent hover:text-[#141B17]'
            }`}
          >
            Explore City
          </button>
          <button
            type="button"
            onClick={() => onSelectMode('scan')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors duration-150 cursor-pointer ${
              activeMode === 'scan'
                ? 'border-[#14532D] text-[#141B17]'
                : 'border-transparent hover:text-[#141B17]'
            }`}
          >
            Scan Menu
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenFeedback}
            title="Share feedback or flag a menu issue"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-[#3C4A42] bg-white border border-[#D4DCD5] hover:border-[#14532D] hover:text-[#14532D] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Feedback</span>
          </button>

          {isAdmin ? (
            <button
              type="button"
              onClick={onOpenAdmin}
              title="View signed-up users, search activity, and feedback"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-semibold text-[#14532D] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Admin</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onOpenSaved}
            aria-label={`Open saved restaurants and dishes (${totalSavedCount})`}
            className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532D]"
          >
            <Bookmark
              className={`w-3.5 h-3.5 ${totalSavedCount > 0 ? 'fill-white' : ''}`}
              aria-hidden="true"
            />
            <span>Saved</span>
            {totalSavedCount > 0 ? (
              <span className="tabular-nums">({totalSavedCount})</span>
            ) : null}
          </button>

          {googleUserEmail ? (
            <button
              type="button"
              onClick={onSignOut}
              disabled={isAuthBusy}
              title={`Signed in as ${googleUserEmail}. Click to sign out.`}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-[#3C4A42] bg-[#F3F8F4] border border-[#B8D4BE] hover:bg-[#E7F2EA] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <span className="max-w-[84px] sm:max-w-[104px] truncate">{firstName}</span>
              <LogOut className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={isAuthBusy}
              title="Optional: Sign in with Google to sync saved restaurants and dishes across devices"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-[#3C4A42] bg-white border border-[#D4DCD5] hover:border-[#14532D] hover:text-[#14532D] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAuthBusy ? 'Signing in…' : 'Sign In'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
