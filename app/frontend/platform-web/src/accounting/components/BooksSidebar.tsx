import { useEffect, useState } from 'react';
import { readStored, writeStored } from '../useRail';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { linkFor, MENU, MenuLink, TOP_LINKS } from '../menu';
import {
  BagIcon,
  BankIcon,
  BookIcon,
  BoxIcon,
  ChartIcon,
  ChevronLeft,
  ChevronRight,
  GridIcon,
  LedgerIcon,
  MailIcon,
  PercentIcon,
  ReceiptIcon,
  ReturnIcon,
  CloseIcon,
} from './Icons';

const ICONS: Record<string, (p: { size?: number }) => JSX.Element> = {
  dashboard: GridIcon,
  items: BoxIcon,
  sales: ReceiptIcon,
  purchases: BagIcon,
  banking: BankIcon,
  tax: PercentIcon,
  gst: ReturnIcon,
  accountant: LedgerIcon,
  close: CloseIcon,
  documents: MailIcon,
  reports: ChartIcon,
};

const OPEN_KEY = 'books.sidebar.open';

/**
 * The Books sidebar card (client design, same as Warehouse and Orders): module head with the
 * collapse button, Dashboard and Items, then groups that open and close with their screens.
 * The open screen's group opens by itself; open groups and the rail are remembered.
 */
export function BooksSidebar({
  rail,
  onToggleRail,
}: {
  rail: boolean;
  onToggleRail: () => void;
}): JSX.Element {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const hit = linkFor(pathname);
  const activeGroup = hit?.group?.key;
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(readStored(OPEN_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });

  useEffect(() => {
    if (activeGroup)
      setOpen((prev) => (prev.has(activeGroup) ? prev : new Set(prev).add(activeGroup)));
  }, [activeGroup]);

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      writeStored(OPEN_KEY, JSON.stringify([...next]));
      return next;
    });

  const top = (link: MenuLink) => {
    const Icon = ICONS[link.key ?? ''] ?? GridIcon;
    const active = hit?.link.to === link.to;
    return (
      <Link
        key={link.to}
        to={link.to}
        title={link.label}
        className={`side-item${active ? ' active' : ''}`}
        aria-current={active ? 'page' : undefined}
      >
        <Icon size={18} />
        <span className="side-label">{link.label}</span>
      </Link>
    );
  };

  return (
    <aside className="side" aria-label="Books navigation">
      <div className="side-head">
        <span className="side-mod">
          <span className="side-mod-icon">
            <BookIcon size={18} />
          </span>
          <span className="side-label">Books</span>
        </span>
        <button
          type="button"
          className="icon-btn collapse-btn"
          aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={onToggleRail}
        >
          {rail ? <ChevronRight /> : <ChevronLeft />}
        </button>
      </div>
      <nav className="side-nav" aria-label="Books">
        {TOP_LINKS.map(top)}
        {MENU.map((group) => {
          const Icon = ICONS[group.key] ?? GridIcon;
          const isActive = activeGroup === group.key;
          const expanded = open.has(group.key) && !rail;
          return (
            <div key={group.key} className={`side-group${isActive ? ' has-active' : ''}`}>
              <button
                type="button"
                title={group.heading}
                className={`side-item${isActive && !expanded ? ' active' : ''}`}
                aria-expanded={expanded}
                onClick={() => (rail ? navigate(group.links[0].to) : toggle(group.key))}
              >
                <Icon size={18} />
                <span className="side-label">{group.heading}</span>
                <span className={`side-chev${expanded ? ' open' : ''}`}>
                  <ChevronRight size={16} />
                </span>
              </button>
              <div className={`side-sub-wrap${expanded ? ' open' : ''}`} aria-hidden={!expanded}>
                <div className="side-sub" role="group" aria-label={group.heading}>
                  {group.links.map((leaf) => {
                    const active = hit?.link.to === leaf.to;
                    return (
                      <Link
                        key={leaf.to}
                        to={leaf.to}
                        tabIndex={expanded ? undefined : -1}
                        className={`side-leaf${active ? ' active' : ''}`}
                        aria-current={active ? 'page' : undefined}
                      >
                        {leaf.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
