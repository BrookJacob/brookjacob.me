/**
 * StudioPwaStatus Component
 *
 * Registers `/studios-sw.js` on interactive studio pages and renders lightweight
 * status pills for:
 *   - Offline Mode / Offline Ready indicator
 *   - Install App button when `beforeinstallprompt` fires (outside standalone mode)
 *   - Update Ready · Reload toast/button when a newer precached SW is waiting
 */
import { useEffect, useState, type FC } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export const StudioPwaStatus: FC = () => {
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [offlineReady, setOfflineReady] = useState<boolean>(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    setIsOffline(!navigator.onLine);
    const standaloneQuery = window.matchMedia?.('(display-mode: standalone)');
    const navStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsStandalone(Boolean(standaloneQuery?.matches || navStandalone));

    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    let refreshing = false;
    const handleControllerChange = () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

      navigator.serviceWorker
        .register('/studios-sw.js', { scope: '/' })
        .then((reg) => {
          if (reg.active && navigator.serviceWorker.controller) {
            setOfflineReady(true);
          }
          if (reg.waiting && navigator.serviceWorker.controller) {
            setWaitingWorker(reg.waiting);
          }

          reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed') {
                if (navigator.serviceWorker.controller) {
                  setWaitingWorker(installing);
                } else {
                  setOfflineReady(true);
                }
              }
            });
          });
        })
        .catch(() => {
          // Non-fatal in unsupported / private / non-HTTPS contexts
        });
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      }
    };
  }, []);

  const handleInstall = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
    } finally {
      setInstallPrompt(null);
    }
  };

  const handleApplyUpdate = () => {
    if (!waitingWorker) return;
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  };

  if (!isOffline && !offlineReady && !waitingWorker && !installPrompt) {
    return null;
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5" role="status" aria-live="polite">
      {isOffline ? (
        <span
          title="Running locally without an internet connection. Cloud photo import/export is paused."
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-amber-500/40 bg-amber-500/10 text-[10px] font-mono font-semibold text-amber-800 dark:text-amber-300"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-hidden="true" />
          <span>Offline Mode</span>
        </span>
      ) : offlineReady ? (
        <span
          title="Studios and workers are cached locally for offline use."
          className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-[10px] font-mono text-emerald-700 dark:text-emerald-300"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          <span>Offline Ready</span>
        </span>
      ) : null}

      {installPrompt && !isStandalone && (
        <button
          type="button"
          onClick={() => void handleInstall()}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:border-blue-500/50 text-[10px] font-mono font-semibold text-paper-text dark:text-carbon-text cursor-pointer transition-colors"
        >
          <span>Install App</span>
        </button>
      )}

      {waitingWorker && (
        <button
          type="button"
          onClick={handleApplyUpdate}
          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border border-blue-500/50 bg-blue-600 text-white text-[10px] font-mono font-semibold hover:bg-blue-700 cursor-pointer shadow-xs transition-colors"
        >
          <span>Update ready · Reload</span>
        </button>
      )}
    </div>
  );
};
