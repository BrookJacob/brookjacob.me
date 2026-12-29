/**
 * @file src/components/ContactFormModal.tsx
 * @description Multi-Subdomain Contact Form & Accessible Radix Dialog Modal Component.
 *
 * Submits contact messages to Firebase Firestore via the `submitContactForm` Cloud Function.
 * Auto-detects active subdomain ('print', 'dev', 'main') or accepts explicit `sourceSubdomain` prop.
 * Uses `@radix-ui/react-dialog` for modal mode (focus trapping, Esc & backdrop dismiss,
 * focus restoration, and `aria-labelledby`/`aria-describedby` wiring).
 */

import React, { useEffect, useId, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { submitContactMessage } from '../lib/contact';
import { RecaptchaNotice } from './RecaptchaNotice';

export interface ContactFormModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  sourceSubdomain?: string;
  triggerButtonText?: string;
  triggerButtonClassName?: string;
  isEmbedded?: boolean;
  initialMessage?: string;
  printName?: string;
  printUrl?: string;
}

/**
 * Determines current subdomain prefix ('print', 'dev', 'main') based on window hostname.
 */
function detectSubdomain(): string {
  if (typeof window === 'undefined') return 'main';
  const hostname = window.location.hostname.toLowerCase();
  if (hostname.includes('printmaker') || hostname.includes('prints.')) return 'print';
  if (hostname.includes('developer') || hostname.includes('code.')) return 'dev';
  return 'main';
}

function getFormDescription(subdomain: string): string {
  if (subdomain === 'print' || subdomain === 'bio') {
    return 'Have a question about available print editions, purchasing a piece, or custom commissions? Send a message below.';
  }
  if (subdomain === 'dev') {
    return 'Have a question about software engineering projects, web development, or working together? Send a message below.';
  }
  return 'Have a question about print editions, custom commissions, or software engineering projects? Send a message below.';
}

const INPUT_CLS =
  'w-full min-h-[42px] px-3.5 py-2.5 rounded-lg bg-paper-bg dark:bg-carbon-bg border border-paper-border dark:border-carbon-border text-paper-text dark:text-carbon-text text-base sm:text-sm font-sans focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent transition-all';

export const ContactFormModal: React.FC<ContactFormModalProps> = ({
  isOpen: externalIsOpen,
  onClose: externalOnClose,
  sourceSubdomain: customSubdomain,
  triggerButtonText = 'Contact Studio',
  triggerButtonClassName = '',
  isEmbedded = false,
  initialMessage = '',
  printName: initialPrintName = '',
  printUrl: initialPrintUrl = '',
}) => {
  const fieldPrefix = useId();
  const [internalIsOpen, setInternalIsOpen] = useState<boolean>(false);
  const [name, setName] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [printName, setPrintName] = useState<string>(initialPrintName);
  const [message, setMessage] = useState<string>(initialMessage);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState<boolean>(false);

  useEffect(() => {
    setPrintName(initialPrintName);
  }, [initialPrintName]);

  useEffect(() => {
    setMessage(initialMessage);
  }, [initialMessage]);

  const isControlled = externalIsOpen !== undefined;
  const isModalOpen = isControlled ? externalIsOpen : internalIsOpen;

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      if (externalOnClose) {
        externalOnClose();
      } else {
        setInternalIsOpen(false);
      }
    } else if (!isControlled) {
      setInternalIsOpen(true);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!name.trim() || !email.trim() || !message.trim()) {
      setStatusMessage('Please complete all required form fields.');
      setIsSuccess(false);
      return;
    }

    setIsSubmitting(true);
    setStatusMessage(null);

    const subdomain = customSubdomain || detectSubdomain();
    const result = await submitContactMessage(subdomain, name, email, message, {
      printName: printName || undefined,
      printUrl: initialPrintUrl || undefined,
    });

    setIsSubmitting(false);
    setStatusMessage(result.message);
    setIsSuccess(result.success);

    if (result.success) {
      setName('');
      setEmail('');
      setMessage(initialMessage);
      setPrintName(initialPrintName);
    }
  };

  const activeSubdomain = customSubdomain || detectSubdomain();
  const showPrintFields = activeSubdomain === 'print' || Boolean(initialPrintName || initialPrintUrl);
  const descriptionText = getFormDescription(activeSubdomain);

  const nameId = `${fieldPrefix}-name`;
  const emailId = `${fieldPrefix}-email`;
  const printNameId = `${fieldPrefix}-print`;
  const messageId = `${fieldPrefix}-message`;

  const renderFormFields = () => (
    <>
      {statusMessage && (
        <div
          role={isSuccess ? 'status' : 'alert'}
          aria-live={isSuccess ? 'polite' : 'assertive'}
          className={`mb-4 p-3 rounded-lg text-xs font-mono border ${
            isSuccess
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-400'
          }`}
        >
          {statusMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor={nameId}
            className="block text-xs font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted mb-1.5 font-medium"
          >
            Your Name <span aria-hidden="true">*</span>
          </label>
          <input
            id={nameId}
            name="name"
            type="text"
            required
            autoComplete="name"
            enterKeyHint="next"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Jacob Brook"
            className={INPUT_CLS}
          />
        </div>

        <div>
          <label
            htmlFor={emailId}
            className="block text-xs font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted mb-1.5 font-medium"
          >
            Email Address <span aria-hidden="true">*</span>
          </label>
          <input
            id={emailId}
            name="email"
            type="email"
            required
            autoComplete="email"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="next"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="jacob@brookjacob.studio"
            className={INPUT_CLS}
          />
        </div>

        {showPrintFields && (
          <div>
            <label
              htmlFor={printNameId}
              className="block text-xs font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted mb-1.5 font-medium"
            >
              Print Name
            </label>
            <input
              id={printNameId}
              name="printName"
              type="text"
              enterKeyHint="next"
              value={printName}
              onChange={(e) => setPrintName(e.target.value)}
              placeholder="Optional print title"
              className={INPUT_CLS}
            />
          </div>
        )}

        <div>
          <label
            htmlFor={messageId}
            className="block text-xs font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted mb-1.5 font-medium"
          >
            Message <span aria-hidden="true">*</span>
          </label>
          <textarea
            id={messageId}
            name="message"
            required
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write your message or inquiry here..."
            className={`${INPUT_CLS} resize-y`}
          />
        </div>

        <div className="pt-2 flex justify-end gap-3">
          {!isEmbedded && (
            <Dialog.Close asChild>
              <button
                type="button"
                className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-mono font-medium text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
              >
                Cancel
              </button>
            </Dialog.Close>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-[40px] px-6 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white font-mono text-xs font-semibold tracking-wide hover:opacity-90 active:scale-95 disabled:opacity-50 transition-all flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
          >
            {isSubmitting ? (
              <>
                <span
                  aria-hidden="true"
                  className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"
                />
                <span>Sending...</span>
              </>
            ) : (
              <span>Submit Message</span>
            )}
          </button>
        </div>

        <RecaptchaNotice className="pt-1" />
      </form>
    </>
  );

  if (isEmbedded) {
    return (
      <div className="p-6 sm:p-8 rounded-xl bg-paper-bg dark:bg-carbon-bg border border-paper-border dark:border-carbon-border shadow-sm">
        <div className="w-full">
          <div className="mb-6">
            <span className="text-[10px] font-mono uppercase tracking-widest font-semibold text-paper-accent dark:text-carbon-accent">
              Direct Inquiry
            </span>
            <h3 className="font-serif text-2xl font-bold text-paper-text dark:text-carbon-text mt-1">
              Send a Message
            </h3>
            <p className="text-xs text-paper-muted dark:text-carbon-muted mt-1 font-serif">
              {descriptionText}
            </p>
          </div>
          {renderFormFields()}
        </div>
      </div>
    );
  }

  return (
    <Dialog.Root open={isModalOpen} onOpenChange={handleOpenChange}>
      {/* Trigger Button (only rendered when not externally controlled) */}
      {!isControlled && (
        <Dialog.Trigger asChild>
          <button
            type="button"
            className={
              triggerButtonClassName ||
              'px-4 py-2 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white font-mono text-xs font-medium hover:opacity-90 transition-all shadow-sm cursor-pointer'
            }
          >
            {triggerButtonText}
          </button>
        </Dialog.Trigger>
      )}

      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[120] w-[min(32rem,calc(100vw-2rem))] max-h-[90dvh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain p-6 sm:p-8 rounded-2xl bg-paper-bg dark:bg-carbon-bg border border-paper-border dark:border-carbon-border text-paper-text dark:text-carbon-text shadow-2xl focus:outline-none">
          <Dialog.Close asChild>
            <button
              type="button"
              className="absolute top-4 right-4 min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/30 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
              aria-label="Close contact dialog"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </Dialog.Close>

          <div className="mb-6 pr-8">
            <span className="text-[10px] font-mono uppercase tracking-widest font-semibold text-paper-accent dark:text-carbon-accent">
              Direct Inquiry
            </span>
            <Dialog.Title className="font-serif text-2xl font-bold text-paper-text dark:text-carbon-text mt-1 m-0">
              Send a Message
            </Dialog.Title>
            <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-1 mb-0 font-serif">
              {descriptionText}
            </Dialog.Description>
          </div>

          {renderFormFields()}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default ContactFormModal;
