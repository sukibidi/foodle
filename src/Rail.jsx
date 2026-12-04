// Right hand column of the two column shell. Every view contributes cards, so
// the page shape matches the landing page instead of being a per view extra.
import { Kicker } from './ui.jsx';

const HINTS = {
  customer: ['At your table', 'Open a sample table to order. Track your order here while staff update it.'],
  staff: ['Service desk', 'Work through the kitchen queue, then generate a bill from Table List.'],
  admin: ['Branch overview', 'Choose the same branch as Staff. Refresh Reports after a demo payment.'],
  platform: ['Tenant directory', 'Manage cafe records separately from branch sales.'],
  docs: ['Presentation', 'Use the same Foodle address on each device.'],
};

const CARDS = {
  customer: () => [
    { title: 'How ordering works', items: [
      'Open the code on your table card.',
      'Pick a category or search the menu.',
      'Choose the required options, then add to cart.',
      'Place the order and leave the tracker open.',
      'Ask for the bill when you are done.',
    ] },
    { title: 'Need help?', text: 'The user manual shows each screen with the exact button names.', link: '/manual', linkLabel: 'Read the manual' },
  ],
  staff: () => [
    { title: 'Jump to a task', tabs: ['Table QR', 'Stock', 'Unpaid Bills', 'Cash Drawer'] },
    { title: 'Before service', items: [
      'Open a shift in Cash Drawer so cash can be recorded.',
      'Print a card for every table, then tape one to each table.',
      'Restock anything the delivery driver just dropped off.',
    ] },
  ],
  admin: () => [
    { title: 'Jump to a task', tabs: ['Products', 'Staff', 'Reports'] },
    { title: 'Remember', items: [
      'Pick the same branch here as the staff screen.',
      'Press Refresh report after a payment is confirmed.',
      'Archiving an item hides it from guests but keeps old bills.',
    ] },
  ],
  platform: () => [
    { title: 'What this page does', text: 'You switch a cafe on or off. You cannot open its orders, bills or stock, on purpose.', items: [
      'Turning a cafe off stops its guest menu.',
      'Platform access is separate from cafe access.',
    ] },
    { title: 'More detail', link: '/manual', linkLabel: 'Open the manual' },
  ],
  docs: () => [
    { title: 'Presentation checks', items: [
      'Use the same address on every device, never localhost.',
      'Print table cards after starting the network launcher.',
      'Refresh orders and reports after each demo action.',
    ] },
    { title: 'Reference', link: '/manual', linkLabel: 'User manual' },
  ],
};

export default function Rail({ view, signedIn, role, branch, onJump }) {
  const [hint, detail] = HINTS[view] || HINTS.customer;
  const cards = (CARDS[view] || (() => []))();

  return (
    <aside className="workspace-rail" aria-label="Workspace help">
      <section className="rail-card rail-lead">
        <Kicker>Foodle workspace</Kicker>
        <h2>{hint}</h2>
        <p>{detail}</p>
      </section>

      <section className="rail-card">
        <h3>Signed in</h3>
        {signedIn ? (
          <p>{signedIn}<br /><span className="rail-meta">{role}{branch ? ' · ' + branch : ''}</span></p>
        ) : (
          <p><span className="rail-meta">No account needed</span></p>
        )}
      </section>

      {cards.map((card) => (
        <section className="rail-card" key={card.title}>
          <h3>{card.title}</h3>
          {card.text ? <p>{card.text}</p> : null}
          {card.items ? <ul>{card.items.map((item) => <li key={item}>{item}</li>)}</ul> : null}
          {card.tabs ? (
            <div className="rail-tabs">
              {card.tabs.map((tab) => (
                <button key={tab} type="button" onClick={() => onJump(tab)}>{tab}</button>
              ))}
            </div>
          ) : null}
          {card.link ? <a className="rail-link" href={card.link}>{card.linkLabel || 'Open'}</a> : null}
        </section>
      ))}
    </aside>
  );
}
