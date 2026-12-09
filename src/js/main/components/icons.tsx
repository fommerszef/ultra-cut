import type { ReactNode, SVGProps } from "react";

/**
 * Hand-drawn 16×16 line icons. They use currentColor, so they follow the text
 * colour of whatever button or label they sit in.
 */
type IconProps = Omit<SVGProps<SVGSVGElement>, "children"> & { size?: number };

const Svg = ({
  size = 16,
  children,
  ...rest
}: IconProps & { children: ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    className="icon"
    {...rest}
  >
    {children}
  </svg>
);

export const PlayIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M5 3.2v9.6a.5.5 0 0 0 .76.43l7.6-4.8a.5.5 0 0 0 0-.86l-7.6-4.8A.5.5 0 0 0 5 3.2Z" fill="currentColor" stroke="none" />
  </Svg>
);

export const PauseIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="4" y="3" width="2.6" height="10" rx="0.8" fill="currentColor" stroke="none" />
    <rect x="9.4" y="3" width="2.6" height="10" rx="0.8" fill="currentColor" stroke="none" />
  </Svg>
);

export const CloseIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
);

export const PlusIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Svg>
);

export const MinusIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M3.5 8h9" />
  </Svg>
);

export const RefreshIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M13 8a5 5 0 1 1-1.46-3.54" />
    <path d="M13 2.8v2.7h-2.7" />
  </Svg>
);

/** Scissors: the cut / extract action. */
export const CutIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="4.5" cy="11.5" r="2" />
    <circle cx="11.5" cy="11.5" r="2" />
    <path d="M5.9 10.1 12 2.5M10.1 10.1 4 2.5" />
  </Svg>
);

/** Waveform glyph: analysis. */
export const WaveIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M1.5 8h1.5M4.5 5v6M7 2.5v11M9.5 5.5v5M12 4v8M14.5 8h0" />
  </Svg>
);

export const MarkerIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 2.5h8v8.2L8 13.5l-4-2.8Z" />
  </Svg>
);

/** Speaker with a slash: disable / mute. */
export const MuteIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M2.5 6h2.2L8 3.3v9.4L4.7 10H2.5Z" />
    <path d="M10.8 6.2l3.4 3.6M14.2 6.2l-3.4 3.6" />
  </Svg>
);

/** Clip with a gap: lift. */
export const LiftIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="1.5" y="5" width="4" height="6" rx="1" />
    <rect x="10.5" y="5" width="4" height="6" rx="1" />
    <path d="M7.2 8h1.6" strokeDasharray="0.1 1.6" />
  </Svg>
);

/** Clips sliding together: extract (ripple delete). */
export const ExtractIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="1.5" y="6" width="6" height="7" rx="1" />
    <rect x="8.5" y="6" width="6" height="7" rx="1" />
    <path d="M2.5 3h3M4.5 2l1 1-1 1M13.5 3h-3M11.5 2l-1 1 1 1" />
  </Svg>
);

export const CheckIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M3.5 8.5l3 3 6-7" />
  </Svg>
);

export const WarningIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M8 2.2 14.3 13H1.7Z" />
    <path d="M8 6.5v3" />
    <circle cx="8" cy="11.3" r="0.3" fill="currentColor" />
  </Svg>
);

export const InfoIcon = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.3v3.7" />
    <circle cx="8" cy="5" r="0.3" fill="currentColor" />
  </Svg>
);

export const ChevronIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6 4l4 4-4 4" />
  </Svg>
);

/** Lightning bolt: automatic suggestion. */
export const AutoIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M9 1.8 3.8 9h3.7L7 14.2 12.2 7H8.5Z" />
  </Svg>
);

export const BugIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="5" y="5" width="6" height="8" rx="3" />
    <path d="M6.5 5V4a1.5 1.5 0 0 1 3 0v1M2.5 8.5H5M11 8.5h2.5M3 5.5l2 1.2M13 5.5l-2 1.2M3 12l2-1.2M13 12l-2-1.2" />
  </Svg>
);

export const CopyIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5" />
  </Svg>
);

export const TrashIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 9h6.6l.7-9" />
  </Svg>
);

/** Range bracket used for the cut-range handles. */
export const BracketIcon = ({ side, ...props }: IconProps & { side: "start" | "end" }) => (
  <Svg {...props}>
    {side === "start" ? <path d="M10 2.5H6v11h4" /> : <path d="M6 2.5h4v11H6" />}
  </Svg>
);

export const SpeedIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M2.5 11a5.5 5.5 0 1 1 11 0" />
    <path d="M8 11l2.6-3.4" />
  </Svg>
);

export const KeyboardIcon = (props: IconProps) => (
  <Svg {...props}>
    <rect x="1.5" y="4" width="13" height="8" rx="1.5" />
    <path d="M4 6.5h0M6.5 6.5h0M9 6.5h0M11.5 6.5h0M5 9.5h6" />
  </Svg>
);
