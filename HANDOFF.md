# P Awards – Page Builder · Dev Handoff

A small web app for building award fan-vote pages. Staff log in to a builder at `/admin`, pick a template or start blank, fill in a form while a live preview updates, and publish. Each page gets one public link:

```
https://<your-server>/vote/<link-name>
```

That link is the only public part of the site. It can be pasted into the apps or embedded in an iframe.

- **Stack:** Node.js 20+. Install the locked dependencies with `npm ci`.
- **Storage:** Production uses MariaDB and the PAYSITE object bucket. Local development can use files in `data/`. See the deployment section of `awards-page/README.md` for environment settings and legacy migration.
- **Size:** about 4,800 lines of plain JavaScript, plus HTML and CSS.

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

```bash
cd awards-page
npm ci
cp .env.example .env     # set username= and password= (the owner login)
npm start                # or: npm run dev  (restarts when code changes)
```

Open `http://localhost:3000/admin` and log in with the `.env` details.

## Settings (`.env`)

| Key | What it does |
| --- | --- |
| `username`, `password` | Owner login. Always an Admin, and can't be changed or removed in the builder |
| `PORT` | Port to listen on (default 3000) |
| `BASE_URL` | Public address, e.g. `https://vote.example.com`. Used to show full vote links in the builder |
| `COOKIE_SECURE` | `true` when served over https |

On hosts without a `.env` file, use the environment variables `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `PORT` and `BASE_URL` instead.

---

## What it does

| Area | Summary |
| --- | --- |
| **Dashboard** | Totals, "Voting closes soon" and "Voting just closed" lists, and a searchable table of every vote page |
| **Page editor** | A **Fields** tab (content) and a **Design** tab (layout, fonts, colors). Live preview in Desktop / Phone size. Draft or Published, with discard changes |
| **Templates** | Blank, plus 7 ready-made looks: Classic Gold, Red Carpet, Neon Night, Clean Light, Awards Season (3 shows), Winners Showcase, Last Call |
| **Awards per page** | Up to 6 award shows on one page. Each has its own deadline countdown, official ballot link, nominations and how-to-vote steps |
| **After the deadline** | The page switches itself to a "Voting has closed" version with winning scenes and the awards list, or keeps its layout with "Voting closed" buttons |
| **Badges** | Draws nominee badges (laurels and medal) in the browser. Download a 2400px PNG or show them on the page |
| **Awards history** | One shared list of wins and nominations, used by every page's "Winning scenes" and "Our awards" sections |
| **Assets** | One shared image library with folders, duplicate detection, a "where it's used" list, and protection against deleting images still in use |
| **Users** | Admin and User accounts. Users can't delete pages or manage accounts |
| **Look** | P Awards branding; light by default with a dark mode switch, remembered per browser |

---

## Code map

```
server.js          routes, login and sessions, CSRF check, security headers
lib/env.js         reads .env
lib/page.js        page fields, defaults, validation, fonts list, deadline time zones
lib/render.js      turns a saved page into the public vote page HTML
lib/store.js       saves pages as data/pages/<link-name>.json
lib/history.js     shared awards history (data/history.json)
lib/assets.js      image library (data/assets/)
lib/users.js       builder accounts (data/users.json)
lib/templates.js   the "+ New page" templates
lib/seed.js        generic example page on first start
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

## Before going live

1. **Use https.** Put the app behind a proxy or host that provides https, then set `COOKIE_SECURE=true` and `BASE_URL`.
2. **For file-backed deployments, keep `data/` on persistent storage** (a volume on Render, Railway, Fly.io and similar hosts). Otherwise every redeploy loses all pages.
3. **Back up production storage.** Include the database and the awards object prefix. File-backed deployments need a backup of `data/`.
4. **Expect logouts on restart.** Builder logins are kept in memory, so a restart or redeploy logs everyone out of the builder. Accounts stay, and public vote links aren't affected. If you run several instances, move sessions to a shared store first.
5. **Run a single instance.** Sessions, preview tokens and the write queue are process-local.
6. **Embedding:** vote pages can be put in an iframe. The builder can't be framed.

## Moving existing content from the current server

Copy the `data/` folder from the current server into `awards-page/` on the new one, keeping these paths:
- `data/pages/`
- `data/history.json`
- `data/assets/`
- `data/users.json`

Then set a new `.env`. All existing pages, images and accounts carry over.
