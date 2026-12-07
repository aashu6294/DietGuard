import type { SearchMode } from '../types';

interface TopNavHeaderProps {
  activeMode: SearchMode;
  onSelectMode: (mode: SearchMode) => void;
  onOpenRules: () => void;
  onOpenOrderModal: () => void;
  selectedCount: number;
}

export function TopNavHeader({
  activeMode,
  onSelectMode,
  onOpenRules,
  onOpenOrderModal,
  selectedCount,
}: TopNavHeaderProps) {
  return (
    <header className="bg-white border-b border-[#E4E7E4]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="font-serif text-lg sm:text-xl font-semibold tracking-tight text-[#141B17] whitespace-nowrap shrink-0"
        >
          DietGuard
        </a>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6 text-sm font-medium text-[#4A554E]">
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
            onClick={onOpenRules}
            className="whitespace-nowrap shrink-0 py-1 font-bold text-[#14532D] border-b-2 border-transparent hover:border-[#14532D] transition-colors duration-150 cursor-pointer"
          >
            Dietary Rules
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenOrderModal}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14532D]"
          >
            Select Dishes to Order
            {selectedCount > 0 ? (
              <span className="ml-1.5 tabular-nums">({selectedCount})</span>
            ) : null}
          </button>
        </div>
      </div>
    </header>
  );
}
