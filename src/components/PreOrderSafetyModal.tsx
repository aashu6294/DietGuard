import { useMemo, useState } from 'react';
import { Check, ClipboardCopy, Lock, ShieldAlert, Trash2, X } from 'lucide-react';
import {
  ALLERGEN_OPTIONS,
  DIET_DEFINITIONS,
  type DietaryProfile,
  type SelectedDish,
} from '../types';

interface PreOrderSafetyModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: DietaryProfile;
  selectedDishes: SelectedDish[];
  onRemoveDish: (id: string) => void;
  onClearAll: () => void;
}

export function PreOrderSafetyModal({
  isOpen,
  onClose,
  profile,
  selectedDishes,
  onRemoveDish,
  onClearAll,
}: PreOrderSafetyModalProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [copied, setCopied] = useState(false);

  const groupedByRestaurant = useMemo(() => {
    const map = new Map<string, { address: string; dishes: SelectedDish[] }>();
    for (const dish of selectedDishes) {
      const existing = map.get(dish.restaurantName);
      if (existing) {
        existing.dishes.push(dish);
      } else {
        map.set(dish.restaurantName, {
          address: dish.restaurantAddress,
          dishes: [dish],
        });
      }
    }
    return Array.from(map.entries());
  }, [selectedDishes]);

  const kitchenNoteText = useMemo(() => {
    const dietDef = profile.diet ? DIET_DEFINITIONS[profile.diet] : null;
    const blockedAllergens = [
      ...profile.allergens.map(
        (id) => ALLERGEN_OPTIONS.find((a) => a.id === id)?.label || id,
      ),
      ...(profile.dairyFree ? ['ALL DAIRY (milk, butter, ghee, paneer, cheese, cream, yogurt)'] : []),
      ...profile.customAllergens,
    ];

    const lines: string[] = [
      `DIETARY & ALLERGY KITCHEN CARD (${dietDef ? dietDef.label.toUpperCase() : 'CUSTOM PROFILE'})`,
      '----------------------------------------',
      dietDef
        ? `Diet: ${dietDef.label} — ${dietDef.shortDescription}`
        : 'Diet: Not selected (allergen exclusions only)',
    ];

    if (profile.diet === 'lacto-ovo-vegetarian') {
      lines.push('Dairy & eggs are OK (unless Dairy-Free listed below). Strictly NO meat, poultry, fish/seafood, lard, gelatin, animal broths, or animal-rennet cheeses.');
    } else if (profile.diet === 'lacto-vegetarian') {
      lines.push('Strictly NO meat, poultry, fish/seafood, eggs (no mayo/egg wash), lard, animal broths, or animal-rennet cheeses.');
    } else if (profile.diet === 'swaminarayan') {
      lines.push('Strictly NO meat, fish, eggs, animal broths/rennet, ONION, GARLIC, shallots, leeks, chives (no onion/garlic powder or pastes), or alcohol/wine vinegar.');
    } else if (profile.diet === 'jain') {
      lines.push('Strictly NO meat, fish, eggs, animal broths/rennet, ONION, GARLIC, alliums, alcohol/wine vinegar, ROOT VEGETABLES (no potato, carrot, beet, radish, ginger, turmeric root, potato starch), honey, or figs.');
    }

    if (blockedAllergens.length > 0) {
      lines.push(`ALLERGY ALERT — Strictly NO: ${blockedAllergens.join(', ')}.`);
    }

    if (selectedDishes.length > 0) {
      lines.push('');
      lines.push('SELECTED ORDER & REQUIRED MODIFICATIONS:');
      for (const [restaurant, group] of groupedByRestaurant) {
        lines.push(`• ${restaurant}${group.address ? ` (${group.address})` : ''}`);
        for (const dish of group.dishes) {
          if (dish.modificationNote) {
            lines.push(`  - ${dish.dishName} [MODIFICATION REQUIRED: ${dish.modificationNote}]`);
          } else {
            lines.push(`  - ${dish.dishName} [Verify no hidden restricted ingredients]`);
          }
        }
      }
    }

    lines.push('');
    lines.push('Please use clean utensils/prep surface and confirm before cooking if any ingredient cannot be omitted. Thank you!');
    return lines.join('\n');
  }, [profile, selectedDishes, groupedByRestaurant]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!acknowledged) return;
    try {
      await navigator.clipboard.writeText(kitchenNoteText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = kitchenNoteText;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="safety-gate-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#141B17]/55 backdrop-blur-xs"
    >
      <div className="bg-white border border-[#DCE2DD] rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-xl">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#E4E7E4] flex items-center justify-between gap-4">
          <div>
            <h2 id="safety-gate-title" className="font-serif text-xl font-semibold text-[#141B17]">
              Pre-Order Safety Gate &amp; Kitchen Card
            </h2>
            <p className="text-xs text-[#55635B] mt-0.5">
              Review modifications and acknowledge kitchen cross-contact risks to unlock your copyable server note.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Pre-Order Safety Gate"
            className="p-2 text-[#55635B] hover:text-[#141B17] rounded-lg hover:bg-[#F3F5F3] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Selected Dishes Section */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h3 className="text-sm font-semibold text-[#141B17]">
                Selected Dishes ({selectedDishes.length})
              </h3>
              {selectedDishes.length > 0 ? (
                <button
                  type="button"
                  onClick={onClearAll}
                  className="text-xs font-medium text-[#B91C1C] hover:underline cursor-pointer"
                >
                  Clear all
                </button>
              ) : null}
            </div>

            {selectedDishes.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#FAFBF9] border border-[#E4E7E4] text-xs text-[#4A554E]">
                No dishes selected yet. You can select dishes from any search result, or still acknowledge below to copy your general{' '}
                <span className="font-semibold text-[#141B17]">
                  {profile.diet ? DIET_DEFINITIONS[profile.diet].label : 'Custom Allergen'}
                </span>{' '}
                Kitchen Card.
              </div>
            ) : (
              <div className="space-y-3">
                {groupedByRestaurant.map(([restaurantName, group]) => (
                  <div
                    key={restaurantName}
                    className="rounded-xl border border-[#DCE2DD] bg-[#FAFBF9] overflow-hidden"
                  >
                    <div className="px-4 py-2.5 bg-[#F1F4F1] border-b border-[#E0E6E1]">
                      <p className="text-xs font-semibold text-[#141B17]">
                        {restaurantName}
                      </p>
                      <p className="text-[11px] text-[#55635B]">{group.address}</p>
                    </div>
                    <ul className="divide-y divide-[#E8ECE8]">
                      {group.dishes.map((dish) => (
                        <li key={dish.id} className="px-4 py-3 flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <p className="text-sm font-semibold text-[#141B17]">
                              {dish.dishName}
                            </p>
                            {dish.modificationNote ? (
                              <p className="text-xs text-[#78350F] bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1.5 rounded-md">
                                Required modification: <strong className="font-bold">{dish.modificationNote}</strong>
                              </p>
                            ) : (
                              <p className="text-xs text-[#15803D]">
                                Safe as prepared — verbally confirm no hidden restricted ingredients.
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onRemoveDish(dish.id)}
                            aria-label={`Remove ${dish.dishName}`}
                            className="p-1.5 text-[#78857D] hover:text-[#B91C1C] rounded-md hover:bg-white cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Mandatory Safety Acknowledgment Gate */}
          <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] space-y-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-xs text-[#78350F] space-y-1">
                <p className="font-semibold text-sm text-[#92400E]">
                  Mandatory Pre-Order Kitchen Safety Check
                </p>
                <p>
                  Restaurants may share deep fryers, grills, woks, or prep surfaces across dishes, and ingredient suppliers or recipes can change without updating online menus.
                </p>
              </div>
            </div>

            <label className="flex items-start gap-3 pt-2 border-t border-[#FDE68A] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#B45309] accent-[#14532D] cursor-pointer shrink-0"
              />
              <span className="text-xs font-semibold text-[#141B17] leading-relaxed">
                I acknowledge the risk of shared fryers, shared prep surfaces, and potential recipe changes, and I will confirm all dietary and allergen requirements directly with the restaurant before ordering.
              </span>
            </label>
          </div>

          {/* Unlocked Final Kitchen Summary */}
          {acknowledged ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#14532D]">
                  Ready-to-Send Kitchen &amp; Delivery Note
                </h3>
                <span className="text-xs text-[#55635B]">
                  Show server or paste into delivery instructions
                </span>
              </div>
              <pre className="p-4 rounded-xl bg-[#F4F7F4] border border-[#DCE2DD] text-xs font-mono text-[#141B17] whitespace-pre-wrap leading-relaxed">
                {kitchenNoteText}
              </pre>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-[#F4F5F4] border border-[#E4E7E4] flex items-center gap-2.5 text-xs text-[#55635B]">
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Check the mandatory safety acknowledgment above to unlock your final summary and &ldquo;Copy Kitchen Note&rdquo; button.
              </span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-[#E4E7E4] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-[#3C4A42] hover:text-[#141B17] rounded-lg hover:bg-[#F3F5F3] cursor-pointer"
          >
            Back to Results
          </button>

          <button
            type="button"
            onClick={handleCopy}
            disabled={!acknowledged}
            className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              acknowledged
                ? 'bg-[#14532D] hover:bg-[#114224] text-white'
                : 'bg-[#E4E7E4] text-[#78857D] cursor-not-allowed'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>Copied Kitchen Note</span>
              </>
            ) : (
              <>
                <ClipboardCopy className="w-4 h-4" aria-hidden="true" />
                <span>Copy Kitchen Note</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
