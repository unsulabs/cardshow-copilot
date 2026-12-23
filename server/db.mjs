// SQLite schema. History tables are append-only and enforced by triggers, not just by app code.
export const TABLES = [
  'meta', 'staff', 'agent_tokens', 'categories', 'suppliers', 'products', 'customers', 'shifts',
  'sales', 'sale_lines', 'sale_voids', 'stock_moves', 'waste', 'purchase_orders', 'purchases', 'purchase_lines',
  'supplier_payments', 'expenses', 'customer_payments', 'price_changes', 'stock_counts', 'approvals', 'audit_log', 'receipts', 'shows', 'cards', 'card_photos', 'trades', 'trade_lines', 'show_buys', 'show_expenses',
  'mobile_grants','mobile_stock','mobile_receipts','daily_close','catalog_units','checkout_intents','activity','sealed_lots',
  'purchase_lots','lot_members',
  'sealed_photos',
  'stock_access',
  'package_openings','travel','travel_lines',
  'trade_products','quote_terms',
  'tenders',
  'fee_drawers',
  'returns_log',
  'quote_control','quote_holds',
];

export const APPEND_ONLY = [ 'mobile_receipts', 'daily_close',
  'returns_log',
  'tenders',
  'activity',
  'sales', 'sale_lines', 'sale_voids', 'stock_moves', 'waste', 'purchases', 'purchase_lines',
  'supplier_payments', 'expenses', 'customer_payments', 'price_changes', 'stock_counts', 'audit_log',
];

export const SCHEMA_TABLES = `
CREATE TABLE IF NOT EXISTS fee_drawers(show_id TEXT PRIMARY KEY REFERENCES shows(id),shift_id TEXT REFERENCES shifts(id));
CREATE TABLE IF NOT EXISTS returns_log(id TEXT PRIMARY KEY,sale_id TEXT REFERENCES sales(id),line_id TEXT NOT NULL,unit INTEGER NOT NULL,reason TEXT NOT NULL,refund INTEGER NOT NULL,value INTEGER NOT NULL,cost INTEGER NOT NULL,show_id TEXT,shift_id TEXT,local_date TEXT,account TEXT,UNIQUE(sale_id,line_id,unit));
CREATE TABLE IF NOT EXISTS tenders(sale_id TEXT PRIMARY KEY REFERENCES sales(id),cash INTEGER NOT NULL,external INTEGER NOT NULL,fee INTEGER NOT NULL,confirmed_by TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS quote_control(trade_id TEXT PRIMARY KEY REFERENCES trades(id),prior TEXT UNIQUE REFERENCES trades(id),expires TEXT NOT NULL,reason TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS quote_holds(trade_id TEXT REFERENCES trades(id),product_id TEXT REFERENCES products(id),until TEXT NOT NULL,PRIMARY KEY(trade_id,product_id));
CREATE TABLE IF NOT EXISTS trade_products(line_id TEXT PRIMARY KEY REFERENCES trade_lines(id),product_id TEXT NOT NULL REFERENCES products(id));
CREATE TABLE IF NOT EXISTS quote_terms(trade_id TEXT PRIMARY KEY REFERENCES trades(id),rules TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS travel(id TEXT PRIMARY KEY,status TEXT NOT NULL,destination TEXT NOT NULL,show_id TEXT);
CREATE TABLE IF NOT EXISTS travel_lines(trip TEXT REFERENCES travel(id),product_id TEXT REFERENCES products(id),qty INTEGER NOT NULL,home INTEGER NOT NULL,returned INTEGER,reason TEXT,loss INTEGER,PRIMARY KEY(trip,product_id));
CREATE TABLE IF NOT EXISTS package_openings(parent TEXT NOT NULL REFERENCES products(id),unit INTEGER NOT NULL,child_lot TEXT UNIQUE NOT NULL REFERENCES purchase_lots(id),PRIMARY KEY(parent,unit));
CREATE TABLE IF NOT EXISTS stock_access(product_id TEXT PRIMARY KEY REFERENCES products(id),state TEXT NOT NULL,expires TEXT,reason TEXT NOT NULL);
CREATE VIEW IF NOT EXISTS personal_stock AS SELECT product_id FROM stock_access WHERE state='personal';
CREATE TABLE IF NOT EXISTS sealed_photos(product_id TEXT PRIMARY KEY REFERENCES products(id),photo_id TEXT NOT NULL UNIQUE REFERENCES card_photos(id));
CREATE TABLE IF NOT EXISTS purchase_lots(id TEXT PRIMARY KEY,source TEXT,local_date TEXT NOT NULL,total INTEGER,shipping INTEGER NOT NULL,account TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lot_members(lot TEXT NOT NULL REFERENCES purchase_lots(id),product_id TEXT PRIMARY KEY REFERENCES products(id),weight INTEGER NOT NULL,position INTEGER NOT NULL);
CREATE VIEW IF NOT EXISTS pending_cost AS SELECT m.product_id FROM lot_members m JOIN purchase_lots l ON l.id=m.lot WHERE l.total IS NULL;
CREATE TABLE IF NOT EXISTS sealed_lots(
 product_id TEXT PRIMARY KEY REFERENCES products(id),lot TEXT NOT NULL,format TEXT NOT NULL,
 units INTEGER NOT NULL CHECK(units>0),seal TEXT NOT NULL,edition TEXT NOT NULL,language TEXT NOT NULL,storage_slot TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mobile_grants(id TEXT PRIMARY KEY,label TEXT,role TEXT,expires TEXT,grant_json TEXT,status TEXT,peer TEXT,shared TEXT,day TEXT);
CREATE TABLE IF NOT EXISTS mobile_receipts(grant_id TEXT PRIMARY KEY REFERENCES mobile_grants(id),file_hash TEXT,receipt TEXT);
CREATE TABLE IF NOT EXISTS mobile_stock(grant_id TEXT REFERENCES mobile_grants(id),product_id TEXT REFERENCES products(id),PRIMARY KEY(grant_id,product_id));
CREATE TABLE IF NOT EXISTS daily_close(day TEXT PRIMARY KEY,at TEXT NOT NULL,snapshot TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity(
 ref TEXT NOT NULL, kind TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('everyday','visiting','booth')),
 show_id TEXT, actor TEXT NOT NULL, local_date TEXT NOT NULL, account TEXT NOT NULL, amount INTEGER NOT NULL,
 PRIMARY KEY(ref,kind,account)
);
CREATE INDEX IF NOT EXISTS activity_day ON activity(local_date,mode);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','cashier')), pin_salt TEXT NOT NULL, pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agent_tokens (id TEXT PRIMARY KEY, staff_id TEXT NOT NULL REFERENCES staff(id), role TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, label TEXT, created_at TEXT NOT NULL, revoked_at TEXT);
CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, default_unit TEXT NOT NULL, perishable INTEGER NOT NULL, expected_shrink_pct REAL NOT NULL, sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS suppliers (id TEXT PRIMARY KEY, name TEXT NOT NULL, terms_type TEXT NOT NULL, terms_days INTEGER NOT NULL, lead_time_days INTEGER NOT NULL, phone TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, sku TEXT, name TEXT NOT NULL, category_id TEXT NOT NULL REFERENCES categories(id), unit TEXT NOT NULL, price_cents INTEGER NOT NULL, cost_cents INTEGER NOT NULL, min_stock REAL NOT NULL, supplier_id TEXT REFERENCES suppliers(id), pack_size REAL NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, name TEXT NOT NULL, credit_limit_cents INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shifts (id TEXT PRIMARY KEY, cashier_id TEXT NOT NULL REFERENCES staff(id), opened_at TEXT NOT NULL, local_date TEXT NOT NULL, opening_float_cents INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('open','pending_review','closed')), counted_cents INTEGER, expected_cents INTEGER, discrepancy_cents INTEGER, close_note TEXT, submitted_at TEXT, closed_at TEXT, closed_by TEXT);
CREATE TABLE IF NOT EXISTS sales (id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, shift_id TEXT NOT NULL REFERENCES shifts(id), cashier_id TEXT NOT NULL, channel TEXT NOT NULL, at TEXT NOT NULL, local_date TEXT NOT NULL, payment_method TEXT NOT NULL, payment_kind TEXT NOT NULL, subtotal_cents INTEGER NOT NULL, discount_pct REAL NOT NULL, discount_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL, cash_received_cents INTEGER, change_cents INTEGER, customer_id TEXT REFERENCES customers(id), approval_id TEXT);
CREATE TABLE IF NOT EXISTS sale_lines (id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id), product_id TEXT NOT NULL REFERENCES products(id), name TEXT NOT NULL, qty REAL NOT NULL, unit TEXT NOT NULL, qty_base REAL NOT NULL, base_unit TEXT NOT NULL, unit_price_cents INTEGER NOT NULL, unit_cost_cents INTEGER NOT NULL, line_total_cents INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sale_voids (id TEXT PRIMARY KEY, sale_id TEXT NOT NULL UNIQUE REFERENCES sales(id), at TEXT NOT NULL, local_date TEXT NOT NULL, reason TEXT NOT NULL, by_id TEXT NOT NULL, approval_id TEXT);
CREATE TABLE IF NOT EXISTS stock_moves (id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), at TEXT NOT NULL, qty REAL NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('opening','purchase','sale','void','waste','count','trade_in','trade_out')), ref_id TEXT, unit_cost_cents INTEGER NOT NULL, by_id TEXT);
CREATE TABLE IF NOT EXISTS waste (id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), at TEXT NOT NULL, local_date TEXT NOT NULL, qty REAL NOT NULL, unit TEXT NOT NULL, entered_qty REAL NOT NULL, entered_unit TEXT NOT NULL, reason TEXT NOT NULL, cost_cents INTEGER NOT NULL, note TEXT, by_id TEXT NOT NULL, shift_id TEXT, approval_id TEXT);
CREATE TABLE IF NOT EXISTS purchase_orders (id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES suppliers(id), at TEXT NOT NULL, lines TEXT NOT NULL, est_total_cents INTEGER NOT NULL, note TEXT, status TEXT NOT NULL CHECK (status IN ('ordered','received','cancelled')), by_id TEXT NOT NULL, approval_id TEXT);
CREATE TABLE IF NOT EXISTS purchases (id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES suppliers(id), note_number TEXT NOT NULL, at TEXT NOT NULL, local_date TEXT NOT NULL, total_cents INTEGER NOT NULL, due_date TEXT NOT NULL, received_by TEXT NOT NULL, purchase_order_id TEXT, UNIQUE (supplier_id, note_number));
CREATE TABLE IF NOT EXISTS purchase_lines (id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL REFERENCES purchases(id), product_id TEXT NOT NULL REFERENCES products(id), qty REAL NOT NULL, unit_cost_cents INTEGER NOT NULL, line_total_cents INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS supplier_payments (id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL REFERENCES purchases(id), at TEXT NOT NULL, local_date TEXT NOT NULL, amount_cents INTEGER NOT NULL, method TEXT NOT NULL, shift_id TEXT, by_id TEXT NOT NULL, approval_id TEXT);
CREATE TABLE IF NOT EXISTS expenses (id TEXT PRIMARY KEY, at TEXT NOT NULL, local_date TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, amount_cents INTEGER NOT NULL, method TEXT NOT NULL, shift_id TEXT, by_id TEXT NOT NULL, approval_id TEXT);
CREATE TABLE IF NOT EXISTS customer_payments (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), at TEXT NOT NULL, local_date TEXT NOT NULL, amount_cents INTEGER NOT NULL, method TEXT NOT NULL, shift_id TEXT, by_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS price_changes (id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), at TEXT NOT NULL, old_price_cents INTEGER NOT NULL, new_price_cents INTEGER NOT NULL, reason TEXT, by_id TEXT NOT NULL, approval_id TEXT);
CREATE TABLE IF NOT EXISTS stock_counts (id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), at TEXT NOT NULL, local_date TEXT NOT NULL, counted_qty REAL NOT NULL, system_qty REAL NOT NULL, delta REAL NOT NULL, note TEXT, by_id TEXT NOT NULL, approval_id TEXT);
CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')), requested_by TEXT NOT NULL, requested_by_name TEXT NOT NULL, requested_role TEXT NOT NULL, channel TEXT NOT NULL, created_at TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT NOT NULL, preview TEXT NOT NULL, decided_by TEXT, decided_at TEXT, decision_note TEXT, result TEXT);
CREATE TABLE IF NOT EXISTS audit_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, role TEXT NOT NULL, channel TEXT NOT NULL, action TEXT NOT NULL, outcome TEXT NOT NULL, summary TEXT NOT NULL, payload TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS receipts (command_id TEXT PRIMARY KEY, hash TEXT NOT NULL, response TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS checkout_intents (
  id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('open','ack','cancel')), created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_checkout ON checkout_intents(actor_id) WHERE state='open';
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(local_date);
CREATE INDEX IF NOT EXISTS idx_sales_shift ON sales(shift_id);
CREATE INDEX IF NOT EXISTS idx_lines_sale ON sale_lines(sale_id);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  set_name TEXT NOT NULL,
  set_code TEXT,
  card_number TEXT,
  variant TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'EN',
  grading TEXT NOT NULL CHECK (grading IN ('raw','graded')),
  condition TEXT CHECK (condition IN ('NM','LP','MP','HP','DMG')),
  grader TEXT CHECK (grader IN ('PSA','BGS','CGC','SGC')),
  grade TEXT,
  cert_number TEXT,
  buy_cost_cents INTEGER NOT NULL,
  sticker_price_cents INTEGER NOT NULL,
  market_comp_cents INTEGER,
  comp_source TEXT,
  storage_kind TEXT CHECK (storage_kind IN ('case','binder','box')),
  storage_slot TEXT,
  photo_path TEXT,
  acquired_at TEXT NOT NULL,
  acquired_via TEXT NOT NULL CHECK (acquired_via IN ('opening','buy','trade','consignment')),
  status TEXT NOT NULL CHECK (status IN ('in_stock','sold','traded_out','damaged')),
  show_id TEXT REFERENCES shows(id)
);
CREATE TABLE IF NOT EXISTS card_photos (
  id TEXT PRIMARY KEY,
  card_id TEXT REFERENCES cards(id),
  file_path TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  image_data TEXT, extracted_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  show_id TEXT REFERENCES shows(id),
  shift_id TEXT REFERENCES shifts(id),
  details TEXT, projected_profit_cents INTEGER, target_pct INTEGER, quoted_by TEXT NOT NULL,
  quoted_role TEXT NOT NULL CHECK (quoted_role IN ('owner','cashier')),
  incoming_comp_cents INTEGER NOT NULL,
  incoming_credit_cents INTEGER NOT NULL,
  incoming_cash_cents INTEGER NOT NULL DEFAULT 0,
  outgoing_sticker_cents INTEGER NOT NULL,
  outgoing_cost_cents INTEGER,
  outgoing_cash_cents INTEGER NOT NULL DEFAULT 0,
  delta_cents INTEGER NOT NULL,
  suggested_counter_cash_cents INTEGER,
  decision TEXT NOT NULL CHECK (decision IN ('TAKE','COUNTER','PASS')),
  status TEXT NOT NULL CHECK (status IN ('quoted','pending_owner','approved','declined','completed','cancelled')),
  approval_id TEXT REFERENCES approvals(id),
  sale_id TEXT REFERENCES sales(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trade_lines (
  id TEXT PRIMARY KEY,
  trade_id TEXT NOT NULL REFERENCES trades(id),
  side TEXT NOT NULL CHECK (side IN ('in','out')),
  card_id TEXT REFERENCES cards(id),
  name TEXT NOT NULL, set_name TEXT, card_number TEXT, variant TEXT,
  grading TEXT, condition TEXT, grader TEXT, grade TEXT,
  comp_cents INTEGER NOT NULL,
  cost_cents INTEGER
);
CREATE TABLE IF NOT EXISTS shows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  venue TEXT,
  local_date TEXT NOT NULL,
  table_fee_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('planned','open','closed')),
  opened_at TEXT, closed_at TEXT, snapshot TEXT
);

CREATE TABLE IF NOT EXISTS show_expenses(expense_id TEXT PRIMARY KEY REFERENCES expenses(id),show_id TEXT NOT NULL REFERENCES shows(id));
CREATE TABLE IF NOT EXISTS show_buys(card_id TEXT PRIMARY KEY REFERENCES cards(id),show_id TEXT NOT NULL,shift_id TEXT NOT NULL, amount INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS unique_card_product ON cards(product_id);
CREATE UNIQUE INDEX IF NOT EXISTS one_show ON shows(status) WHERE status='open';
CREATE INDEX IF NOT EXISTS idx_moves_product ON stock_moves(product_id);
CREATE INDEX IF NOT EXISTS idx_waste_date ON waste(local_date);
CREATE INDEX IF NOT EXISTS idx_shifts_cashier ON shifts(cashier_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status);
`;

// Stock remains derived exclusively from stock_moves. Legacy cards already own a product.
export const backfillCatalog = `INSERT INTO catalog_units(product_id,card_id,kind)
  SELECT product_id,id,grading FROM cards WHERE NOT EXISTS
    (SELECT 1 FROM catalog_units u WHERE u.card_id=cards.id AND u.product_id=cards.product_id)`;

export function migrate(db) {
  const version=db.prepare("PRAGMA user_version").get().user_version;
  if(version>4)throw Error('A newer version of CardShow is required');
  if(version===4)return;
  if(version<2)migrateLegacy(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS catalog_units(
      product_id TEXT PRIMARY KEY NOT NULL REFERENCES products(id),
      card_id TEXT UNIQUE REFERENCES cards(id),
      kind TEXT NOT NULL CHECK(kind IN ('raw','graded','sealed')),
      CHECK ((kind='sealed')=(card_id IS NULL))
    )`);
    db.exec(backfillCatalog);
    if(db.prepare('PRAGMA table_info(sales)').all().find(c=>c.name==='shift_id').notnull)
      db.exec('ALTER TABLE sales ALTER COLUMN shift_id DROP NOT NULL');
    db.exec('PRAGMA user_version=4; COMMIT');
  }catch(err){db.exec('ROLLBACK');throw err}
}

function migrateLegacy(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const old = db.prepare("SELECT sql FROM sqlite_master WHERE name='stock_moves'").get().sql;
    if (!old.includes('trade_in')) {
      db.exec("ALTER TABLE stock_moves RENAME TO old_moves");
      db.exec(SCHEMA_TABLES);
      db.exec("INSERT INTO stock_moves SELECT * FROM old_moves; DROP TABLE old_moves; CREATE INDEX IF NOT EXISTS idx_moves_product ON stock_moves(product_id)");
    }
    for (const [table, columns] of Object.entries({
      sales:['show_id TEXT','trade_id TEXT','trade_credit_in_cents INTEGER DEFAULT 0'],
      shifts:['show_id TEXT']
    })) for (const col of columns) {
      if (!db.prepare('PRAGMA table_info('+table+')').all().some(r=>r.name===col.split(' ')[0]))
        db.exec('ALTER TABLE '+table+' ADD COLUMN '+col);
    }
    db.exec('PRAGMA user_version=2; COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}

const shiftGuard = (table) => `
CREATE TRIGGER IF NOT EXISTS ${table}_needs_open_shift BEFORE INSERT ON ${table}
WHEN NEW.shift_id IS NOT NULL AND (SELECT status FROM shifts WHERE id = NEW.shift_id) IS NOT 'open'
BEGIN SELECT RAISE(ABORT, 'shift is not open: closed shifts are immutable'); END;`;

export const SCHEMA_TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS catalog_card_insert AFTER INSERT ON cards
   BEGIN INSERT INTO catalog_units(product_id,card_id,kind) VALUES(NEW.product_id,NEW.id,NEW.grading); END;`,
  ...APPEND_ONLY.map((t) => `
CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} is append-only history'); END;
CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} is append-only history'); END;`),
  `
CREATE TRIGGER IF NOT EXISTS shifts_closed_immutable BEFORE UPDATE ON shifts WHEN OLD.status = 'closed'
BEGIN SELECT RAISE(ABORT, 'closed shifts are immutable'); END;
CREATE TRIGGER IF NOT EXISTS shifts_no_delete BEFORE DELETE ON shifts BEGIN SELECT RAISE(ABORT, 'shifts cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS approvals_decided_immutable BEFORE UPDATE ON approvals WHEN OLD.status <> 'pending'
BEGIN SELECT RAISE(ABORT, 'decided approvals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS approvals_no_delete BEFORE DELETE ON approvals BEGIN SELECT RAISE(ABORT, 'approvals cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS sale_voids_needs_open_shift BEFORE INSERT ON sale_voids
WHEN (SELECT s.status FROM sales x JOIN shifts s ON s.id = x.shift_id WHERE x.id = NEW.sale_id) IS NOT 'open'
BEGIN SELECT RAISE(ABORT, 'shift is not open: closed shifts are immutable'); END;`,
  ...['sales', 'expenses', 'waste', 'customer_payments', 'supplier_payments'].map(shiftGuard),
].join('\n');
