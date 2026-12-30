# Awards Page

Build award fan-vote pages from a form, see them live as you edit, and publish each one at a single public link:

```
https://awards.paysite.com/vote/<link-name>
```

The live builder is at https://awards.paysite.com/admin (a push to `main` deploys it). That link is the only public part of the site. Paste it into your apps, or embed it in an iframe. Everything else (`/admin`) needs a login: the owner login from `.env`, or an account made on the **Users** screen.

- Node.js 20 or newer
- Production uses MariaDB/MySQL for builder records and S3-compatible object storage for library images. Local development can use the JSON and image files in `data/`.

Hosted sign-in requires the service environment variables `AWARDS_HCAPTCHA_SITE_KEY` and `AWARDS_HCAPTCHA_SECRET`. Use `npm run local` for local password sign-in and disk storage. Production stores only session-token hashes in the database.

## Run it locally

Follow the [local setup guide for Rizelle and Claude](../README.md). It includes the local login settings and the command to start the builder.

## .env

| Key | What it does |
| --- | --- |
| `username` | Owner login name (always an Admin) |
| `password` | Owner password |
| `PORT` | Port to listen on (default 3000) |
| `BASE_URL` | Public address of the server, e.g. `https://vote.example.com`. Used to show the full vote link in the builder. Leave empty to use the address you opened the admin at. |
| `COOKIE_SECURE` | `true` when served over https |

On hosts where you can't upload a `.env` file, set `ADMIN_USERNAME` / `ADMIN_PASSWORD` (and `PORT`, `BASE_URL`) as environment variables instead.

## Users

The `.env` login is the **owner**: always an Admin, can't be changed or removed in the builder (so there's always a way in). To change it, edit `.env` and restart.

Admins add more people on the **Users** screen (sidebar):

| Level | Can do |
| --- | --- |
| **Admin** | Everything, plus deleting vote pages and managing users |
| **User** | Make and edit their own vote pages, badges and the awards history, and publish. Can't delete pages or open the Users screen |

**Each User has their own vote pages.** A new User starts with none. Users see and edit only the pages they made (their dashboard, page list and Badges screen show just those). Admins see every page, with its owner's name on the dashboard. To give a User a page, an admin uses **Copy to user** (on the dashboard row, or next to **Duplicate** in the editor): it makes a draft copy that belongs to the chosen account, with the link name `<page>-<username>` (tidied to lowercase letters, numbers and dashes; `-2`, `-3`… is added if it's taken), and leaves the original as it is. Only admins can copy pages to other people. Pages made before page owners existed, and the example page, have no owner ("Admins only"), so only admins see them. If an account is deleted, its pages stay and only admins see them (owner shows "Deleted account"). The awards history and the image library are still shared by everyone.

- **Add an account**: username, optional name, password (**Generate** makes a strong one) and level. Afterwards a panel shows the login details once, with **Copy login details** (builder link, username and password, ready to paste into a private message). The same panel appears after **Reset password**.
- Each account: change its level, **Reset password**, **Turn off** (logs them out and blocks logging in until turned back on) or **Delete**. Changes apply right away, even to someone already logged in.
- You can't lower, turn off or delete your own account; another admin has to.

**Simple and Advanced mode**

- **Simple** shows only a page's **Fields** tab: link and status, top of page, awards, nominations, how to vote and the share strip, plus **Match a site's look** (copies a site's colors, fonts, logo and tab icon), which sits right after Link & status, and **Timer & nominations** (the countdown box's position and alignment, and the width of both boxes), which sits between **Top of page** and **Awards on this page**, and **Steps & footer alignment** (two sections of the Design tab in one), which sits right above **Share strip**.
- **Advanced** adds the **Design** and **History** tabs and the **Badges** screen.
- Admins always have Advanced. For each User, an admin ticks **Advanced mode** on the Users screen (or when adding the account); without it they only get Simple.
- Anyone allowed Advanced can switch between the two with **Simple / Advanced** at the top right (remembered in each browser).
- The server enforces it: when a Simple-only account saves a page, its design, colors, header, badges and History settings stay as they were. The exceptions are the countdown's position and alignment, and what **Match a site's look** changed: only the parts that were ticked (colors, fonts, logo, tab icon) are saved.
- Everyone except the owner can **Change password** from the top bar (needs their current password).
- Passwords are stored only as scrypt hashes in `data/users.json`; at least 10 characters.

## Using the builder

The builder is light by default; the moon button at the top right switches it to dark (remembered in each browser). The P Awards logo files (SVG for any size, PNG, white version for dark backgrounds, and the P icon) are in `brand/`.

### Templates

Ready-to-use starting points (in `lib/templates.js`). Each is a complete page with sample text, colors, fonts and awards, and everything can be changed afterwards. No images are included, so each one works without uploads.

| Template | Look |
| --- | --- |
| **Classic Gold** | Dark and gold, bold headline left, award logo right |
| **Red Carpet** | Black and red, centered, big condensed headline, a silver nominee badge under the headline |
| **Neon Night** | Deep purple and hot pink, modern type in normal case |
| **Clean Light** | Light background, serif headings, narrow and centered |
| **Awards Season** | Three award shows on one page, each with its own color; visitors pick a show |
| **Winners Showcase** | Winning scenes and Our awards turned on, steps off, a nominee badge next to a nomination |
| **Last Call** | Black and yellow, compact, no steps: for the final days of voting |

Deadlines in a template are set a few weeks from the day you use it (Last Call: 3 days), so the countdown shows right away. To add your own template, add an entry to `TEMPLATES` in `lib/templates.js` and restart.

The builder opens on the **Dashboard**: totals (vote pages, awards open for voting, next deadline, awards history; the last two are clickable), a "Voting closes soon" list (deadlines within 7 days), a "Voting just closed" list (last 30 days) with **Add to awards history** (opens that page at the History tab) or a ✓ when its show is already in the history, and a table of every vote page, last saved first, with its status, awards, next deadline, badges and last save, plus Edit / Copy link / Open buttons. Click a row to open the page. With more than 4 pages you can search and filter Live / Drafts. Admins also get a **Users** card: how many builder accounts there are (as on the Users screen, the owner included), how many are active and how many are turned off; click it to open Users. For admins the sidebar's **Vote pages** list is grouped by owner: **Your pages** first, then each User's pages, then **Admins only**. The **Dashboard** link at the top of the sidebar brings you back to it. Vote counts aren't shown: votes are cast on each award show's own ballot site.

1. **+ New page** opens the template picker: start from a **Blank page** or one of the ready-made templates below (each card shows a live preview). Either way you get a draft.
2. Fill in the sections. The preview on the right updates as you type (Desktop / Phone). Click **‹ Hide** (top right of the settings) for a bigger preview, and **› Show settings** to bring them back; a red dot on it means unsaved changes.
3. Turn on **Published** and **Save**. The link at the top now works; use **Copy** to grab it. Changed your mind? **Discard changes** (next to Save, shown while you have unsaved edits) puts the page back to its last saved version.

The settings are split into two tabs.

**Fields tab**

- **Link & status**: link name (the `<link-name>` in the URL), published on/off, browser tab title, **browser tab icon** (the favicon, optional: a simple square image, at least 180 × 180; it's also the icon when someone adds the page to a phone's home screen, except SVGs)
- **Top of page**: eyebrow, headline, intro
- **Awards on this page**: one page can hold up to 6 award shows (for shows that run at the same time). Use **+ Add award**, click an award to edit it, and move or remove it. Each award has its own:
  - **Award details**: full and short name, year, official ballot link, voting deadline with time zone (countdown; buttons switch to "Voting closed" by themselves when it passes), award logo (or an automatic badge), and an optional small logo for its button
  - **Nominations**: any number, reorderable. Put the scene URL in **Note** and the nominee name becomes an underlined link to it (opens in a new tab; the address itself isn't shown); other notes show as plain text after the name. An optional **Voting page link** adds a **Vote** button to that nomination, which opens its own page on the ballot site; it goes away when voting closes. When an award has two or more nominations and all of them have a link, the **Cast your vote** button under the countdown is hidden (the one under the steps stays)
  - **How to vote**: optional "Step by step" section (switch it off to hide the steps); steps with up to 12 optional screenshots each, shown whole under the step's text: if one is wide (about twice as wide as it is tall, or more) or a step has several, the steps run down the page instead of in columns; several sit side by side where they fit, and tall ones are kept to a sensible height. With two or more nominations, each screenshot can be tied to one: its screenshots then share a row under the category and nominee; `**bold**` supported
- **Share strip**: show/hide; **Get text from a site** (optional) with a **Get text** button, which reads that site's share title and description (its Open Graph tags, or its page title and description) and fills the heading, the line under it and the X post text, without changing what gets shared; the strip's heading and line (empty = "Voted? Tell your followers" and the usual line); the **Post text for X** (the start of the post); **Text before the link** ("View our nominations here" by default, editable; clear it to get the default back), which goes between the post text and the link; and **Link to share**, which shows this vote page's link by default (it follows link-name changes; clear it to go back to this page's link). **Share card title**, **text** and **picture**: the link preview when the vote page is shared (X card, apps). **Get text** copies the source site's own card into them (its `twitter:`/`og:` title, description and picture; the picture is saved to Assets › Thumbnails), separate from the strip's heading and line. Empty card fields fall back to the strip's heading and line, then the page title and intro; with no picture, the header logo or first award logo is used. The picture people see is always 1200 × 630, made when a published page is saved: wide pictures fill it, tall or square photos are shown whole on a blurred copy of themselves, and see-through logos sit on the page's background color. The original in Assets isn't changed. Published vote pages carry full link-preview tags (`og:*` and `twitter:card`, large-picture card when there's a picture) and always point to the vote page's own link. Check the filled text, then Save. The builder's server reads the site for you, but only public `http`/`https` sites on the normal ports, within a few seconds, never local or private addresses.

**Design tab**

Grouped into what applies to the whole page, then the parts of the page in the order they appear. Sections start closed, with their current setting next to the title; each browser remembers which ones you open.

*Whole page*

- **Match a site's look**: paste a site's address and click **Match look**. The builder's server reads that page and its main stylesheets (public `http`/`https` sites only, normal ports, a few seconds' limit) and fills in, for each box ticked: **Colors (page and awards)** (background, cards, text, secondary text, and an accent that stands out from the background; the accent also replaces every award's color, so a template's own colors don't stay behind), **Fonts** (the site's heading and body fonts if they're in the font list, otherwise the closest one; and ALL CAPS headings if the site uses them), **Logo in the header** (saved to Assets › Logos, header turned on, logo linked to the site), **Browser tab icon** (the site's own favicon, saved to Assets › Logos; the sharpest one it offers, and `.ico` files are turned into PNG). Like a browser, the site's own CSS wins over a framework loaded before it (Bootstrap's default blue is ignored in favour of the site's most-used colour), and dark-mode and print styles are skipped. It never copies the site's CSS, so the layout stays the same. A note lists what changed; nothing is saved until you click Save. Results are a best guess: sites that block automatic reading or build their look with JavaScript may give little. **Undo match** puts back the look from before matching, until you open another page. In Simple mode this section is on the Fields tab.
- **Colors**: the page's background, cards, text, secondary text, page accent and share button text; then each award's own color and the text color on its buttons
- **Fonts**: heading font (18 Google Fonts), all caps or as typed, heading size (small / medium / large), body font (10 Google Fonts)
- **Page layout**: text left or centered; page width (narrow / normal / wide); spacing between sections (compact / normal / roomy); and, on pages with 2 or more awards, **Showing the awards**: *One at a time* (visitors pick an award with its button at the top) or *All on the page* (awards one below the other; the buttons jump to each). Direct links like `/vote/<link-name>#<award-short-name>` open a page with that award selected.

*Sections, top to bottom*

- **Header**: off by default (apps usually have their own); optional logo
- **Award logo**: on the right, left, centered above the text, or hidden
- **Timer & nominations**: the countdown box to the left or right of the nominations, or above or below them; its heading, clock, date and button aligned left, center or right. **Timer width** and **Nominations width**: full, wide (75%), medium (55%) or narrow (40%). One above the other, each box is centered at its width; side by side, they share the row in that proportion. Phones always use the full width
- **Step by step guide**: aligned left, center or right. *Default* follows the page's text alignment
- **Footer**: the share strip, and badges placed at the bottom, aligned left, center or right. *Default* follows the page's text alignment

**Awards history** (sidebar, shared by every page)

One list of past and recent results, entered once. Each entry: year, award show, category, scene or title, **Won** or **Nominated**, an optional scene link, an optional **badge** (shown in "Our awards") and an optional **scene thumbnail** (shown on "Winning scenes" cards; without one the card shows the badge). Entries are listed by year, one line each (picture, category, title, show, Won/Nominated); click a line to edit it and **Done** to fold it back. Search, filter by award show and by Wins / Nominations. An entry missing both a category and a title is flagged, since it can't be saved. Saved to `data/history.json` locally, or the database when hosted. The history is one list everyone shares: if someone else saved it after you opened it, your save is refused with a message to reload, instead of wiping their changes (copy anything you added first).

On a page (**History** tab, after Badges) turn on:
- **Winning scenes**: a card for each win with its image; the card opens the scene link.
- **Our awards**: every win and nomination by year, newest first, with All / Wins / Nominations filters.
- Optionally limit both to certain award shows. These sections stay on the page after voting closes.
- **Hide this page's nominations in Our awards while voting is open** (on by default): while an award is still on the page, its own nominations are left out of Our awards and Winning scenes, since they're already in the award's box. They show up there once its voting closes.

**When voting closes** (same section): by default (**Keep the page**) the page stays up, with "Voting closed" in place of the vote buttons and the countdown, and without the how-to-vote steps. Once every award on the page has closed, the **title and message once voting has closed** (editable) replace the headline and intro, and the share strip goes. With several awards, the page opens on one that's still open. No awards history is added unless the page has it turned on. **Show only awards history** removes a closed award completely (its nominations, countdown, steps, vote buttons and picker button); once every award has closed, the page shows only "Voting has closed" and the history lists turned on for that page, or Our awards if none is, and the share strip and badges go too. Pages already open switch over by themselves when the countdown ends. **Preview after voting closes** shows the closed version in the builder only, for that page (it turns off when you open another page). If a visitor's clock runs ahead of the server's, a page showing only the history waits a little longer between reloads and stops after two minutes, so it never keeps reloading. Pages saved before December 31, 2026 all had the history option as their default: those with no history list turned on now keep the page.

**Add this page's nominations to Awards history** (same section) copies the page's nominations into the shared history: year, award (full name), category, nominee, Won/Nominated from "Won this award", the scene link from the note and the badge assigned to that nomination. They show at the top as the newest year. Running it again updates those entries instead of duplicating them (it never replaces a badge the history already has, or any scene thumbnail).

A current nomination can be marked **Won this award** (Fields tab → Nominations) to show a "Winner" tag on it.

**Badges** (sidebar, below Vote pages)

Make one-off award badges like the ones studios post when they're nominated: laurels, a medal (or your own emblem) and the nomination. Badges belong to a vote page: pick the page in **Badges for** at the top (it opens on the page you last had open). Save and the preview work as in the page editor.

- **+ New badge** starts from the page's first award (year, name and first nomination category).
- **Center**: a medal with the year, a logo (upload the show's white wordmark, for example) or text, and two lines such as AWARD / NOMINEE, or **My own emblem** to put any image inside the laurels.
- **Nomination text**: each line of the text box becomes a line on the badge.
- **Overall look**: main finish (gold, silver, bronze or custom) and an optional background color behind the badge.
- **Medal**: shape (circle, scalloped, hexagon, shield), rim color, inside (metal or a solid color), light ring on/off, text color, font, and sizes (Small / Medium / Large / X-Large) for the year, the middle text or logo, and the two medal lines. Text never grows past the medal's edge.
- **Laurels**: on/off, leaf style (classic, slim, round, pointed), wreath shape (short, classic, tall), width, leaf size, number of leaves, color.
- **Nomination text**: color (same as finish or a solid color), size, outline on/off, font.
- Medal and laurel colors can **Match** the main finish or use their own.
- **Download PNG**: a transparent 2400px-wide PNG.
- Each section's header shows its current setting (Medal or Emblem, the finish, the medal shape, Laurels on/off, how many text lines), so you can see the badge's setup with the sections closed.
- **Show on the vote page**: the badge appears on the vote page after you save. Badges sit on one line that slides sideways: swipe on phones, or use the arrows that appear on desktop when they don't all fit.
- **Where badges show on the vote page** (one setting for the whole page, at the top of the Badges screen):
  - **Top**: a row inside the top section, under the headline and award logo.
  - **Nominations**: on the right side of a nomination in the award's "Our nominations" box. Each badge has a **Show it next to** checklist: tick one or more nominations (or **Select all**) and the badge appears in each of those rows; with none ticked it isn't shown. Badges stay with their nomination if you reorder awards or nominations. In the row the badge is shown without its nomination text (the category is already written there); downloads and the Top/Footer rows use the full badge.
  - **Footer**: a row at the bottom of the page.

Badges are drawn in the browser; the picture used on the vote page is saved with the page.

To offer more fonts, add them to `FONTS` (and `BODY_FONTS` for body text) in `lib/page.js`.

**Saving:** **Save** (or `Cmd+S` / `Ctrl+S`) runs one save at a time. Anything typed while a save is running is kept and the page stays marked unsaved. If someone else (or another tab) saved the same page since you opened it, the builder asks before replacing their version; choose Cancel to keep theirs, and your changes stay on screen, unsaved. **Duplicate** makes a draft named `<page>-copy` (then `-copy-2`…); link names are at most 64 characters, so long names are shortened to fit the number.

**Sharing on X:** the vote page's **Share on X** and **Copy page link** buttons (also in the builder's preview) share the vote link with a short card code, like `/vote/my-page?c=4f2a9b`. The code changes whenever the share card's title, text or picture changes. X keeps a link's card for days, so a new code makes it read the page again and show the current card. The code changes nothing on the page. A link typed into **Link to share** is shared exactly as written. X can only read published pages on the live site, never a local or draft link.

Saved changes (including publishing and unpublishing) show at the public link right away: browsers always check with the server instead of keeping an old copy.

Draft or deleted pages show a "page not available" message at their link. Changing a page's link name changes its public link, so apps using the old link stop working.

### Assets (image library)

Every image lives in one shared library (**Assets** in the sidebar): award logos, button logos, how-to-vote screenshots, header logos, badge medal logos and emblems, and the awards history's badges and scene thumbnails.

- **Upload once, reuse anywhere.** Every image field has **Upload** (adds the file to the library) and **Library** (pick an image already there, opening on the matching folder). Uploading the same picture twice keeps one copy.
- **Folders:** Logos, Badges, Screenshots, Thumbnails, Other. Uploads from a field go to the matching folder; move an image with its folder menu.
- **Each image shows** its type, size in pixels and file size, and **where it's used** (pages and history entries; click a page to open it). Rename by clicking its name. **Copy link** gives its thumbnail CDN address in production or its local address during development.
- **Search, filter** by folder and by used / not used. Drop image files anywhere on the Assets screen to upload them.
- **Delete** (admins only) works for images nothing uses; for one still in use it tells you where to remove it first.
- **Images saved before the library existed** stay inside their pages until an admin clicks **Move into library** on the Assets screen. Pages look the same afterwards; they just point to the library copy.

Images are PNG, JPG, WebP, GIF or SVG, up to 2 MB each, checked by their contents (not just the file name). They're stored in `data/assets/` and served at `/media/<id>.<ext>`: public, like the vote pages that use them, but with unguessable addresses. Saving a page also stores its rendered badge pictures in the library.

## Files

```
server.js          HTTP server and routes
lib/env.js         reads .env and the hosted environment variables
lib/records.js     storage: the database when AWARDS_DB_NAME is set, otherwise data/; one write at a time
lib/objects.js     image files: the object bucket when hosted, otherwise data/assets/
lib/page.js        page fields, defaults, validation, deadline time zones
lib/store.js       vote pages: save, rename, owner
lib/history.js     shared awards history (with a version, so stale saves are refused)
lib/render.js      turns a page into the public vote page HTML, with its share card tags
lib/imageSlots.js  which page fields hold images
lib/sessions.js    login sessions (Remember me)
lib/captcha.js     hCaptcha check on the hosted login
lib/linkPreview.js reads other sites safely for Get text (public addresses only)
lib/siteStyle.js   reads a site's colors, fonts, logo and tab icon for Match a site's look
lib/icon.js        recognises site icons and turns .ico files into PNG
lib/shareCard.js   makes the 1200 × 630 share card picture
lib/seed.js        example page on first start
lib/templates.js   ready-made templates for "+ New page"
lib/assets.js      asset library: uploads, folders, where each image is used
admin/             login page and builder UI (plain HTML/CSS/JS; theme.js = light/dark switch)
brand/             P Awards logo files (SVG + PNG)
lib/users.js       builder accounts (Admin / User)
data/pages/        your pages (back this folder up)
data/history.json  shared awards history
data/assets/       asset library (images + index.json)
data/users.json    builder accounts (password hashes only)
sql/schema.sql     database tables for the hosted site
test/              automatic checks: run `npm test` before pushing
```

## Deploying

Install the locked dependencies with `npm ci`. For database-backed deployment, apply `sql/schema.sql` to a dedicated schema. Grant the runtime account SELECT, INSERT, UPDATE and DELETE on that schema. Supply these settings through the service environment:

- `AWARDS_DB_NAME`, `AWARDS_DB_USER`, `AWARDS_DB_PASSWORD`, and either `AWARDS_DB_SOCKET` or `AWARDS_DB_HOST`.
- `AWARDS_S3_BUCKET`, `AWARDS_S3_REGION`, `AWARDS_S3_ENDPOINT`, `AWARDS_S3_KEY`, and `AWARDS_S3_SECRET`. The app stores originals under `awards-builder/assets/` and serves them through the existing `/media/` URLs. In the PAYSITE bucket, shareable images go under `thumbs/awards-builder/assets/`. Copy link uses `https://thumbs.paysite.com/awards-builder/assets/`. SVGs share as PNGs and retain their original format inside the builder.

Use one application instance. At first database-backed startup it imports the legacy data directory. Existing media are copied and verified before the import commits. A migration marker prevents repeat imports. Back up the database and object prefix together. The owner login and session settings still come from the environment.

For local file-backed development:

- **Keep `data/` on persistent storage.** Pages live there. On hosts with a temporary disk, attach a volume or the pages are lost on redeploy.
- Builder sessions survive restarts. A regular login lasts 12 hours. Selecting **Remember me** keeps that device signed in for 30 days. Logout revokes its session.

Put it behind https and set `COOKIE_SECURE=true` and `BASE_URL`.

## Routes

| Route | Access |
| --- | --- |
| `GET /vote/<link-name>` | Public (published pages only) |
| `GET /media/<id>.<ext>` | Public (library images) |
| `GET /admin`, `/admin/login` | Builder and login |
| `/admin/api/*` | Builder API (login required) |
| `GET /admin/preview/<id>` | The builder's live preview (lasts 10 minutes) |
| `GET /healthz` | Health check, returns `ok` |
