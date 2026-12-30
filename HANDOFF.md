# P Awards – Page Builder · Dev Handoff

A small web app for building award fan-vote pages. Staff log in to a builder at `/admin`, pick a template or start blank, fill in a form while a live preview updates, and publish. Each page gets one public link:

```
https://awards.paysite.com/vote/<link-name>
```

That link is the only public part of the site. It can be pasted into the apps or embedded in an iframe.

**Live now:** the builder runs at https://awards.paysite.com/admin. A push to `main` on [RizelleYPP/awards-builder](https://github.com/RizelleYPP/awards-builder) deploys it. `GET /healthz` answers `ok` when it's up.

- **Stack:** Node.js 20.9+ (needed by `sharp`, which prepares SVGs for sharing). Install the locked dependencies with `npm ci`.
- **Storage:** Production uses MariaDB and the PAYSITE object bucket. Local development can use files in `data/`. See the deployment section of `awards-page/README.md` for environment settings and legacy migration.
- **Size:** about 7,000 lines of plain JavaScript, HTML and CSS.
- **Tests:** `npm test` in `awards-page/` (Node's built-in test runner, no extra packages). Run it before every push.

The full feature guide is in `awards-page/README.md`. This document covers setup, structure and what to look at before going live.

---

## Package contents

| Path | What it is |
| --- | --- |
| `awards-page/server.js` | HTTP server, routes, login, sessions, security headers |
| `awards-page/lib/` | Server logic (see "Code map" below) |
| `awards-page/admin/` | The builder UI and login page (plain HTML, CSS and JS) |
| `awards-page/brand/` | P Awards logo: SVG + PNG, a white version for dark backgrounds, and the P icon |
| `awards-page/.env.example` | Settings template. Copy it to `.env` |
| `awards-page/README.md` | Full guide to every builder feature |

**Not included, on purpose:**
- `.env`: the live owner login. Make a new one from `.env.example`.
- `data/`: live pages, history, uploaded images and account password hashes. The server creates `data/` on first start, with one generic example draft page.
- The earlier single-page XMA / AVN vote landing page and its assets. The builder replaces it: pages like that are now made in the builder, for example from the **Awards Season** template.

---

## Run it locally

Follow the [local setup guide for Rizelle and Claude](README.md). It includes the local login settings and the command to start the builder.

## Settings (`.env`)

| Key | What it does |
| --- | --- |
| `username`, `password` | Owner login. Always an Admin, and can't be changed or removed in the builder |
| `PORT` | Port to listen on (default 3000) |
| `BASE_URL` | Public address, e.g. `https://vote.example.com`. Used to show full vote links in the builder |
| `COOKIE_SECURE` | `true` when served over https |

On hosts without a `.env` file, use the environment variables `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `PORT` and `BASE_URL` instead.

The hosted site also needs these environment variables (details in the deployment section of `awards-page/README.md`):

| Keys | What they're for |
| --- | --- |
| `AWARDS_DB_NAME`, `AWARDS_DB_USER`, `AWARDS_DB_PASSWORD`, and `AWARDS_DB_SOCKET` or `AWARDS_DB_HOST` | MariaDB storage. Without `AWARDS_DB_NAME` the app uses files in `data/` |
| `AWARDS_S3_BUCKET`, `AWARDS_S3_REGION`, `AWARDS_S3_ENDPOINT`, `AWARDS_S3_KEY`, `AWARDS_S3_SECRET` | Library images in the PAYSITE object bucket. Shared images are served from `https://thumbs.paysite.com/awards-builder/assets/` |
| `AWARDS_HCAPTCHA_SITE_KEY`, `AWARDS_HCAPTCHA_SECRET` | The human check on the hosted login page. `npm run local` skips it |

---

## What it does

| Area | Summary |
| --- | --- |
| **Dashboard** | Totals, "Voting closes soon" and "Voting just closed" lists, and a searchable table of every vote page. Admins also get a Users card, each page's owner and **Copy to user** |
| **Page editor** | A **Fields** tab (content), a **Design** tab (layout, fonts, colors) and a **History** tab. Live preview in Desktop / Phone size. Draft or Published, with discard changes. Page settings include the link name, browser tab title and tab icon (favicon) |
| **Simple / Advanced** | Simple shows only the Fields tab, plus Match a site's look, Timer & nominations and Steps & footer alignment. Advanced adds Design, History and Badges. Admins always have Advanced; for each User an admin turns it on. The server keeps the design settings when a Simple-only account saves, except the countdown's position and alignment, the timer and nominations widths, the steps' and footer's alignment, and what Match a site's look changed |
| **Page owners** | Each User sees and edits only the pages they made. Admins see every page and can hand someone a draft copy with **Copy to user**. Pages with no owner ("Admins only") are visible to admins only |
| **Share strip and card** | Heading, line, X post text and "View our nominations here" text, all editable. **Get text from a site** copies a site's share title, text and picture. Published pages carry Open Graph / X card tags. The shared vote link ends in `?c=<code>`, which changes when the card changes so X shows the new card |
| **Match a site's look** | Design tab, or the Fields tab in Simple mode: reads a site's colors, fonts, logo and tab icon and fills in the ones ticked, with Undo (nothing saved until Save) |
| **Templates** | Blank, plus 7 ready-made looks: Classic Gold, Red Carpet, Neon Night, Clean Light, Awards Season (3 shows), Winners Showcase, Last Call |
| **Awards per page** | Up to 6 award shows on one page. Each has its own deadline countdown, official ballot link, nominations and how-to-vote steps |
| **After the deadline** | The page switches itself to a "Voting has closed" version with winning scenes and the awards list, or keeps its layout with "Voting closed" buttons |
| **Badges** | Draws nominee badges (laurels and medal) in the browser. Download a 2400px PNG or show them on the page |
| **Awards history** | One shared list of wins and nominations, used by every page's "Winning scenes" and "Our awards" sections |
| **Assets** | One shared image library with folders, duplicate detection, a "where it's used" list, and protection against deleting images still in use |
| **Users** | Admin and User accounts. Users can't delete pages, copy pages to others or manage accounts. Users can edit the shared awards history |
| **Look** | P Awards branding; light by default with a dark mode switch, remembered per browser |

---

## Code map

```
server.js          routes, login and sessions, CSRF check, security headers, share card picture
lib/env.js         reads .env and the hosted environment variables
lib/records.js     storage: MariaDB when AWARDS_DB_NAME is set, otherwise files in data/; the write queue
lib/objects.js     image files: the object bucket, or data/assets/ locally
lib/page.js        page fields, defaults, validation, fonts list, deadline time zones
lib/render.js      turns a saved page into the public vote page HTML (and its share card tags)
lib/store.js       vote pages: save, rename, owner, last-saved time (used to refuse stale saves)
lib/history.js     shared awards history, with a version so stale saves are refused
lib/assets.js      image library
lib/imageSlots.js  which page fields hold images
lib/users.js       builder accounts
lib/sessions.js    login sessions (Remember me)
lib/captcha.js     hCaptcha check on the hosted login
lib/linkPreview.js safe fetching of other sites (Get text), public addresses only
lib/siteStyle.js   reads a site's colors, fonts, logo and tab icon (Match a site's look)
lib/icon.js        recognises site icons, turns .ico into PNG
lib/shareCard.js   makes the 1200 × 630 share card picture (raise VERSION when its look changes)
lib/templates.js   the "+ New page" templates
lib/seed.js        generic example page on first start
sql/schema.sql     database tables
test/              npm test
admin/index.html   builder shell
admin/admin.js     builder UI: dashboard, editor, history, assets, users
admin/badge.js     badge drawing
admin/admin.css    builder styles, light and dark
admin/theme.js     light/dark switch
admin/login.*      login page
```

**Adding things:**
- **Template:** add an entry to `TEMPLATES` in `lib/templates.js`, then restart.
- **Heading or body font:** add it to `FONTS` or `BODY_FONTS` in `lib/page.js`.

## Routes

| Route | Access |
| --- | --- |
| `GET /vote/<link-name>` | Public. Published pages only; drafts show "page not available" |
| `GET /media/<id>.<ext>` | Public. Library images, with long-lived cache |
| `GET /admin`, `/admin/login` | Builder and login |
| `/admin/api/*` | Builder API. Login required; some actions are Admin only |
| `GET /admin/preview/<id>` | The builder's live preview, a short-lived page (10 minutes) |
| `GET /healthz` | Health check, returns `ok` |

---

## Security, as built

- **Passwords:** stored as scrypt hashes only, at least 10 characters. Login checks take the same time whether or not the username exists.
- **Login lockout:** after 8 failed logins a sign-in is locked for a short time.
- **Sessions:** a random token in an HttpOnly cookie. The user's level is checked again on every request, so turning someone off or changing their level applies right away.
- **Cross-site requests:** writes must be JSON with a same-site `Origin`, which blocks forged form posts.
- **Content-Security-Policy:**
  - Builder: scripts only from the site itself, and it can't be framed.
  - Vote pages: no outside scripts.
  - Library files are served sandboxed, so an uploaded SVG can't run code.
- **Uploads:** PNG, JPG, WebP, GIF or SVG up to 2 MB each. The type is checked from the file's contents, not its name.
- **Reading other sites** (Get text, Match a site's look): only `http`/`https` on ports 80 and 443, no logins in the link, public addresses only (checked again on every redirect and connection, so a site can't point the server at itself or the internal network), a few seconds' limit and a size cap.
- **Hosted login:** hCaptcha check, plus the lockout above.
- **Site icons:** `.ico` files are read by our own small parser (`lib/icon.js`) with size limits, and stored as PNG.
- **Dependencies:** run `npm audit --omit=dev` now and then. `sharp` reads SVGs copied from other sites, so keep it up to date.
- **Page access:** checked on the server for every request, not just hidden in the UI.

## Running it

The live site already does 1–3 and 5. Keep them true if it moves to another host.

1. **Use https.** Put the app behind a proxy or host that provides https, then set `COOKIE_SECURE=true` and `BASE_URL`.
2. **For file-backed deployments, keep `data/` on persistent storage** (a volume on Render, Railway, Fly.io and similar hosts). Otherwise every redeploy loses all pages.
3. **Back up production storage.** Include the database and the awards object prefix. File-backed deployments need a backup of `data/`.
4. Builder sessions survive restarts. A regular login lasts 12 hours. Selecting **Remember me** keeps that device signed in for 30 days. Logout revokes its session.
5. **Run a single instance.** Preview tokens and the write queue are process-local.
6. **Embedding:** vote pages can be put in an iframe. The builder can't be framed.
7. **Before pushing:** run `npm test`, try the change on a local copy (`npm run local`), then push to `main`. Server changes (`server.js`, `lib/`) need a restart locally; builder files in `admin/` are served fresh.

**Known limits:**
- Two people editing the *same vote page*: the second save is refused with `409` and `stale: true`, and the builder asks whether to replace the other version (`__replace: true`) or keep it. Changes aren't merged. The shared awards history also refuses a stale save, and asks for a reload.
- Changing a page's link name breaks the old link: there's no redirect.
- X keeps a link's card for days. Share with the vote page's **Share on X** or **Copy page link** button so the link carries the current card code. The picture is fitted to 1200 × 630 when a published page is saved, and at startup for published pages that don't have one yet. If it can't be made, the log says "Share picture not made" and the original is used.
- The site is behind Cloudflare. If share cards stop showing, check that `/vote/*` isn't giving link-preview bots such as Twitterbot a challenge (`403` with `cf-mitigated: challenge`). This happened in December 2026.
- Vote counts aren't tracked: fans vote on each show's own ballot site.

## Moving content from a file-backed copy

The live site imports a `data/` folder into the database once, on its first database start (see the README's deployment section). For another file-backed copy, copy the `data/` folder from the current server into `awards-page/` on the new one, keeping these paths:
- `data/pages/`
- `data/history.json`
- `data/assets/`
- `data/users.json`

Then set a new `.env`. All existing pages, images and accounts carry over.
