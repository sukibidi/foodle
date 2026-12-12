// The left navigation column. One sidebar for every operator screen, so Staff
// and Admin are the same shape: pick a destination on the left, work in the
// middle, refer to the help column on the right.
//
// Items are grouped the way a cafe actually thinks: the main screens, then the
// tasks for the screen you are on, then reference pages.
import { Kicker } from './ui.jsx';
import { useEffect, useRef, useState } from 'react';

// Small line icons, drawn inline so there is no icon font to load.
const ICONS = {
  pos: 'M4 5h16M4 12h10M4 19h16',
  board: 'M4 5h16v11H4z M9 20h6M12 16v4',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  qr: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h3v3h-3z',
  table: 'M3 9h18M6 9v10M18 9v10M12 9v10',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6M9 12h6',
  cash: 'M3 7h18v10H3z M7 12h2M15 12h2',
  menu: 'M5 6h14M5 12h14M5 18h10',
  box: 'M4 8l8-4 8 4-8 4z M4 8v8l8 4 8-4V8',
  users: 'M8 11a3 3 0 100-6 3 3 0 000 6z M2 20c0-3 3-5 6-5s6 2 6 5 M17 11a3 3 0 100-6M22 20c0-2-1.5-3.6-4-4.4',
  book: 'M4 4h7a2 2 0 012 2v14a2 2 0 00-2-2H4z M20 4h-5a2 2 0 00-2 2v14a2 2 0 012-2h5z',
  doc: 'M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6M9 16h6',
};

function Icon({ name }) {
  return (
    <svg className="pos-nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONS[name] || ICONS.grid} />
    </svg>
  );
}

// What the sidebar shows for each destination. A group with no items is dropped,
// so the sidebar only ever lists what the current screen can actually do.
export function navGroups(view, { isAdmin }) {
  const groups = [];

  groups.push({
    label: 'Workspace',
    items: [
      { key: 'order', label: 'POS Order', icon: 'pos', href: '/order' },
      { key: 'staff', label: 'Staff terminal', icon: 'board', href: '/staff' },
      { key: 'admin', label: 'Cafe admin', icon: 'chart', href: '/admin' },
      { key: 'platform', label: 'Platform owner', icon: 'users', href: '/platform' },
    ],
  });

  if (view === 'staff') {
    groups.push({
      label: 'Service',
      items: [
        { key: 'live', label: 'Live Orders', icon: 'board', tab: 'Live Orders' },
        { key: 'tables', label: 'Table List', icon: 'table', tab: 'Table List' },
        { key: 'qr', label: 'Table QR', icon: 'qr', tab: 'Table QR' },
        { key: 'bills', label: 'Unpaid Bills', icon: 'bill', tab: 'Unpaid Bills' },
        { key: 'shift', label: 'Cash Drawer', icon: 'cash', tab: 'Cash Drawer' },
      ],
    });
    groups.push({
      label: 'Back office',
      items: [
        { key: 'products', label: 'Menu Items', icon: 'menu', tab: 'Menu Items' },
        { key: 'stock', label: 'Stock', icon: 'box', tab: 'Stock' },
      ],
    });
  }

  if (view === 'admin' && isAdmin) {
    groups.push({
      label: 'Cafe admin',
      items: [
        { key: 'reports', label: 'Reports', icon: 'chart', tab: 'Reports' },
        { key: 'products', label: 'Products', icon: 'menu', tab: 'Products' },
        { key: 'staff', label: 'Staff accounts', icon: 'users', tab: 'Staff' },
      ],
    });
  }

  groups.push({
    label: 'Reference',
    items: [
      { key: 'manual', label: 'User manual', icon: 'book', href: '/manual' },
      { key: 'terms', label: 'Terms and privacy', icon: 'doc', href: '/policy' },
      { key: 'docs', label: 'Prototype notes', icon: 'doc', href: '/docs' },
    ],
  });

  return groups.filter((g) => g.items.length);
}

export default function SideNav({
  view, tab, branches, branch, onBranch, onTab, user, role, onSignOut,
}) {
  const groups = navGroups(view, { isAdmin: role === 'admin' || role === 'platform_owner' });
  const initials = (user || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

  // On a phone the list would eat a third of the screen before the page starts,
  // so it stays folded behind one button and closes again after a choice.
  const [open, setOpen] = useState(false);
  const panel = useRef(null);
  const choose = (item) => {
    setOpen(false);
    if (item.tab) onTab?.(item.tab);
  };

  // Closes the drawer, then returns focus to the Menu button once React has
  // drawn the closed menu and the button can take focus.
  const closeFromOutside = () => {
    setOpen(false);
    requestAnimationFrame(() => document.querySelector('.pos-nav-toggle')?.focus());
  };

  // Escape closes the open phone drawer as well.
  useEffect(() => {
    if (!open) return;
    const onKey = (event) => {
      if (event.key === 'Escape') closeFromOutside();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      {/* The dim layer over the page. Tapping it closes the drawer. */}
      {open ? <div className="pos-nav-dim" onClick={closeFromOutside} aria-hidden="true" /> : null}
    <aside ref={panel} className={`pos-nav${open ? ' is-open' : ''}`} aria-label="Main navigation">
      <div className="pos-nav-bar">
        <a className="pos-brand" href="/order">
          <img className="pos-brand-mark" src="/logo.svg" alt="" width="27" height="27" />
          <span>Foodle</span>
        </a>
        <button
          type="button"
          className="pos-nav-toggle"
          aria-expanded={open}
          aria-controls="pos-nav-groups"
          onClick={() => setOpen((v) => !v)}
        >
          <span className="fd-icon" aria-hidden="true">
            <span className="fd-icon-bars"><i /></span>
            <span className="fd-icon-close" />
          </span>
          {open ? 'Close' : 'Menu'}
        </button>
      </div>

      <nav className="pos-nav-groups" id="pos-nav-groups">
        {groups.map((group) => (
          <div className="pos-nav-group" key={group.label}>
            <Kicker>{group.label}</Kicker>
            <ul>
              {group.items.map((item) => {
                // a tab item belongs to this page; a link item leaves the page
                const active = item.tab ? item.tab === tab : false;
                if (item.href) {
                  const here = item.href === '/' + view;
                  return (
                    <li key={item.key}>
                      <a
                        className={`pos-nav-item pos-nav-page${here ? ' here' : ''}`}
                        href={item.href}
                        aria-current={here ? 'page' : undefined}
                        onClick={() => setOpen(false)}
                      >
                        <Icon name={item.icon} />
                        <span>{item.label}</span>
                      </a>
                    </li>
                  );
                }
                return (
                  <li key={item.key}>
                    <button
                      type="button"
                      className={`pos-nav-item${active ? ' on' : ''}`}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => choose(item)}
                    >
                      <Icon name={item.icon} />
                      <span>{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="pos-nav-foot">
        {branches?.length > 1 ? (
          <label className="pos-nav-branch">
            <span>Branch</span>
            <select value={branch} onChange={(event) => onBranch(event.target.value)}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        ) : null}

        {user ? (
          <div className="pos-user">
            <span className="pos-avatar" aria-hidden="true">{initials}</span>
            <div className="pos-user-who">
              <strong>{user}</strong>
              <span>{role}</span>
            </div>
          </div>
        ) : null}

        <button className="btn ghost sm pos-signout" type="button" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </aside>
    </>
  );
}
