import React, { useState } from 'react';
import { AlertTriangle, FileSpreadsheet, X, Check } from 'lucide-react';
import { PendingConfirmation } from '../types';

interface ConfirmationModalProps {
  pending: PendingConfirmation | null;
  onCancel: () => void;
}

export const ConfirmationModal: React.FC<ConfirmationModalProps> = ({
  pending,
  onCancel,
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!pending) return null;

  const handleConfirm = async () => {
    setIsSubmitting(true);
    try {
      await pending.onConfirm();
      onCancel();
    } finally {
      setIsSubmitting(false);
    }
  };

  const isDanger = pending.variant === 'danger';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="bg-white dark:bg-[#1B1E26] border border-[#E2E6ED] dark:border-white/10 rounded-[28px] max-w-md w-full p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                isDanger
                  ? 'bg-[#FFDAD6] text-[#BA1A1A]'
                  : 'bg-[#E8F8EE] text-[#006E2F]'
              }`}
            >
              {isDanger ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <FileSpreadsheet className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3
                id="confirm-modal-title"
                className="text-base font-bold text-[#191C1F] dark:text-white"
              >
                {pending.title}
              </h3>
              <p className="text-xs text-[#76777C] dark:text-[#8A90A2]">
                Target Sheet Tab: {pending.targetTab}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="p-1.5 rounded-full text-[#76777C] hover:text-[#191C1F] dark:hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="mt-4 text-sm text-[#46464B] dark:text-gray-300 leading-relaxed">
          {pending.description}
        </p>

        <div className="mt-4 bg-[#F2F4F8] dark:bg-[#151821] rounded-2xl p-3.5 text-xs font-mono-tabular text-[#191C1F] dark:text-gray-200 border border-[#E2E6ED] dark:border-white/5">
          {pending.affectedSummary}
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="px-4 py-2.5 rounded-full text-xs font-semibold text-[#46464B] dark:text-gray-300 bg-[#ECEEF2] dark:bg-white/10 hover:bg-[#E0E2E6] transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isSubmitting}
            className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold text-white transition-colors whitespace-nowrap ${
              isDanger
                ? 'bg-[#BA1A1A] hover:bg-[#93000A]'
                : 'bg-[#151821] dark:bg-[#22C55E] dark:text-[#151821] hover:opacity-90'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            <span>{isSubmitting ? 'Syncing Sheet...' : pending.confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
