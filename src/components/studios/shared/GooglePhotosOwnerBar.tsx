/**
 * GooglePhotosOwnerBar
 *
 * Discreet owner-only status & sign-in pill mounted in StudioSwitcher.
 * Renders `null` for all public visitors until unlocked via `?owner=1`
 * or `Ctrl/Cmd+Shift+Alt+P` (or an existing verified owner session).
 */
import type { FC } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useGooglePhotosOwner } from '../../../hooks/useGooglePhotosOwner';
import { IconClose, IconPhotos } from './StudioIcons';

export const GooglePhotosOwnerBar: FC = () => {
  const owner = useGooglePhotosOwner();

  if (!owner.isOwnerUiVisible) {
    return null;
  }

  if (!owner.isSignedIn || !owner.isVerifiedOwner) {
    return (
      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={owner.isBusy}
          onClick={() => void owner.connect(false).catch(() => {})}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-[11px] font-semibold hover:bg-blue-500/20 disabled:opacity-50 cursor-pointer transition-colors"
        >
          <IconPhotos className="w-3.5 h-3.5 shrink-0" />
          <span>{owner.isBusy ? 'Connecting…' : 'Connect Google Photos'}</span>
        </button>
        <button
          type="button"
          onClick={() => void owner.disconnectAndHide()}
          aria-label="Hide owner Google Photos controls"
          title="Hide owner controls"
          className="w-6 h-6 inline-flex items-center justify-center rounded-md text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/30 cursor-pointer"
        >
          <IconClose className="w-3.5 h-3.5" />
        </button>
        {owner.error && (
          <span
            role="alert"
            className="text-[11px] text-red-600 dark:text-red-400 max-w-[220px] truncate"
            title={owner.error}
          >
            {owner.error}
          </span>
        )}
      </div>
    );
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold hover:bg-emerald-500/20 cursor-pointer transition-colors"
          title={`Google Photos connected as ${owner.userEmail ?? 'owner'}`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              owner.hasActiveToken ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
            aria-hidden="true"
          />
          <IconPhotos className="w-3.5 h-3.5 shrink-0" />
          <span>{owner.hasActiveToken ? 'Photos Ready' : 'Photos (Re-auth on use)'}</span>
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="z-[110] min-w-[220px] rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg p-1.5 text-xs text-paper-text dark:text-carbon-text shadow-xl"
        >
          <div className="px-2.5 py-1.5 border-b border-paper-border/60 dark:border-carbon-border/60 mb-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted">
              Owner Session
            </div>
            <div className="font-mono text-[11px] truncate mt-0.5">{owner.userEmail}</div>
          </div>

          <DropdownMenu.Item
            onSelect={() => void owner.connect(true).catch(() => {})}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg outline-none cursor-pointer hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 focus:bg-paper-border/25 dark:focus:bg-carbon-border/25"
          >
            Refresh Google Photos Token
          </DropdownMenu.Item>

          <DropdownMenu.Item
            onSelect={() => void owner.disconnectAndHide()}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-red-600 dark:text-red-400 outline-none cursor-pointer hover:bg-red-500/10 focus:bg-red-500/10"
          >
            Sign Out &amp; Hide Controls
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
};
