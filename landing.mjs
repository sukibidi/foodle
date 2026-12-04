// Public landing page, business self registration, and the static pages.
// Kept out of server.js so the ordering and billing routes stay readable.
import crypto from 'node:crypto';
import path from 'node:path';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SLUG_OK = /^[a-z0-9][a-z0-9-]{2,30}$/;

const slugify = (value) =>
  String(value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);

export function mountLanding(app, { db, wrap, fail, hash, verify, requireUser, root }) {
  const page = (name) => path.join(root, 'public', name);

  // The landing page is the front door. Every operator entry keeps its own
  // URL, so a bookmark to /staff never passes through marketing copy.
  app.get(['/', '/landing'], (_req, res) => res.sendFile(page('landing.html')));
  app.get('/register', (_req, res) => res.sendFile(page('landing.html')));
  app.get('/policy', (_req, res) => res.sendFile(page('policy.html')));
  app.get('/manual', (_req, res) => res.sendFile(page('manual.html')));
  app.get('/terms', (_req, res) => res.redirect(302, '/policy#terms'));
  app.get('/privacy', (_req, res) => res.redirect(302, '/policy#privacy'));

  // A tiny public summary for the landing page so the marketing copy and the
  // demo data cannot drift apart. Counts only, never names or money.
  app.get('/api/public/summary', wrap(async (_req, res) => {
    const { rows } = await db.query(
      `select
         (select count(*) from tenant where is_active) as cafes,
         (select count(*) from branch where is_active) as branches,
         (select count(*) from product where archived_at is null) as products`
    );
    res.set('Cache-Control', 'no-store').json({
      cafes: Number(rows[0].cafes),
      branches: Number(rows[0].branches),
      products: Number(rows[0].products),
    });
  }));

  // Business self registration. This creates one tenant, one branch and one
  // cafe admin who can then add staff and tables. It never creates a platform
  // owner, and it records the policy acceptance in the audit log.
  app.post('/api/signup', wrap(async (req, res) => {
    const body = req.body || {};
    const pick = (value, max, label) => {
      if (typeof value !== 'string') fail(400, `${label} is required`);
      const trimmed = value.trim();
      if (!trimmed) fail(400, `${label} is required`);
      if (trimmed.length > max) fail(400, `${label} must be ${max} characters or fewer`);
      return trimmed;
    };
    const businessName = pick(body.businessName, 80, 'Business name');
    const branchName = pick(body.branchName, 60, 'First branch name');
    const adminName = pick(body.adminName, 60, 'Your name');
    const email = pick(body.email, 160, 'Email').toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const acceptTerms = body.acceptTerms === true;

    if (!EMAIL.test(email)) fail(400, 'Enter a valid email address');
    if (password.length < 8) fail(400, 'Use a password of at least 8 characters');
    if (password.length > 200) fail(400, 'Password is too long');
    if (!acceptTerms) fail(400, 'Please accept the terms and the privacy policy');

    const base = slugify(businessName) || 'cafe';
    const result = await db.transaction(async (tx) => {
      const { rows: taken } = await tx.query('select 1 from tenant where slug=$1', [base]);
      const slug = taken.length ? `${base}-${Math.random().toString(36).slice(2, 6)}` : base;
      if (!SLUG_OK.test(slug)) fail(400, 'Business name must contain at least three letters or numbers');

      const { rows: existing } = await tx.query('select 1 from app_user where lower(email)=lower($1)', [email]);
      if (existing.length) fail(409, 'An account with that email already exists. Sign in instead.');

      const { rows: tenants } = await tx.query(
        'insert into tenant (name, slug) values ($1,$2) returning id, name, slug',
        [businessName, slug]
      );
      const tenant = tenants[0];
      const { rows: branches } = await tx.query(
        'insert into branch (tenant_id, name) values ($1,$2) returning id, name',
        [tenant.id, branchName]
      );
      const branch = branches[0];
      const { rows: users } = await tx.query(
        `insert into app_user (tenant_id, email, password_hash, display_name, role)
         values ($1,$2,$3,$4,'admin') returning id, email, display_name, role`,
        [tenant.id, email, hash(password), adminName]
      );
      const user = users[0];
      await tx.query('insert into user_branch (user_id, branch_id) values ($1,$2)', [user.id, branch.id]);
      await tx.query(
        `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
         values ($1,$2,'tenant.register','tenant',$3,$4::jsonb)`,
        [branch.id, user.id, tenant.id, JSON.stringify({ slug: tenant.slug, policyAccepted: true })]
      );
      return { tenant, branch, user };
    });

    res.status(201).json({
      tenant: { id: result.tenant.id, name: result.tenant.name, slug: result.tenant.slug },
      branch: { id: result.branch.id, name: result.branch.name },
      user: { email: result.user.email, name: result.user.display_name, role: result.user.role },
    });
  }));

  // Sign in from the landing page. It returns a real session token as well as
  // the address to open, so the landing page can hand the session to the
  // operator page instead of asking the user to sign in twice.
  app.post('/api/public/login', wrap(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) fail(400, 'Email and password are required');
    const { rows } = await db.query(
      'select id, tenant_id, role, is_active, password_hash, display_name from app_user where lower(email)=lower($1)',
      [email]
    );
    const user = rows[0];
    // one message for both cases, so the form cannot be used to guess emails
    if (!user || !verify(password, user.password_hash)) fail(401, 'invalid email or password');
    if (!user.is_active) fail(403, 'account disabled');
    const token = crypto.randomBytes(32).toString('hex');
    await db.query(
      "insert into auth_session (token, user_id, expires_at) values ($1,$2, now() + interval '12 hours')",
      [token, user.id]
    );
    const { rows: branches } = await db.query('select branch_id from user_branch where user_id=$1', [user.id]);
    const route = user.role === 'platform_owner' ? '/platform' : user.role === 'admin' ? '/admin' : '/staff';
    res.json({
      ok: true,
      role: user.role,
      name: user.display_name,
      redirect: route,
      token,
      user: {
        id: user.id,
        name: user.display_name,
        email,
        role: user.role,
        tenantId: user.tenant_id,
        branchIds: branches.map((row) => row.branch_id),
      },
    });
  }));

  // A small operator-facing page that lists what the demo can do. It reads no
  // data, so it stays correct even when the database is empty.
  app.get('/api/public/capabilities', requireUser, wrap(async (_req, res) => {
    res.json({
      customer: ['Table QR menu', 'Cart with modifiers', 'Order tracking', 'Bill request'],
      staff: ['Kitchen board', 'Table list', 'Table QR cards and printing', 'Unpaid bills', 'Cash drawer', 'Menu items', 'Stock'],
      admin: ['Menu editor', 'Staff accounts', 'Reports', 'Products and stock'],
      platform: ['Tenant list', 'Activate or suspend a cafe'],
    });
  }));
}

// Kept separate so a future route can hash a password without importing the
// whole server module and starting it a second time.
export function passwordTools(crypto) {
  const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
    `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
  const verify = (pw, stored) => {
    const [salt, digest] = String(stored).split(':');
    if (!salt || !digest) return false;
    const check = crypto.scryptSync(pw, salt, 32).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(check, 'hex'), Buffer.from(digest, 'hex'));
  };
  return { hash, verify };
}
