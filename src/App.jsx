// Foodle shell: the left navigation, the working area, and the help column.
//
// One shell for every operator screen, so Staff and Admin have exactly the same
// shape: the left sidebar lists the destinations, the middle is the work, and the
// right is context for the current screen.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { clearSession, entryFromPath, isGuestEntry, readSession, tableStore, writeSession, api } from './lib.js';
import LoginForm from './LoginForm.jsx';
import CustomerApp from './CustomerApp.jsx';
import StaffApp from './StaffApp.jsx';
import AdminApp from './AdminApp.jsx';
import { PlatformApp, DocsApp } from './PlatformAndDocs.jsx';
import SideNav from './SideNav.jsx';
import { SkeletonPanel, SkeletonStats } from './Skeleton.jsx';

// shown while the branch list loads, so the first screen is not a flash of
// "branch is required"
function WorkspaceSkeleton() {
  return (
    <div className="stack">
      <SkeletonStats count={4} />
      <SkeletonPanel rows={6} />
    </div>
  );
}

const NAMES = { customer: 'Customer app', staff: 'Staff terminal', admin: 'Cafe admin', platform: 'Platform owner', docs: 'Prototype notes' };

const SUBTITLE = {
  staff: 'Serve the floor, take payments, keep stock straight.',
  admin: 'Sales, menu and accounts for your cafe.',
  platform: 'Turn cafes on or off. No access to their money.',
  docs: 'What this prototype demonstrates.',
  customer: 'Order from your table.',
};

export default function App() {
  const [view] = useState(() => entryFromPath());
  const guest = isGuestEntry(view);

  const [session, setSession] = useState(() => readSession(view));
  const [branches, setBranches] = useState([]);
  const [branch, setBranch] = useState(() => readSession(view).branch);
  const [tableToken, setTableToken] = useState(() => tableStore.get());

  // The active tab lives here, not inside each page, so the sidebar can move it.
  const [staffTab, setStaffTab] = useState('Live Orders');
  const [adminTab, setAdminTab] = useState('Reports');
  // false until the branch list arrives; staff and admin need a branch to load
  const [scopeReady, setScopeReady] = useState(false);

  const signedIn = !guest && Boolean(session.token && session.user);
  const tab = view === 'admin' ? adminTab : staffTab;
  const setTab = view === 'admin' ? setAdminTab : setStaffTab;

  // keep the document title in step with the entry, as the old views did
  useEffect(() => {
    document.title = `Foodle · ${NAMES[view]}`;
  }, [view]);

  const signIn = useCallback((result) => {
    const next = { token: result.token, user: result.user, branch: '' };
    writeSession(view, next);
    setSession(next);
  }, [view]);

  const signOut = useCallback(async () => {
    try { await api('/api/auth/logout', { token: session.token, method: 'POST' }); } catch { /* already gone */ }
    clearSession(view);
    setSession({ token: '', user: null, branch: '' });
    setBranches([]);
    setBranch('');
    setScopeReady(false);
  }, [session.token, view]);

  // branches come from the server, never from the token payload
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    api('/api/me', { token: session.token })
      .then((me) => {
        if (!live) return;
        const list = me.branches || [];
        setBranches(list);
        const wanted = session.branch && list.some((b) => b.id === session.branch)
          ? session.branch
          : list[0]?.id || '';
        setBranch(wanted);
        if (wanted !== session.branch) {
          const next = { ...session, branch: wanted };
          writeSession(view, next);
          setSession(next);
        }
        setScopeReady(true);
      })
      .catch(() => { /* the view shows the sign in form if the token is dead */ });
    return () => { live = false; };
  }, [signedIn, session, view]);

  const changeBranch = (id) => {
    const next = { ...session, branch: id };
    writeSession(view, next);
    setSession(next);
    setBranch(id);
  };

  const handleTable = (token) => {
    setTableToken(token);
    tableStore.set(token);
  };

  const body = (() => {
    if (view === 'customer') return <CustomerApp token={tableToken} onTableChange={handleTable} />;
    // the prototype notes page is public, like the manual
    if (view === 'docs') return <DocsApp />;

    if (!signedIn) return <LoginForm view={view} onSignedIn={signIn} />;

    // Staff and admin work inside one branch. Render nothing until the branch is
    // known, otherwise the first data call goes out with an empty id and fails.
    if ((view === 'staff' || view === 'admin') && !scopeReady) {
      return <WorkspaceSkeleton />;
    }

    if (view === 'platform') return session.user?.role === 'platform_owner'
      ? <PlatformApp session={session} />
      : <div className="card"><h2>Platform owner only</h2><div className="sub">Sign in as owner@foodle.test to see tenant management. This is enforced by the server, not just hidden here.</div></div>;

    if (!['admin', 'platform_owner'].includes(session.user?.role) && view === 'admin') {
      return (
        <div className="card">
          <h2>Cafe admin access required</h2>
          <div className="sub">
            You are signed in as <b>{session.user?.role}</b>. This area is limited to cafe admins.
            The server rejects the request as well, so this is not only a hidden menu.
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" type="button" onClick={signOut}>Sign in as an admin</button>
            <button className="btn ghost" type="button" onClick={() => location.assign('/staff')}>Back to staff</button>
          </div>
        </div>
      );
    }

    if (view === 'staff') {
      return (
        <StaffApp
          session={session}
          branches={branches}
          branch={branch}
          tab={staffTab}
          onTab={setStaffTab}
        />
      );
    }
    if (view === 'admin') {
      return (
        <AdminApp
          session={session}
          branches={branches}
          branch={branch}
          tab={adminTab}
          onTab={setAdminTab}
        />
      );
    }
    return <DocsApp />;
  })();

  const showChrome = view !== 'customer';

  const heading = useMemo(() => {
    const map = {
      staff: 'Staff terminal',
      admin: 'Cafe admin',
      platform: 'Platform owner',
      docs: 'Prototype notes',
    };
    return map[view] || 'Foodle';
  }, [view]);

  return (
    <div className={`pos-app${showChrome ? ' pos-app--nav' : ''}`}>
      {showChrome ? (
        <SideNav
          view={view}
          tab={tab}
          branches={signedIn ? branches : []}
          branch={branch}
          onBranch={changeBranch}
          onTab={setTab}
          user={signedIn ? session.user.name : ''}
          role={signedIn ? session.user.role : ''}
          onSignOut={signOut}
        />
      ) : null}

      <div className="pos-main">
        {guest ? <header className="guest-header">
          <a className="guest-home" href="/" aria-label="Foodle home"><img src="/logo.svg" alt="" width="28" height="28" />Foodle</a>
          <nav aria-label="Guest navigation"><a href="/manual">How it works</a></nav>
        </header> : <header className="workspace-head pos-head">
          <div className="pos-head-row">
            <div>
              <h1 className="pos-title">{heading}</h1>
              <p className="pos-subtitle">{SUBTITLE[view]}</p>
            </div>
            {signedIn ? (
              <span className="pos-head-user">
                {session.user.name} · {session.user.role}
              </span>
            ) : null}
          </div>
          <div className="task-bar">
            <div className="task-inner">
              {/* the page name is already the h1 above, so the strip carries the
                  active section only */}
              <strong id="workspace-label">{tab || NAMES[view]}</strong>
            </div>
          </div>
        </header>}

        <div className="workspace-shell pos-shell">
          <main id="app" data-view={view}>{body}</main>
        </div>
      </div>
    </div>
  );
}
