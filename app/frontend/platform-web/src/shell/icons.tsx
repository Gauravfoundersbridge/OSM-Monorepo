/** Stroke icons for the app shell (top bar, sidebar, module dock). 20px, currentColor. */
type P = { size?: number };

const svg = (size: number, children: JSX.Element | JSX.Element[]) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const HomeIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M3 10.5 12 3l9 7.5" />,
    <path key="b" d="M5 9.5V20h5v-6h4v6h5V9.5" />,
  ]);
export const CartIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M3 4h2l2.2 11.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.2L20.5 8H6.2" />,
    <circle key="b" cx="9.5" cy="20" r="1.2" />,
    <circle key="c" cx="17" cy="20" r="1.2" />,
  ]);
export const WarehouseIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M3 9.5 12 4l9 5.5V20H3z" />,
    <path key="b" d="M7 20v-7h10v7M7 16h10" />,
  ]);
export const BookIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />,
    <path key="b" d="M5 17a3 3 0 0 1 3-3h11" />,
  ]);
export const ScaleIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M12 4v16M7 20h10M4 7h16" />,
    <path key="b" d="m6 7-3 7a3 3 0 0 0 6 0zM18 7l-3 7a3 3 0 0 0 6 0z" />,
  ]);
export const SparkIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M12 3v4M12 17v4M3 12h4M17 12h4" />,
    <path key="b" d="m12 8 1.4 2.6L16 12l-2.6 1.4L12 16l-1.4-2.6L8 12l2.6-1.4z" />,
  ]);
export const SettingsIcon = ({ size = 20 }: P) =>
  svg(size, [
    <circle key="a" cx="12" cy="12" r="3" />,
    <path
      key="b"
      d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
    />,
  ]);
export const SearchIcon = ({ size = 20 }: P) =>
  svg(size, [<circle key="a" cx="11" cy="11" r="6.5" />, <path key="b" d="m20 20-4.2-4.2" />]);
export const BellIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" />,
    <path key="b" d="M10 20.5a2 2 0 0 0 4 0" />,
  ]);
export const HelpIcon = ({ size = 20 }: P) =>
  svg(size, [
    <circle key="a" cx="12" cy="12" r="9" />,
    <path key="b" d="M9.6 9.3a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 16.8v.2" />,
  ]);
export const PlusIcon = ({ size = 20 }: P) => svg(size, <path d="M12 5v14M5 12h14" />);
export const ChevronDown = ({ size = 16 }: P) => svg(size, <path d="m6 9 6 6 6-6" />);
export const ChevronRight = ({ size = 16 }: P) => svg(size, <path d="m9 6 6 6-6 6" />);
export const ChevronLeft = ({ size = 16 }: P) => svg(size, <path d="m15 6-6 6 6 6" />);
export const MenuIcon = ({ size = 20 }: P) => svg(size, <path d="M4 7h16M4 12h16M4 17h16" />);
export const BoxIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="m3 7.5 9-4.5 9 4.5v9L12 21l-9-4.5z" />,
    <path key="b" d="m3 7.5 9 4.5 9-4.5M12 12v9" />,
  ]);
export const TruckIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M2 6h11v10H2zM13 9h4l4 4v3h-8" />,
    <circle key="b" cx="6" cy="18" r="1.8" />,
    <circle key="c" cx="17" cy="18" r="1.8" />,
  ]);
export const AlertIcon = ({ size = 20 }: P) =>
  svg(size, [<path key="a" d="M12 3 2.5 19.5h19z" />, <path key="b" d="M12 10v4M12 17v.2" />]);
export const ReturnIcon = ({ size = 20 }: P) =>
  svg(size, [<path key="a" d="M9 14 4 9l5-5" />, <path key="b" d="M4 9h10a6 6 0 0 1 0 12h-3" />]);
export const UsersIcon = ({ size = 20 }: P) =>
  svg(size, [
    <circle key="a" cx="9" cy="8" r="3.5" />,
    <path
      key="b"
      d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"
    />,
  ]);
export const PlugIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0z" />,
    <path key="b" d="M12 17v4" />,
  ]);
export const ChartIcon = ({ size = 20 }: P) =>
  svg(size, <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />);
export const GridIcon = ({ size = 20 }: P) =>
  svg(size, [
    <rect key="a" x="3.5" y="3.5" width="7" height="7" rx="1.5" />,
    <rect key="b" x="13.5" y="3.5" width="7" height="7" rx="1.5" />,
    <rect key="c" x="3.5" y="13.5" width="7" height="7" rx="1.5" />,
    <rect key="d" x="13.5" y="13.5" width="7" height="7" rx="1.5" />,
  ]);
export const InboundIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M12 3v11M7.5 9.5 12 14l4.5-4.5" />,
    <path key="b" d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />,
  ]);
export const OutboundIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M12 14V3M7.5 7.5 12 3l4.5 4.5" />,
    <path key="b" d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />,
  ]);
export const LayersIcon = ({ size = 20 }: P) =>
  svg(size, [<path key="a" d="m12 3 9 5-9 5-9-5z" />, <path key="b" d="m3 13 9 5 9-5" />]);
export const TagIcon = ({ size = 20 }: P) =>
  svg(size, [
    <path key="a" d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" />,
    <circle key="b" cx="8" cy="8" r="1.5" />,
  ]);
export const ClipboardIcon = ({ size = 20 }: P) =>
  svg(size, [
    <rect key="a" x="5" y="4" width="14" height="17" rx="2" />,
    <path key="b" d="M9 4V3h6v1M9 11h6M9 15h4" />,
  ]);
export const SwapIcon = ({ size = 20 }: P) =>
  svg(size, [<path key="a" d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" />]);
export const KitIcon = ({ size = 20 }: P) =>
  svg(size, [
    <rect key="a" x="3.5" y="8" width="17" height="12" rx="2" />,
    <path key="b" d="M8 8V5h8v3M3.5 13h17" />,
  ]);
export const DiamondIcon = ({ size = 20 }: P) => svg(size, <path d="m12 3 9 9-9 9-9-9z" />);
