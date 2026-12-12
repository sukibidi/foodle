// Staff tools: table cards with printable QR codes, and branch stock.
// Mounted from server.js so that server.js stays focused on ordering and billing.
import crypto from 'node:crypto';
import QRCode from 'qrcode';

const QR_OPTIONS = { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#38221e', light: '#ffffff' } };

export function mountStaffTools(app, { db, wrap, fail, requireUser, requireBranch }) {
  const text = (value, max, label, required = false) => {
    if (typeof value !== 'string') fail(400, `Invalid ${label}`);
    const trimmed = value.trim();
    if (required && !trimmed) fail(400, `${label} is required`);
    if (trimmed.length > max) fail(400, `${label} must be ${max} characters or fewer`);
    return trimmed;
  };

  const staffOnly = (req) => {
    if (!['staff', 'admin'].includes(req.user.role)) fail(403, 'Staff access required');
    return requireBranch(req.scope, req.query.branch || req.body?.branch);
  };

  /* ------------------------------------------------------------ table cards */

  // Create a table and its guest link. The token is the only thing that
  // authorises a guest order, so it is generated here and never guessed.
  app.post('/api/staff/tables', requireUser, wrap(async (req, res) => {
    const branchId = staffOnly(req);
    const label = text(req.body?.label, 24, 'table label', true);
    const token = crypto.randomBytes(12).toString('base64url');
    const { rows } = await db.query(
      'insert into dining_table (branch_id, label, qr_token) values ($1,$2,$3) returning id, label, qr_token',
      [branchId, label, token]
    ).catch((error) => {
      if (error.code === '23505') fail(409, `Table ${label} already exists in this branch`);
      throw error;
    });
    await db.query(
      `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
       values ($1,$2,'table.create','dining_table',$3,$4::jsonb)`,
      [branchId, req.user.id, rows[0].id, JSON.stringify({ label })]
    );
    res.status(201).json({ id: rows[0].id, label: rows[0].label, token: rows[0].qr_token });
  }));

  // SVG for one table card. The guest URL is built from the address the
  // operator is using, so QR codes printed on the LAN demo still work.
  app.get('/api/staff/tables/:id/qr', requireUser, wrap(async (req, res) => {
    const { rows } = await db.query(
      `select t.id, t.label, t.qr_token, t.branch_id, t.is_active, te.name as cafe_name, br.name as branch_name
         from dining_table t join branch br on br.id=t.branch_id join tenant te on te.id=br.tenant_id
        where t.id=$1`,
      [req.params.id]
    );
    const table = rows[0];
    if (!table) fail(404, 'table not found');
    requireBranch(req.scope, table.branch_id);
    if (!table.is_active) fail(410, 'table is inactive');
    const origin = `${req.protocol}://${req.get('host')}`;
    const url = `${origin}/order?table=${encodeURIComponent(table.qr_token)}`;
    const svg = await QRCode.toString(url, QR_OPTIONS);
    res.set('Cache-Control', 'no-store').json({ id: table.id, label: table.label, url, svg, cafeName: table.cafe_name, branchName: table.branch_name });
  }));

  /* ----------------------------------------------------------------- stock */

  // Restocking is a staff task in the demo: whoever receives a delivery
  // records it. Every change still writes a stock_movement row and an audit
  // event, so the admin report shows who moved what.
  const stockList = async (branchId) => {
    const { rows } = await db.query(
      `select p.id, p.name, p.stock_qty, p.alert_level, p.is_available, c.name as category
         from product p join category c on c.id=p.category_id
        where p.branch_id=$1 and p.archived_at is null
        order by c.name, p.name`,
      [branchId]
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      stockQty: Number(row.stock_qty),
      alertLevel: Number(row.alert_level),
      isAvailable: row.is_available,
      // 0 means the demo does not track a count, so it can never run out.
      tracked: Number(row.stock_qty) !== 0,
      low: Number(row.stock_qty) > 0 && Number(row.stock_qty) <= Number(row.alert_level),
      soldOut: Number(row.stock_qty) === -1,
    }));
  };

  app.get('/api/staff/stock', requireUser, wrap(async (req, res) => {
    const branchId = staffOnly(req);
    res.json(await stockList(branchId));
  }));

  app.post('/api/staff/stock/movement', requireUser, wrap(async (req, res) => {
    const body = req.body || {};
    const branchId = staffOnly(req);
    const productId = body.productId;
    if (typeof productId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(productId)) fail(400, 'Invalid product');
    const delta = Number(body.delta);
    if (!Number.isInteger(delta) || delta === 0) fail(400, 'Amount must be a whole number that is not zero');
    if (!['restock', 'adjust', 'waste'].includes(body.kind)) fail(400, 'Kind must be restock, adjust or waste');
    const note = text(body.note || body.kind, 120, 'note', true);
    if (body.kind === 'restock' && delta < 0) fail(400, 'Restock must add stock, not remove it');

    const result = await db.transaction(async (tx) => {
      const { rows } = await tx.query('select id, branch_id, stock_qty from product where id=$1 for update', [productId]);
      const product = rows[0];
      if (!product) fail(404, 'product not found');
      if (product.branch_id !== branchId) fail(403, 'not authorised for this branch');
      const current = Number(product.stock_qty);
      let next;
      if (delta < 0 && (current === 0 || current === -1)) {
        // nothing is counted, so there is nothing to take away
        fail(409, 'This product has no stock count yet, so there is nothing to take away');
      } else if (current === 0 || current === -1) {
        // a delivery starts (or restarts) a real count
        next = delta;
      } else {
        next = current + delta;
      }
      if (next < 0) fail(409, 'Stock cannot go below zero');
      // 0 means "not counted", so a real count that reaches zero is stored as
      // -1 (sold out) instead. That keeps the guest menu honest.
      const stored = next === 0 ? -1 : next;
      const availability =
        stored === -1 ? 'false'
        : current === -1 ? 'true'
        : null; // leave an admin's own availability choice alone
      await tx.query(
        `update product set stock_qty=$1${availability === null ? '' : `, is_available=${availability}`} where id=$2`,
        [stored, product.id]
      );
      await tx.query(
        `insert into stock_movement (product_id, branch_id, delta, kind, source, created_by)
         values ($1,$2,$3,$4,$5,$6)`,
        [product.id, product.branch_id, delta, body.kind, note, req.user.id]
      );
      await tx.query(
        `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
         values ($1,$2,'stock.movement','product',$3,$4::jsonb)`,
        [branchId, req.user.id, product.id, JSON.stringify({ delta, kind: body.kind, note })]
      );
      return { stockQty: stored, soldOut: stored === -1 };
    });
    res.json(result);
  }));
}
