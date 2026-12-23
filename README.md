# Bluroa Café Website — Go Live Guide (GitHub + bluroacafe.com)

This folder is your complete Bluroa Café website. No coding or build step is needed.
Upload these files to GitHub, turn on GitHub Pages, point your name.com domain
**bluroacafe.com** at it, and your site is live. You edit content anytime from
**bluroacafe.com/admin.html**.

What's inside:

- `index.html`, `styles.css`, `app.js` — the public website (Home, About, Menu, Contact)
- `admin.html`, `admin.js` — your admin panel
- `data/content.json` — ALL editable content: menu (93 items with prices), locations,
  promotions, gallery, social links, page text
- `assets/logo.svg` — your Bluroa logo
- `CNAME` — already set to `bluroacafe.com` (do not rename or delete)
- `robots.txt`, `sitemap.xml`, `.nojekyll` — search-engine / hosting helpers

---

## A. Put the website on GitHub (10 minutes, once)

1. Go to **github.com** and create a free account (or sign in).
2. Click **+** (top right) → **New repository**.
3. Repository name: `bluroa-cafe-website` · choose **Public** · do **not** tick
   "Add a README" · click **Create repository**.
4. Unzip `bluroa-cafe-website-github.zip` on your computer.
5. In your new repo, click **Add file → Upload files**.
6. Drag **all the unzipped files and folders** (`index.html`, `admin.html`, `app.js`,
   `admin.js`, `styles.css`, `CNAME`, `robots.txt`, `sitemap.xml`, `.nojekyll`,
   the `data` folder and the `assets` folder) into the upload box.
   - Important: upload the *contents*, not a single outer folder. `index.html`
     must sit at the top level of the repo.
   - If `.nojekyll` is hidden on your computer, that's fine — the site works without it.
7. Click **Commit changes**.

## B. Turn on GitHub Pages

1. In your repo, go to **Settings → Pages** (left sidebar).
2. Under **Build and deployment → Source**, choose **Deploy from a branch**.
3. Branch: **main**, folder: **/ (root)** → click **Save**.
4. Wait 1–2 minutes, refresh the page. Your site is now live at
   `https://YOUR-USERNAME.github.io/bluroa-cafe-website/`
   (replace YOUR-USERNAME with your GitHub username). Open it and check it works.

## C. Connect your domain bluroacafe.com (name.com)

Do step C1 **before** changing DNS.

### C1. Tell GitHub about the domain

1. Repo → **Settings → Pages → Custom domain**.
2. Type `bluroacafe.com` → **Save**. (The `CNAME` file in this package already
   contains the same domain, so GitHub will accept it.)

### C2. Point name.com DNS at GitHub

1. Sign in at **name.com → My Domains → bluroacafe.com → DNS Records**
   (sometimes called "Manage DNS Records").
2. Delete any existing **parking, forwarding, or A/CNAME records for `@` and `www`**
   that name.com added by default. (Leave email/MX records alone if you use email
   on this domain.)
3. Add these **four A records** — Host: `@` (or leave blank if name.com shows blank
   for the root), Type: **A**, one record each:
   - `185.199.108.153`
   - `185.199.109.153`
   - `185.199.110.153`
   - `185.199.111.153`
4. Add one **CNAME record** — Host: `www`, Type: **CNAME**, Answer/Value:
   `YOUR-USERNAME.github.io` (your GitHub username, **without** the repo name).
5. Optional but recommended — add four **AAAA records**, Host `@`:
   - `2606:50c0:8000::153`
   - `2606:50c0:8001::153`
   - `2606:50c0:8002::153`
   - `2606:50c0:8003::153`
6. Save. DNS usually updates in minutes, sometimes up to 24 hours.
7. Back in GitHub **Settings → Pages**: when the domain check passes, tick
   **Enforce HTTPS**. If it's greyed out, wait for DNS/HTTPS to finish
   (can take up to a few hours) and try again.
8. Visit **https://bluroacafe.com** and **https://www.bluroacafe.com** —
   both should show your site (www redirects to the main domain).

## D. Edit your website content (admin panel)

Your admin panel lives at **https://bluroacafe.com/admin.html**
(linked as "Admin" in the website footer).

### D1. One-time: create your GitHub token

The admin panel saves changes straight into your GitHub repo, so it needs a
personal token that can *only* edit this one repo:

1. GitHub → click your profile photo → **Settings → Developer settings →
   Personal access tokens → Fine-grained tokens → Generate new token**.
2. Name it `Bluroa website admin`, set an expiry (e.g. 1 year).
3. **Repository access:** "Only select repositories" → choose `bluroa-cafe-website`.
4. **Repository permissions → Contents:** set to **Read and write**. Nothing else.
5. **Generate token** and copy it. You won't see it again — store it safely.
   **Never share this token with anyone.**

### D2. Edit and publish

1. Open **bluroacafe.com/admin.html**.
2. Fill in GitHub username, repository `bluroa-cafe-website`, branch `main`,
   and paste your token. (It's remembered only in that browser tab.)
3. Click **Load latest from GitHub**.
4. Edit anything: page text, social links, WhatsApp number, locations,
   promotions, gallery, menu items/prices/images, Phase 1/2, featured items.
5. Click **Save & Publish to GitHub**. Your live site updates in about a minute.

### D3. No-token fallback (export / import)

- **Export content.json** downloads the edited content file. In GitHub, open
  repo → `data` folder → `content.json` → **Add file → Upload files** (or the
  pencil/edit icon) → replace it with the downloaded file → **Commit changes**.
- **Import JSON** loads a previously exported `content.json` back into the admin.

> Security note: anyone can *view* admin.html, but without your token nobody can
> save changes to your site. Keep the token private and renew it before it expires.

## E. Launch checklist (fill in closer to launch)

In the admin panel, before announcing the site:

- [ ] Locations: outlet address, phone, WhatsApp number, opening hours, Google Maps link, status (Open / Opening Soon)
- [ ] Settings: WhatsApp number (this switches all WhatsApp buttons from the Contact page to real WhatsApp chat links), contact email
- [ ] Confirm the Facebook link opens your correct Page (currently facebook.com/bluroacafe — change it in Settings if your handle differs). Instagram is already linked to @bluroacafe.
- [ ] Menu: check prices; publish Phase 2 items when ready (change Phase/Availability in admin)
- [ ] Replace stock placeholder food images with your real café photography (paste each photo's URL in the item's Image URL field; gallery and hero images too)
- [ ] Enquiry delivery: add your WhatsApp number (enquiries open in WhatsApp) **or** create a free form at formspree.io and paste its endpoint in Settings → Formspree endpoint (enquiries then arrive by email)
- [ ] Test on your phone: menu search, category tabs, social icons, enquiry form
- [ ] Later: add Google Analytics 4 and Google Search Console (submit `https://bluroacafe.com/sitemap.xml`)

## F. Alternative: Netlify or Vercel instead of GitHub Pages

1. Create a free account at **netlify.com** → **Sites → Add new site → Deploy manually**,
   and drag this whole folder onto the page. (Vercel: **vercel.com → Add New → Project**,
   import the GitHub repo instead.)
2. In the site's **Domain settings**, add `bluroacafe.com` and follow their DNS
   instructions at name.com (they'll give you the exact records).
3. Note: if you deploy by drag-and-drop, admin "Save to GitHub" won't update that
   copy — use the GitHub repo as the source (Netlify/Vercel can auto-deploy from
   the repo), or re-upload the folder / `data/content.json` after edits.

## G. Troubleshooting

- **404 page on GitHub Pages:** check Settings → Pages source is branch `main`,
  folder `/ (root)`, and `index.html` is at the repo top level (not inside a subfolder).
- **Custom domain error / CNAME mismatch:** the `CNAME` file must contain exactly
  `bluroacafe.com`, and the same domain must be entered in Settings → Pages.
- **Domain not loading yet:** DNS can take minutes to 24 hours. Check the four A
  records and the `www` CNAME at name.com; remove old parking/forwarding records.
- **Enforce HTTPS greyed out:** wait for GitHub to finish the domain check and
  issue the certificate (up to a few hours after DNS is correct), then tick it.
- **Admin save fails 401/403:** token is wrong, expired, or missing
  **Contents: Read and write** for this repo. Create a fresh fine-grained token.
- **Admin save fails 409:** the content changed since you loaded it. Click
  **Load latest from GitHub**, redo your edit, and save again.
- **Menu images look generic:** they are stock placeholders — replace them with
  real Bluroa photos via each item's Image URL in the admin.
- **WhatsApp button opens Contact page:** add your WhatsApp number in
  Admin → Settings (digits with country code, e.g. `9198XXXXXXXX`) and publish.
