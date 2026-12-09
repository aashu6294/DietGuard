import { useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';

interface SafetyAcknowledgmentModalProps {
  isOpen: boolean;
  onCancel: () => void;
  onAcknowledge: () => void;
}

export function SafetyAcknowledgmentModal({
  isOpen,
  onCancel,
  onAcknowledge,
}: SafetyAcknowledgmentModalProps) {
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setChecked(false);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#141B17]/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="safety-ack-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="bg-white w-full max-w-lg rounded-2xl border border-[#DCE2DD] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-[#FFFBEB] border-b border-[#FDE68A] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-white border border-[#FDE68A] flex items-center justify-center shrink-0 mt-0.5">
              <ShieldAlert className="w-5 h-5 text-[#B45309]" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="safety-ack-title"
                className="font-serif text-lg sm:text-xl font-semibold text-[#141B17]"
              >
                Quick Kitchen Safety Check
              </h2>
              <p className="text-xs text-[#78350F] mt-0.5">
                One-time acknowledgment before viewing menu results
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Close safety check"
            className="p-1.5 text-[#78350F] hover:text-[#141B17] hover:bg-[#FEF3C7] rounded-lg cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4">
          <p className="text-sm text-[#3C4A42] leading-relaxed">
            DietGuard screens publicly available restaurant menus to help you find safe and modifiable options faster—but it cannot see inside a live kitchen.
          </p>

          <ul className="space-y-2 text-xs text-[#4A554E] bg-[#FAFBF9] border border-[#E4E7E4] rounded-xl p-4 list-disc pl-8">
            <li>
              <strong className="font-semibold text-[#141B17]">Shared equipment:</strong> Restaurants often share deep fryers, grills, woks, and prep surfaces across vegetarian and non-vegetarian items.
            </li>
            <li>
              <strong className="font-semibold text-[#141B17]">Recipe &amp; supplier changes:</strong> Sauces, cheeses (rennet), stocks, and spice blends can change without updating online menus.
            </li>
            <li>
              <strong className="font-semibold text-[#141B17]">Final confirmation:</strong> Always double-check dietary and allergen restrictions directly with your server before ordering.
            </li>
          </ul>

          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#B45309] accent-[#14532D] cursor-pointer shrink-0"
            />
            <span className="text-xs font-semibold text-[#141B17] leading-relaxed">
              I understand that menus are a guide only, and I will confirm ingredients, modifications, and shared-kitchen risks directly with the restaurant before ordering.
            </span>
          </label>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-xs sm:text-sm font-medium text-[#4A554E] hover:text-[#141B17] hover:bg-[#F3F5F3] rounded-lg cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!checked}
              onClick={onAcknowledge}
              className={`px-5 py-2.5 text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap ${
                checked
                  ? 'bg-[#14532D] hover:bg-[#114224] text-white cursor-pointer'
                  : 'bg-[#E4E7E4] text-[#78857D] cursor-not-allowed'
              }`}
            >
              I Understand — View Results
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
