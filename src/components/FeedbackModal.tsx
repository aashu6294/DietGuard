import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lightbulb,
  MessageSquare,
  MessageSquarePlus,
  Send,
  X,
} from 'lucide-react';
import { submitUserFeedback } from '../lib/feedback';
import type {
  FeedbackCategory,
  FeedbackContextPayload,
  FeedbackEntryPoint,
} from '../types';

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  entryPoint: FeedbackEntryPoint;
  initialContext: FeedbackContextPayload | null;
  googleUserEmail: string | null;
}

const CATEGORIES: {
  id: FeedbackCategory;
  label: string;
  shortHint: string;
  placeholder: string;
  icon: typeof AlertTriangle;
}[] = [
  {
    id: 'ingredient-issue',
    label: 'Wrong Ingredient / Menu Info',
    shortHint: 'Flag a dish or tweak',
    placeholder:
      'Tell us which dish or restaurant had an ingredient, allergen, or menu detail we should update…',
    icon: AlertTriangle,
  },
  {
    id: 'feature-idea',
    label: 'Feature Idea',
    shortHint: 'Suggest an improvement',
    placeholder:
      'What feature, diet rule, or city coverage would make DietGuard more useful for you?',
    icon: Lightbulb,
  },
  {
    id: 'general',
    label: 'General Feedback',
    shortHint: 'Share your thoughts',
    placeholder: 'What worked well, or what could we make smoother?',
    icon: MessageSquare,
  },
];

export function FeedbackModal({
  isOpen,
  onClose,
  entryPoint,
  initialContext,
  googleUserEmail,
}: FeedbackModalProps) {
  const [category, setCategory] = useState<FeedbackCategory>('general');
  const [message, setMessage] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [attachContext, setAttachContext] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setCategory(
      entryPoint === 'results' && initialContext
        ? 'ingredient-issue'
        : 'general',
    );
    setMessage('');
    setContactEmail(googleUserEmail || '');
    setAttachContext(Boolean(initialContext));
    setIsSubmitting(false);
    setErrorMsg(null);
    setSubmitted(false);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, entryPoint, initialContext, googleUserEmail, onClose]);

  if (!isOpen) return null;

  const activeCategoryDef =
    CATEGORIES.find((c) => c.id === category) || CATEGORIES[2];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) {
      setErrorMsg('Please write a short note before sending.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      await submitUserFeedback({
        category,
        message: trimmed,
        entryPoint,
        contactEmail: contactEmail.trim() || undefined,
        contextSummary:
          attachContext && initialContext?.summary
            ? initialContext.summary
            : undefined,
        contextMode:
          attachContext && initialContext?.mode
            ? initialContext.mode
            : undefined,
        contextDiet:
          attachContext && initialContext?.diet
            ? initialContext.diet
            : undefined,
      });
      setSubmitted(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not send feedback right now. Please try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#141B17]/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-lg rounded-2xl border border-[#DCE2DD] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E4E7E4] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#F3F8F4] border border-[#B8D4BE] flex items-center justify-center shrink-0">
              <MessageSquarePlus
                className="w-5 h-5 text-[#14532D]"
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0">
              <h2
                id="feedback-modal-title"
                className="font-serif text-lg sm:text-xl font-semibold text-[#141B17]"
              >
                Share Feedback
              </h2>
              <p className="text-xs text-[#55635B]">
                Takes 10 seconds — goes straight to the DietGuard team.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close feedback form"
            className="p-2 text-[#55635B] hover:text-[#141B17] hover:bg-[#F3F5F3] rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        {submitted ? (
          <div className="p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex items-center justify-center mx-auto">
              <CheckCircle2
                className="w-6 h-6 text-[#15803D]"
                aria-hidden="true"
              />
            </div>
            <div className="space-y-1.5">
              <h3 className="font-serif text-lg font-semibold text-[#141B17]">
                Thanks for sharing your note
              </h3>
              <p className="text-sm text-[#4A554E] max-w-sm mx-auto">
                Your feedback has been saved and helps keep menus accurate and dining safer for everyone.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
            {/* Auto-attached Search Context Strip */}
            {attachContext && initialContext?.summary ? (
              <div className="px-3.5 py-2.5 rounded-lg bg-[#F3F8F4] border border-[#CFE2D3] flex items-start justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <span className="font-semibold text-[#14532D]">
                    Attached search context:{' '}
                  </span>
                  <span className="text-[#3C4A42] break-words">
                    {initialContext.summary}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setAttachContext(false)}
                  className="text-[11px] font-medium text-[#55635B] hover:text-[#141B17] underline underline-offset-2 shrink-0 cursor-pointer"
                >
                  Remove
                </button>
              </div>
            ) : null}

            {/* 3 Category Buttons */}
            <div>
              <label className="block text-xs font-semibold text-[#3C4A42] mb-2">
                What is this about?
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {CATEGORIES.map((item) => {
                  const Icon = item.icon;
                  const active = category === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCategory(item.id)}
                      aria-pressed={active}
                      className={`text-left p-2.5 rounded-lg border transition-all cursor-pointer flex sm:flex-col items-center sm:items-start gap-2.5 sm:gap-1.5 ${
                        active
                          ? 'bg-[#F3F8F4] border-[#14532D] ring-1 ring-[#14532D]/20'
                          : 'bg-[#FAFBF9] border-[#D4DCD5] hover:bg-white hover:border-[#8AB496]'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active ? 'text-[#14532D]' : 'text-[#55635B]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span
                          className={`block text-xs font-semibold leading-snug ${
                            active ? 'text-[#14532D]' : 'text-[#141B17]'
                          }`}
                        >
                          {item.label}
                        </span>
                        <span className="block text-[11px] text-[#55635B] leading-tight mt-0.5">
                          {item.shortHint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Free-text Feedback */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="feedback-message-input"
                  className="text-xs font-semibold text-[#3C4A42]"
                >
                  Your feedback
                </label>
                <span className="text-[11px] text-[#78857D] tabular-nums">
                  {message.length}/1500
                </span>
              </div>
              <textarea
                id="feedback-message-input"
                rows={4}
                maxLength={1500}
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder={activeCategoryDef.placeholder}
                required
                className="w-full px-3.5 py-2.5 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D] resize-y"
              />
            </div>

            {/* Optional Contact Email */}
            <div>
              <label
                htmlFor="feedback-email-input"
                className="block text-xs font-semibold text-[#3C4A42] mb-1.5"
              >
                Email{' '}
                <span className="font-normal text-[#78857D]">
                  (Optional — only if you&apos;d like a follow-up)
                </span>
              </label>
              <input
                id="feedback-email-input"
                type="email"
                maxLength={200}
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3.5 py-2 text-sm bg-[#FAFBF9] border border-[#D4DCD5] rounded-lg text-[#141B17] placeholder:text-[#78857D] focus:bg-white focus:outline-none focus:border-[#14532D]"
              />
            </div>

            {errorMsg ? (
              <div
                role="alert"
                className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]"
              >
                {errorMsg}
              </div>
            ) : null}

            <div className="pt-1 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="px-4 py-2 text-xs sm:text-sm font-medium text-[#3C4A42] bg-white border border-[#D4DCD5] hover:border-[#9AA89F] rounded-lg cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !message.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isSubmitting ? 'Sending…' : 'Send Feedback'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
