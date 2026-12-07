import { useState, type FormEvent } from 'react';
import { BookOpen, Check, ChevronDown, ChevronUp, Plus, ShieldCheck, X } from 'lucide-react';
import {
  ALLERGEN_OPTIONS,
  DIET_DEFINITIONS,
  type AllergenId,
  type DietaryProfile,
  type DietType,
} from '../types';

interface DietProfileBarProps {
  profile: DietaryProfile;
  onChangeProfile: (next: DietaryProfile) => void;
  onOpenRules: () => void;
  highlightDietSelection?: boolean;
}

const DIET_ORDER: DietType[] = [
  'lacto-ovo-vegetarian',
  'lacto-vegetarian',
  'swaminarayan',
  'jain',
];

const MOBILE_DIET_ROWS: [DietType, DietType][] = [
  ['lacto-ovo-vegetarian', 'lacto-vegetarian'],
  ['swaminarayan', 'jain'],
];

export function DietProfileBar({
  profile,
  onChangeProfile,
  onOpenRules,
  highlightDietSelection = false,
}: DietProfileBarProps) {
  const [customInput, setCustomInput] = useState('');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const toggleAllergen = (id: AllergenId) => {
    const exists = profile.allergens.includes(id);
    onChangeProfile({
      ...profile,
      allergens: exists
        ? profile.allergens.filter((a) => a !== id)
        : [...profile.allergens, id],
    });
  };

  const handleAddCustomAllergen = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = customInput.trim();
    if (!cleaned) return;
    const duplicate = profile.customAllergens.some(
      (item) => item.toLowerCase() === cleaned.toLowerCase(),
    );
    if (!duplicate) {
      onChangeProfile({
        ...profile,
        customAllergens: [...profile.customAllergens, cleaned],
      });
    }
    setCustomInput('');
  };

  const removeCustomAllergen = (item: string) => {
    onChangeProfile({
      ...profile,
      customAllergens: profile.customAllergens.filter((a) => a !== item),
    });
  };

  const activeAllergenCount =
    profile.allergens.length +
    (profile.dairyFree ? 1 : 0) +
    profile.customAllergens.length;

  return (
    <section
      id="diet-profile-bar"
      aria-label="Dietary and allergen profile"
      className="md:sticky md:top-0 z-30 bg-[#FAFBF9]/95 backdrop-blur-md border-b border-[#DCE2DD]"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 space-y-2.5">
        {/* Header Row */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-[#14532D] shrink-0" aria-hidden="true" />
            <span className="text-xs sm:text-sm font-semibold text-[#141B17]">
              Select Diet Profile
            </span>
            {profile.diet ? (
              <span className="text-xs font-semibold text-[#14532D] truncate">
                · {DIET_DEFINITIONS[profile.diet].label}
              </span>
            ) : (
              <span
                className={`text-xs truncate ${
                  highlightDietSelection ? 'font-semibold text-[#B91C1C]' : 'text-[#55635B]'
                }`}
              >
                · Choose one to start
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenRules}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#14532D] bg-[#EAF4EC] border border-[#14532D]/45 hover:bg-[#DCEEE0] rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Diet Rules</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileFiltersOpen((v) => !v)}
              aria-expanded={mobileFiltersOpen}
              className="md:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#141B17] bg-white border border-[#D4DCD5] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Allergens</span>
              {activeAllergenCount > 0 ? (
                <span className="tabular-nums font-semibold text-[#14532D]">
                  ({activeAllergenCount})
                </span>
              ) : null}
              {mobileFiltersOpen ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Table-Form Diet Profile Selector (Clean names only, no horizontal sliding) */}
        <div
          role="radiogroup"
          aria-label="Select dietary strictness"
          className={`rounded-lg border overflow-hidden bg-white transition-colors ${
            highlightDietSelection && !profile.diet
              ? 'border-[#DC2626] ring-2 ring-[#FECACA]'
              : 'border-[#D4DCD5]'
          }`}
        >
          {/* Mobile & Small Tablet: Clean 2x2 Table */}
          <table className="w-full table-fixed border-collapse text-left md:hidden">
            <tbody className="divide-y divide-[#DCE2DD]">
              {MOBILE_DIET_ROWS.map((row, rowIndex) => (
                <tr key={rowIndex} className="divide-x divide-[#DCE2DD]">
                  {row.map((dietId) => {
                    const def = DIET_DEFINITIONS[dietId];
                    const active = profile.diet === dietId;
                    return (
                      <td
                        key={dietId}
                        className={`p-0 align-middle transition-colors ${
                          active ? 'bg-[#14532D] text-white' : 'bg-white hover:bg-[#F5F8F6]'
                        }`}
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => onChangeProfile({ ...profile, diet: dietId })}
                          className="w-full min-h-[46px] px-3 py-2.5 text-left flex items-center gap-2 cursor-pointer"
                        >
                          <span
                            aria-hidden="true"
                            className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                              active
                                ? 'bg-white border-white text-[#14532D]'
                                : 'border-[#B6C2B9] bg-white'
                            }`}
                          >
                            {active ? <Check className="w-2.5 h-2.5" strokeWidth={3} /> : null}
                          </span>
                          <span
                            className={`text-xs font-semibold leading-tight ${
                              active ? 'text-white' : 'text-[#141B17]'
                            }`}
                          >
                            {def.label}
                          </span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>

          {/* Desktop / Large Tablet: Clean 1x4 Table */}
          <table className="hidden md:table w-full table-fixed border-collapse text-left">
            <tbody>
              <tr className="divide-x divide-[#DCE2DD]">
                {DIET_ORDER.map((dietId) => {
                  const def = DIET_DEFINITIONS[dietId];
                  const active = profile.diet === dietId;
                  return (
                    <td
                      key={dietId}
                      className={`p-0 align-middle transition-colors ${
                        active ? 'bg-[#14532D] text-white' : 'bg-white hover:bg-[#F5F8F6]'
                      }`}
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onChangeProfile({ ...profile, diet: dietId })}
                        className="w-full min-h-[44px] px-3.5 py-2.5 text-left flex items-center gap-2.5 cursor-pointer"
                      >
                        <span
                          aria-hidden="true"
                          className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                            active
                              ? 'bg-white border-white text-[#14532D]'
                              : 'border-[#B6C2B9] bg-white'
                          }`}
                        >
                          {active ? <Check className="w-2.5 h-2.5" strokeWidth={3} /> : null}
                        </span>
                        <span
                          className={`text-xs sm:text-sm font-semibold leading-tight ${
                            active ? 'text-white' : 'text-[#141B17]'
                          }`}
                        >
                          {def.label}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>

        {/* Allergen Multi-Select Row (Always visible on md+, toggled cleanly on mobile) */}
        <div
          className={`${
            mobileFiltersOpen ? 'flex' : 'hidden md:flex'
          } flex-wrap items-center gap-2 pt-2 border-t border-[#E8ECE8]`}
        >
          <span className="text-xs font-medium text-[#55635B] whitespace-nowrap shrink-0 mr-1">
            Allergens &amp; Exclusions:
          </span>

          {ALLERGEN_OPTIONS.map((option) => {
            const selected = profile.allergens.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleAllergen(option.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  selected
                    ? 'bg-[#14532D]/10 border-[#14532D] text-[#14532D] font-semibold'
                    : 'bg-white border-[#D4DCD5] text-[#3C4A42] hover:border-[#9AA89F] hover:text-[#141B17]'
                }`}
              >
                {selected ? `No ${option.label}` : option.label}
              </button>
            );
          })}

          {/* Dairy-Free Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={profile.dairyFree}
            onClick={() =>
              onChangeProfile({ ...profile, dairyFree: !profile.dairyFree })
            }
            className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              profile.dairyFree
                ? 'bg-[#B45309]/10 border-[#B45309] text-[#92400E] font-semibold'
                : 'bg-white border-[#D4DCD5] text-[#3C4A42] hover:border-[#9AA89F] hover:text-[#141B17]'
            }`}
          >
            {profile.dairyFree ? 'Dairy-Free: ON' : 'Dairy-Free'}
          </button>

          {/* Custom Allergens */}
          {profile.customAllergens.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => removeCustomAllergen(item)}
              aria-label={`Remove custom allergen ${item}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-[#14532D]/10 border border-[#14532D] text-[#14532D] whitespace-nowrap shrink-0 cursor-pointer hover:bg-[#14532D]/15"
            >
              <span>No {item}</span>
              <X className="w-3 h-3" aria-hidden="true" />
            </button>
          ))}

          {/* Custom Allergen Input */}
          <form onSubmit={handleAddCustomAllergen} className="inline-flex items-center gap-1">
            <label htmlFor="custom-allergen-input" className="sr-only">
              Add custom allergen
            </label>
            <input
              id="custom-allergen-input"
              type="text"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="Custom allergen..."
              maxLength={32}
              className="w-32 sm:w-36 px-2.5 py-1 text-xs bg-white border border-[#D4DCD5] rounded-md text-[#141B17] placeholder:text-[#78857D] focus:outline-none focus:border-[#14532D]"
            />
            <button
              type="submit"
              disabled={!customInput.trim()}
              aria-label="Add custom allergen"
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-white border border-[#D4DCD5] rounded-md text-[#3C4A42] hover:text-[#141B17] hover:border-[#9AA89F] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              Add
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
