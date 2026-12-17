/**
 * Line icons for the Books sidebar, drawn like the platform shell's (24 px grid, 1.8 px stroke,
 * currentColor), so Books sits next to Orders and Warehouse without a visual seam.
 */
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

export const BookIcon = ({ size = 18 }: P) =>
  svg(size, [
    <path key="a" d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />,
    <path key="b" d="M5 17a3 3 0 0 1 3-3h11" />,
  ]);
export const GridIcon = ({ size = 18 }: P) =>
  svg(size, [
    <rect key="a" x="3.5" y="3.5" width="7" height="7" rx="1.5" />,
    <rect key="b" x="13.5" y="3.5" width="7" height="7" rx="1.5" />,
    <rect key="c" x="3.5" y="13.5" width="7" height="7" rx="1.5" />,
    <rect key="d" x="13.5" y="13.5" width="7" height="7" rx="1.5" />,
  ]);
export const BoxIcon = ({ size = 18 }: P) =>
  svg(size, [
    <path key="a" d="m3 7.5 9-4.5 9 4.5v9L12 21l-9-4.5z" />,
    <path key="b" d="m3 7.5 9 4.5 9-4.5M12 12v9" />,
  ]);
/** Sales: an invoice with a rupee line. */
export const ReceiptIcon = ({ size = 18 }: P) =>
  svg(size, [
    <path key="a" d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />,
    <path key="b" d="M9 8h6M9 12h6M9 16h3" />,
  ]);
/** Purchases: a shopping bag. */
export const BagIcon = ({ size = 18 }: P) =>
  svg(size, [<path key="a" d="M5 8h14l-1 12H6z" />, <path key="b" d="M9 8V6a3 3 0 0 1 6 0v2" />]);
/** Banking: a bank building. */
export const BankIcon = ({ size = 18 }: P) =>
  svg(size, [
    <path key="a" d="M3 9.5 12 4l9 5.5" />,
    <path key="b" d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />,
  ]);
/** GST & TDS: a percent sign. */
export const PercentIcon = ({ size = 18 }: P) =>
  svg(size, [
    <path key="a" d="M19 5 5 19" />,
    <circle key="b" cx="7" cy="7" r="2.5" />,
    <circle key="c" cx="17" cy="17" r="2.5" />,
  ]);
/** GST returns: a filed document with a tick. */
export const ReturnIcon = ({ size = 18 }: P) =>
  svg(size, [
    <path key="a" d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5z" />,
    <path key="b" d="M14 3.5v5h5" />,
    <path key="c" d="m9 14 2 2 4-4" />,
  ]);
/** Month-end close: a calendar with a tick. */
export const CloseIcon = ({ size = 18 }: P) =>
  svg(size, [
    <rect key="a" x="3.5" y="5" width="17" height="15.5" rx="2" />,
    <path key="b" d="M3.5 10h17M8 3v4M16 3v4" />,
    <path key="c" d="m9 15 2 2 4-4" />,
  ]);
/** Accountant: a ledger with columns. */
export const LedgerIcon = ({ size = 18 }: P) =>
  svg(size, [
    <rect key="a" x="4" y="3.5" width="16" height="17" rx="2" />,
    <path key="b" d="M4 9h16M10 9v11.5" />,
  ]);
export const MailIcon = ({ size = 18 }: P) =>
  svg(size, [
    <rect key="a" x="3" y="5" width="18" height="14" rx="2" />,
    <path key="b" d="m4 7 8 6 8-6" />,
  ]);
export const ChartIcon = ({ size = 18 }: P) =>
  svg(size, <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />);
export const ChevronRight = ({ size = 16 }: P) => svg(size, <path d="m9 6 6 6-6 6" />);
export const ChevronLeft = ({ size = 16 }: P) => svg(size, <path d="m15 6-6 6 6 6" />);
