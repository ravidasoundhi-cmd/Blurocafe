# Bluroa Café App — Cloudflare Free Tier (Workers + D1)

One Worker serves the whole app (customer QR ordering, kitchen/bar SOP queue, counter
billing, inventory, loyalty, staff, owner admin) at **order.bluroacafe.com** — no muse.ai
link visible. Runs on the Workers **Free** plan: 100k requests/day, D1 5M reads /
100k writes per day, 5 GB storage. API requests are kept lean (indexed queries; daily
reports pre-computed by a cron trigger at 00:30 UTC).

## Files
```
src/index.js                  Worker: API, auth, permissions, cron (no build step)
src/app.html                  Frontend (embedded via text import; logo inlined)
schema.sql                    D1 schema
seed.sql                      Generated seed (93 menu items, 93 SOPs, 381 recipe lines…)
scripts/gen_seed.py           Regenerate seed.sql from content.json + SOP spreadsheet
scripts/set_owner_password.mjs  Set owner password hash in D1 (password never stored in code)
test/smoke.mjs                End-to-end smoke test against `wrangler dev`
wrangler.toml                 D1 binding DB, cron, custom-domain route (commented)
```

## Deploy (owner's existing Cloudflare account)
Prereqs: Node 18+, a Cloudflare API token (Workers + D1 edit) or `wrangler login`.

```bash
cd bluroa-cloudflare-app
npm install
export CLOUDFLARE_API_TOKEN=...        # or: npx wrangler login
export CLOUDFLARE_ACCOUNT_ID=...

# 1. Create the database, paste the printed database_id into wrangler.toml
npx wrangler d1 create bluroa-cafe     # choose APAC location hint if asked

# 2. Schema + seed (menu, SOPs, ingredients, recipes, users, rights, tables)
npm run db:schema
npm run db:seed

# 3. Set the OWNER password (seed contains only a placeholder hash).
#    Use the same password as the website admin. It is hashed locally;
#    only the SHA-256 hash is sent to D1.
node scripts/set_owner_password.mjs    # prompts; or OWNER_PASSWORD='...' node scripts/set_owner_password.mjs

# 4. Deploy to staging (workers.dev) and test
npm run deploy
# open https://bluroa-cafe-app.<account>.workers.dev/?table=1 and /?view=login

# 5. Go live on the brand domain:
#    a. Uncomment the routes line in wrangler.toml
#    b. npm run deploy   (creates the order.bluroacafe.com custom domain + DNS)
#    c. In Cloudflare dashboard, DISABLE the "Bluroa app order redirect"
#       Redirect Rule and delete the proxied A record order -> 192.0.2.1
#       (custom domain manages its own DNS). Keep the rule disabled for rollback.
#    d. Verify https://order.bluroacafe.com/?table=1 and /?view=login
```
Printed table QR codes need **no reprinting** — same URLs, now served directly.

## Logins
| User | Starter credential | Notes |
|---|---|---|
| `BluroaAdmin` (owner) | password set in step 3 | full admin, users & rights |
| `manager` | PIN `4444` | must change on first login |
| `cashier` | PIN `3333` | must change on first login |
| `kitchen` | PIN `2222` | must change on first login |

PINs/passwords are stored as salted SHA-256 hashes. 5 wrong attempts = 5-minute lock.
Sessions last 12 h; tablets auto-lock after 10 min idle (configurable in Settings).
Permissions are enforced **server-side** per role/module (0 none · 1 view · 2 edit ·
3 approve · 4 export); owner edits the matrix in Admin → Users & Rights, effective immediately.

## Local development & test
```bash
npm install
# temporarily set database_id in wrangler.toml to 00000000-0000-0000-0000-000000000000 for local D1
npm run db:schema:local && npm run db:seed:local
OWNER_PASSWORD='TestOwner#2026' node scripts/set_owner_password.mjs --local
npx wrangler dev --port 8787   # in another terminal:
node test/smoke.mjs            # 17 checks: order→kitchen→stock→bill→points→dashboard
```

## Regenerating seed data
```bash
python3 scripts/gen_seed.py workspace/bluroa-github-push/data/content.json \
  "workspace/user/files/FD161B6A-63C0-4599-96BE-3D1CAA71F851-Bluroa Menu SOP.xlsx" seed.sql
# requires openpyxl; prints items/phase/SOP/BOM counts
```
Seed uses INSERT OR REPLACE/IGNORE — re-running does not wipe orders/customers,
but it will overwrite menu/settings edits made in Admin. Prefer Admin edits after launch.

## Defaults (editable in Admin → Settings)
GST 5% included (CGST/SGST split shown) · loyalty 1 pt per ₹10, 1 pt = ₹0.50,
min 100 to redeem, 6-month expiry · pay-later tab limit ₹1,000 · pay-at-counter
(UPI/card/cash) is the default; online pay is clearly marked **test mode** until a
gateway (Razorpay/Cashfree) is connected · WhatsApp campaigns save templates but
sending stays off until a WhatsApp Business provider is connected.

## Backups & limits
- D1 point-in-time restore: 7 days (free). Weekly export recommended:
  `npx wrangler d1 export bluroa-cafe --remote --output=backup-$(date +%F).sql`
- Free caps reset 00:00 UTC (05:30 IST). At café scale (~400 orders/day) usage is
  well under caps; if approached, Workers Paid is $5/month (same code, no migration).
- QR images on the Admin QR page are generated via api.qrserver.com; the printed
  sheet already delivered remains valid. Menu photos are stock URLs — replace with
  real photography in Admin → Menu Editor.
<!-- Cloudflare Workers Builds deploy trigger -->
