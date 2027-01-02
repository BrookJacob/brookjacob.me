import type { FC } from 'react';

interface IconProps {
  className?: string;
}

const base = (className = 'w-4 h-4') => ({
  className,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true as const,
});

export const IconPan: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M18 11V6a2 2 0 0 0-4 0v4" />
    <path d="M14 10V4a2 2 0 0 0-4 0v6" />
    <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
    <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
  </svg>
);

export const IconZoom: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m21 21-4.35-4.35" />
    <path d="M11 8v6M8 11h6" />
  </svg>
);

export const IconEyedropper: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="m14 7 3 3-9.5 9.5H4.5v-3L14 7Z" />
    <path d="m12.5 5.5 6 6" />
    <path d="m16 4 4 4a1.5 1.5 0 0 1-2.1 2.1l-.9-.9" />
  </svg>
);

export const IconBrush: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08" />
    <path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02Z" />
  </svg>
);

export const IconSmudge: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M12 3a3 3 0 0 0-3 3v6.5L6.7 11a2 2 0 1 0-2.4 3.2L9 19a6 6 0 0 0 4.2 2h1.8a5 5 0 0 0 5-5v-4a2 2 0 0 0-4 0v-1a2 2 0 0 0-4 0V6a3 3 0 0 0-3-3Z" />
  </svg>
);

export const IconWaterDrop: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M12 2.7 6.3 10.6a7 7 0 1 0 11.4 0L12 2.7Z" />
    <path d="M9.5 14.5a2.8 2.8 0 0 0 2.8 2.8" />
  </svg>
);

export const IconFill: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z" />
    <path d="m5 2 5 5" />
    <path d="M2 13h15" />
    <path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z" />
  </svg>
);

export const IconLasso: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <ellipse cx="12" cy="10" rx="8" ry="6" />
    <path d="M8 15.5c-.5 1.5-.5 3 .5 4s2.5 1 4 0" />
  </svg>
);

export const IconCarve: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M12 3 3 8l9 5 9-5-9-5Z" />
    <path d="m3 13 9 5 9-5" />
    <path d="m3 18 9 5 9-5" strokeOpacity="0.45" />
  </svg>
);

export const IconRestore: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="m7 21-4.3-4.3a2.4 2.4 0 0 1 0-3.4l9.6-9.6a2.4 2.4 0 0 1 3.4 0l5.6 5.6a2.4 2.4 0 0 1 0 3.4L13 21" />
    <path d="M22 21H7" />
    <path d="m5 11 9 9" />
  </svg>
);

export const IconUndo: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
);

export const IconRedo: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </svg>
);

export const IconReset: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
  </svg>
);

export const IconExpand: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
  </svg>
);

export const IconCollapse: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
  </svg>
);

export const IconExport: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

export const IconMirror: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M12 3v18" strokeDasharray="3 3" />
    <path d="m8 7-5 5 5 5V7Z" />
    <path d="m16 7 5 5-5 5V7Z" />
  </svg>
);

export const IconFit: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3" />
  </svg>
);

export const IconEye: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const IconEyeOff: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
    <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
    <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
    <path d="m2 2 20 20" />
  </svg>
);

export const IconMore: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <circle cx="12" cy="5" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="19" r="1" fill="currentColor" stroke="none" />
  </svg>
);

export const IconCopy: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
    <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
  </svg>
);

export const IconCheck: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

export const IconWarn: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
    <path d="M12 9v4M12 17h.01" />
  </svg>
);

export const IconSliders: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <line x1="4" x2="20" y1="6" y2="6" />
    <circle cx="9" cy="6" r="2" fill="var(--color-bg)" />
    <line x1="4" x2="20" y1="12" y2="12" />
    <circle cx="15" cy="12" r="2" fill="var(--color-bg)" />
    <line x1="4" x2="20" y1="18" y2="18" />
    <circle cx="10" cy="18" r="2" fill="var(--color-bg)" />
  </svg>
);

export const IconClose: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);

export const IconUpload: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);

export const IconPlay: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none" />
  </svg>
);

export const IconPause: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
    <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none" />
  </svg>
);

export const IconStepBack: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <rect x="5" y="5" width="2" height="14" rx="0.5" fill="currentColor" stroke="none" />
    <polygon points="18 5 9 12 18 19 18 5" fill="currentColor" stroke="none" />
  </svg>
);

export const IconStepForward: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <polygon points="6 5 15 12 6 19 6 5" fill="currentColor" stroke="none" />
    <rect x="17" y="5" width="2" height="14" rx="0.5" fill="currentColor" stroke="none" />
  </svg>
);

export const IconGradient: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <line x1="8.5" y1="4.5" x2="8.5" y2="19.5" strokeOpacity="0.45" />
    <line x1="13" y1="4.5" x2="13" y2="19.5" strokeOpacity="0.7" />
    <line x1="17" y1="4.5" x2="17" y2="19.5" />
  </svg>
);

export const IconSwap: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M7 16V4m0 0-3 3m3-3 3 3" />
    <path d="M17 8v12m0 0 3-3m-3 3-3-3" />
  </svg>
);

export const IconPhotos: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <path d="m21 15-4.5-4.5a1.5 1.5 0 0 0-2.12 0L6 19" />
  </svg>
);

export const IconCloudUpload: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M12 13v8" />
    <path d="m8.5 16.5 3.5-3.5 3.5 3.5" />
    <path d="M20 16.58A5 5 0 0 0 18 7h-1.26A8 8 0 1 0 4 15.25" />
  </svg>
);

export const IconExternalLink: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </svg>
);

export const IconCrop: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M6 2v14a2 2 0 0 0 2 2h14" />
    <path d="M18 22V8a2 2 0 0 0-2-2H2" />
  </svg>
);

export const IconRotateCcw: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
  </svg>
);

export const IconRotateCw: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
    <path d="M21 3v5h-5" />
  </svg>
);

export const IconFlipHorizontal: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M12 3v18" strokeDasharray="2.5 2.5" />
    <path d="m8 7-5 5 5 5V7Z" />
    <path d="m16 7 5 5-5 5V7Z" />
  </svg>
);

export const IconFlipVertical: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M3 12h18" strokeDasharray="2.5 2.5" />
    <path d="m7 8 5-5 5 5H7Z" />
    <path d="m7 16 5 5 5-5H7Z" />
  </svg>
);

export const IconChevronDown: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const IconLiftSponge: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <rect x="4" y="9" width="16" height="10" rx="3" />
    <path d="M8 9V6.5a4 4 0 0 1 8 0V9" />
    <circle cx="9" cy="14" r="0.8" fill="currentColor" stroke="none" />
    <circle cx="13" cy="13" r="0.8" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="15.5" r="0.8" fill="currentColor" stroke="none" />
  </svg>
);

export const IconMaskPen: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M12 19 19 12 22 15 15 22 12 19Z" />
    <path d="M18 13 16.5 5.5 2 2 5.5 16.5 13 18 18 13Z" />
    <path d="m2 2 7.586 7.586" />
    <circle cx="11" cy="11" r="2" />
  </svg>
);

export const IconBladeScrape: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="m14.5 3.5 6 6-11 11H3.5v-6l11-11Z" />
    <path d="M12 6 18 12" />
    <path d="M3.5 20.5h17" />
  </svg>
);

export const IconPaletteGrid: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <rect x="3" y="3" width="7" height="7" rx="1.2" />
    <rect x="14" y="3" width="7" height="7" rx="1.2" />
    <rect x="3" y="14" width="7" height="7" rx="1.2" />
    <rect x="14" y="14" width="7" height="7" rx="1.2" />
  </svg>
);

export const IconBookGuide: FC<IconProps> = ({ className }) => (
  <svg {...base(className)}>
    <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
    <path d="M8 7h8M8 11h6" />
  </svg>
);
