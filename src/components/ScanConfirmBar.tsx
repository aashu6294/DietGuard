import { useState, type FormEvent } from 'react';
import { CheckCircle2, Database, Loader2, MapPin, Store, X } from 'lucide-react';
import type { LatLngPoint, SelectedBranch } from '../types';

export interface PendingScanConfirmation {
  detectedRestaurantName: string;
  detectedAddress: string;
  detectedCuisine: string;
  confidence: 'high' | 'medium' | 'low';
  extractedDishCount: number;
  initialBranch: SelectedBranch | null;
}

interface ScanConfirmBarProps {
  pending: PendingScanConfirmation;
  defaultCity: string;
  biasLatLng?: LatLngPoint;
  isSaving: boolean;
  saveFeedback: string | null;
  onConfirmAndSave: (confirmed: {
    restaurantName: string;
    addressOrCity: string;
    branch: SelectedBranch | null;
  }) => void;
  onDismissPrivate: () => void;
  renderRestaurantPicker: (props: {
    value: string;
    onChangeValue: (val: string) => void;
    biasLatLng?: LatLngPoint;
    selectedBranch: SelectedBranch | null;
    onSelectBranch: (branch: SelectedBranch | null) => void;
    placeholder: string;
  }) => React.ReactNode;
}

export function ScanConfirmBar({
  pending,
  defaultCity,
  biasLatLng,
  isSaving,
  saveFeedback,
  onConfirmAndSave,
  onDismissPrivate,
  renderRestaurantPicker,
}: ScanConfirmBarProps) {
  const [nameInput, setNameInput] = useState(
    pending.initialBranch?.name || pending.detectedRestaurantName || '',
  );
  const [branch, setBranch] = useState<SelectedBranch | null>(pending.initialBranch);
  const [areaInput, setAreaInput] = useState(
    pending.initialBranch?.formattedAddress ||
      pending.detectedAddress ||
      defaultCity ||
      '',
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const finalName = (branch?.name || nameInput).trim();
    const finalArea = (branch?.formattedAddress || areaInput).trim();
    if (!finalName) {
      setValidationError(
        'Please enter or pick the restaurant name so future diners find the right menu.',
      );
      return;
    }
    if (!finalArea) {
      setValidationError(
        'Please include the city or address so similarly named restaurants do not collide.',
      );
      return;
    }
    setValidationError(null);
    onConfirmAndSave({
      restaurantName: finalName,
      addressOrCity: finalArea,
      branch,
    });
  };

  if (saveFeedback) {
    return (
      <div
        role="status"
        className="p-4 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex items-center justify-between gap-3 text-xs sm:text-sm text-[#14532D]"
      >
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="font-medium">{saveFeedback}</span>
        </div>
        <button
          type="button"
          onClick={onDismissPrivate}
          aria-label="Dismiss confirmation notice"
          className="p-1 text-[#14532D]/70 hover:text-[#14532D] cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    );
  }

  const hasDetectedName = Boolean(pending.detectedRestaurantName.trim());

  return (
    <section
      aria-label="Confirm scanned restaurant details"
      className="bg-[#F3F8F4] border border-[#B8D4BE] rounded-xl p-4 sm:p-5 space-y-3.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#14532D] text-white flex items-center justify-center shrink-0 mt-0.5">
            <Database className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[#141B17]">
              {hasDetectedName
                ? `Confirm restaurant to share this ${pending.extractedDishCount}-dish menu`
                : `Which restaurant is this ${pending.extractedDishCount}-dish menu from?`}
            </h3>
            <p className="text-xs text-[#3C4A42] mt-0.5 leading-relaxed">
              {hasDetectedName
                ? 'We read this name from the menu—confirm the branch below to save or merge it into the shared database so future diners get instant results.'
                : 'The restaurant name was not clearly printed on the page. Confirm it below to save to the shared database, or keep these results private.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onDismissPrivate}
          title="Keep results private without saving to shared database"
          aria-label="Keep results private"
          className="p-1 text-[#55635B] hover:text-[#141B17] rounded-md cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5 space-y-1">
          <label className="block text-[11px] font-semibold text-[#3C4A42]">
            Restaurant Name
          </label>
          {renderRestaurantPicker({
            value: nameInput,
            onChangeValue: (val) => {
              setNameInput(val);
              if (branch) setBranch(null);
              setValidationError(null);
            },
            biasLatLng,
            selectedBranch: branch,
            onSelectBranch: (picked) => {
              setBranch(picked);
              if (picked) {
                setNameInput(picked.name);
                if (picked.formattedAddress) {
                  setAreaInput(picked.formattedAddress);
                }
                setValidationError(null);
              }
            },
            placeholder: 'Type or pick exact restaurant branch...',
          })}
        </div>

        <div className="md:col-span-4 space-y-1">
          <label
            htmlFor="scan-confirm-area"
            className="block text-[11px] font-semibold text-[#3C4A42]"
          >
            City or Street Address
          </label>
          <div className="relative">
            <MapPin
              className="w-4 h-4 text-[#78857D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="scan-confirm-area"
              type="text"
              value={areaInput}
              onChange={(e) => {
                setAreaInput(e.target.value);
                setValidationError(null);
              }}
              placeholder="e.g., San Jose, CA or full address"
              className="w-full pl-9 pr-3 py-2.5 text-sm bg-white border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:outline-none focus:border-[#14532D]"
            />
          </div>
        </div>

        <div className="md:col-span-3 flex items-end gap-2">
          <button
            type="submit"
            disabled={isSaving}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-lg whitespace-nowrap cursor-pointer transition-colors"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Store className="w-4 h-4" aria-hidden="true" />
                <span>Confirm &amp; Save</span>
              </>
            )}
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={onDismissPrivate}
            className="px-3 py-2.5 text-xs font-medium text-[#3C4A42] bg-white border border-[#D4DCD5] hover:border-[#14532D] rounded-lg whitespace-nowrap cursor-pointer transition-colors"
          >
            Keep Private
          </button>
        </div>
      </form>

      {validationError ? (
        <p role="alert" className="text-xs font-medium text-[#991B1B]">
          {validationError}
        </p>
      ) : null}
    </section>
  );
}
