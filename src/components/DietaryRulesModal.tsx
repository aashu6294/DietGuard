import { CheckCircle2, ShieldAlert, X } from 'lucide-react';
import {
  ALLERGEN_OPTIONS,
  DIET_DEFINITIONS,
  type DietaryProfile,
  type DietType,
} from '../types';

interface DietaryRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: DietaryProfile;
}

const DIET_LIST: DietType[] = ['lacto-ovo-vegetarian', 'lacto-vegetarian', 'swaminarayan', 'jain'];

export function DietaryRulesModal({
  isOpen,
  onClose,
  profile,
}: DietaryRulesModalProps) {
  if (!isOpen) return null;

  const activeAllergenNames = [
    ...profile.allergens.map(
      (id) => ALLERGEN_OPTIONS.find((opt) => opt.id === id)?.label || id,
    ),
    ...(profile.dairyFree ? ['All Dairy (Milk, Butter, Ghee, Paneer, Cheese)'] : []),
    ...profile.customAllergens,
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#141B17]/50 backdrop-blur-xs"
    >
      <div className="bg-white border border-[#DCE2DD] rounded-xl max-w-2xl w-full max-h-[88vh] flex flex-col shadow-xl">
        <div className="px-6 py-4 border-b border-[#E4E7E4] flex items-center justify-between gap-4">
          <div>
            <h2 id="rules-modal-title" className="font-serif text-xl font-semibold text-[#141B17]">
              Strictness &amp; Allergen Rules Enforced
            </h2>
            <p className="text-xs text-[#55635B] mt-0.5">
              Every restaurant menu audit checks ingredients and preparation methods against these rules.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dietary rules"
            className="p-2 text-[#55635B] hover:text-[#141B17] rounded-lg hover:bg-[#F3F5F3] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {DIET_LIST.map((dietId) => {
            const def = DIET_DEFINITIONS[dietId];
            const isCurrent = profile.diet === dietId;
            return (
              <div
                key={dietId}
                className={`p-4 rounded-xl border ${
                  isCurrent
                    ? 'bg-[#F3F8F4] border-[#14532D]'
                    : 'bg-[#FAFBF9] border-[#E4E7E4]'
                }`}
              >
                <div className="flex items-center justify-between gap-3 mb-2">
                  <h3 className="text-base font-semibold text-[#141B17]">
                    {def.label}
                  </h3>
                  {isCurrent ? (
                    <span className="text-xs font-semibold text-[#14532D]">
                      Active Profile
                    </span>
                  ) : null}
                </div>
                <p className="text-sm text-[#3C4A42] mb-3">{def.shortDescription}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-[#15803D] flex items-center gap-1.5 mb-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Allowed
                    </p>
                    <ul className="space-y-1 text-[#3C4A42]">
                      {def.allowedHighlights.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-[#B91C1C] flex items-center gap-1.5 mb-1.5">
                      <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                      Strictly Blocked
                    </p>
                    <ul className="space-y-1 text-[#3C4A42]">
                      {def.blockedHighlights.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            );
          })}

          <div className="p-4 rounded-xl border border-[#E4E7E4] bg-white">
            <h3 className="text-sm font-semibold text-[#141B17] mb-1">
              Currently Blocked Allergens &amp; Intolerances
            </h3>
            {activeAllergenNames.length > 0 ? (
              <p className="text-sm text-[#3C4A42]">
                {activeAllergenNames.join(' · ')}
              </p>
            ) : (
              <p className="text-sm text-[#55635B]">
                No extra allergens selected. Toggle any chip in the top profile bar to enforce additional exclusions.
              </p>
            )}
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-[#E4E7E4] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
