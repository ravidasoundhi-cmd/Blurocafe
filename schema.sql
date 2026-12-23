-- Bluroa Café app — Cloudflare D1 schema (SQLite)
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories(id TEXT PRIMARY KEY, name TEXT NOT NULL, name_hi TEXT, sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS menu_items(
  id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL DEFAULT 'outlet-1', name TEXT NOT NULL, name_hi TEXT,
  category TEXT NOT NULL, section TEXT, station TEXT NOT NULL DEFAULT 'kitchen', -- bar|kitchen
  price INTEGER NOT NULL, description TEXT, veg TEXT DEFAULT 'veg', image TEXT,
  phase INTEGER NOT NULL DEFAULT 1, available INTEGER NOT NULL DEFAULT 1,
  featured INTEGER DEFAULT 0, sort INTEGER DEFAULT 0, target_mins INTEGER DEFAULT 8);
CREATE INDEX IF NOT EXISTS idx_menu_phase ON menu_items(phase,available,sort);
CREATE TABLE IF NOT EXISTS sops(item_id TEXT PRIMARY KEY REFERENCES menu_items(id), recipe TEXT, method TEXT, serveware TEXT, quality TEXT, plating TEXT, version INTEGER DEFAULT 1, updated_at TEXT);
CREATE TABLE IF NOT EXISTS ingredients(
  id INTEGER PRIMARY KEY AUTOINCREMENT, outlet_id TEXT NOT NULL DEFAULT 'outlet-1', name TEXT UNIQUE NOT NULL,
  unit TEXT NOT NULL DEFAULT 'g', stock REAL NOT NULL DEFAULT 0, min_level REAL DEFAULT 0,
  cost_per_unit REAL DEFAULT 0, supplier TEXT, lead_days REAL DEFAULT 2, est_daily_use REAL DEFAULT 0, expiry TEXT);
CREATE TABLE IF NOT EXISTS recipes(item_id TEXT NOT NULL REFERENCES menu_items(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL, PRIMARY KEY(item_id,ingredient_id));
CREATE TABLE IF NOT EXISTS stock_movements(id INTEGER PRIMARY KEY AUTOINCREMENT, ingredient_id INTEGER NOT NULL, delta REAL NOT NULL,
  kind TEXT NOT NULL, reason TEXT, actor TEXT, order_id INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_stock_ing ON stock_movements(ingredient_id,created_at);

CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, display_name TEXT,
  role TEXT NOT NULL, salt TEXT NOT NULL, pass_hash TEXT NOT NULL, must_change INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1, failed INTEGER DEFAULT 0, locked_until TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS role_rights(role TEXT NOT NULL, module TEXT NOT NULL, level INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(role,module));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS cafe_tables(id TEXT PRIMARY KEY, label TEXT NOT NULL, outlet_id TEXT DEFAULT 'outlet-1', active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY AUTOINCREMENT, mobile TEXT UNIQUE NOT NULL, name TEXT, email TEXT,
  points INTEGER NOT NULL DEFAULT 0, birthday TEXT, anniversary TEXT, consent INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS points_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER NOT NULL, delta INTEGER NOT NULL,
  reason TEXT, order_id INTEGER, expires_at TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS coupons(code TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'percent', value REAL NOT NULL, min_bill INTEGER DEFAULT 0, active INTEGER DEFAULT 1, expires TEXT);

CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, outlet_id TEXT DEFAULT 'outlet-1',
  table_id TEXT, channel TEXT DEFAULT 'qr', customer_id INTEGER, mobile TEXT, guest_token TEXT,
  status TEXT NOT NULL DEFAULT 'placed', -- placed|accepted|preparing|ready|served|paid|cancelled
  pay_mode TEXT DEFAULT 'counter', -- counter|tab|online_test
  subtotal INTEGER NOT NULL, discount INTEGER DEFAULT 0, points_redeemed INTEGER DEFAULT 0, points_value INTEGER DEFAULT 0,
  total INTEGER NOT NULL, gst_amount INTEGER DEFAULT 0, coupon TEXT, notes TEXT,
  stock_deducted INTEGER DEFAULT 0, points_credited INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status,created_at);
CREATE INDEX IF NOT EXISTS idx_orders_day ON orders(date(created_at),status);
CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id),
  item_id TEXT NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL, qty INTEGER NOT NULL, notes TEXT, station TEXT);
CREATE INDEX IF NOT EXISTS idx_oi_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, method TEXT NOT NULL,
  amount INTEGER NOT NULL, actor TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS feedback(id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER, rating INTEGER NOT NULL, comment TEXT,
  mobile TEXT, seen INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS staff(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, role TEXT, mobile TEXT, email TEXT,
  joined TEXT, active INTEGER DEFAULT 1, user_id INTEGER);
CREATE TABLE IF NOT EXISTS attendance(id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL, day TEXT NOT NULL,
  check_in TEXT, check_out TEXT, UNIQUE(staff_id,day));
CREATE TABLE IF NOT EXISTS shifts(id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL, day TEXT NOT NULL, start TEXT, end TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS leave_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL, from_day TEXT, to_day TEXT,
  kind TEXT, reason TEXT, status TEXT DEFAULT 'pending', decided_by TEXT, created_at TEXT DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS campaigns(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, template TEXT, trigger_kind TEXT,
  offer_code TEXT, budget_cap INTEGER DEFAULT 0, active INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS daily_aggregates(day TEXT PRIMARY KEY, revenue INTEGER DEFAULT 0, orders INTEGER DEFAULT 0,
  discounts INTEGER DEFAULT 0, refunds INTEGER DEFAULT 0, cash INTEGER DEFAULT 0, upi INTEGER DEFAULT 0, card INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS day_close(day TEXT PRIMARY KEY, expected_cash INTEGER, counted_cash INTEGER, upi INTEGER, card INTEGER, note TEXT, actor TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS alerts(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, message TEXT, seen INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
