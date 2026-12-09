# Run the P Awards builder on your computer

Rizelle, you can use Claude to set this up. You’ll get your own builder where you can try templates, upload images, and preview voting pages. Your work stays on your computer. The only account you need to get started is the GitHub account that already has access to this project.

## First time

1. Open [awards-builder on GitHub](https://github.com/RizelleYPP/awards-builder). If you already have the project on your computer, use that folder. Otherwise, click the green **Code** button, choose **Download ZIP**, and unzip it. The folder containing this guide is the one you want.
2. In Claude, open a local coding session with access to that folder and its terminal. If you only use regular Claude chat, paste the same message below and add “I’m using chat only. Ask whether I’m on Mac or Windows and walk me through one step at a time.”
3. Paste this message into Claude:

> Please set up my local P Awards builder. Read the “Setup details for Claude” in the root README and follow them. Keep my existing settings, drafts, and images if I’ve used this folder before. Handle the terminal steps for me. Tell me if my computer needs permission to install something. When the app is running, open the login page and tell me my local username and where to find my password. Keep all changes on my computer.

4. On the login page, enter your local username and password and click **Log in**. You should see the dashboard with a sample draft with the link name `example-award` on a fresh setup. **Remember me** keeps this browser signed in for 30 days.

## Next time

Open the **same folder** in Claude and say **“Start my local awards builder again and open the login page. Keep my saved work.”** When you’re done, say **“Stop the local builder.”** You can also stop it with **Ctrl+C** in the terminal that is running it.

Pages and uploads stay in `awards-page/data/` when you stop the app. Keep that folder and `awards-page/.env` when moving the project to another computer. **Publish** in your local builder creates a local preview link. X and other apps can't read local links, so share cards only show for pages published in the [live builder](https://awards.paysite.com/admin). To publish a link for voters, use the live builder. A code merge to `main` deploys the software, but local drafts and uploads stay on your computer.

## Setup details for Claude

- **Open the app folder.** If this is an older Git checkout, check for local edits before updating it to the latest version of `main`. Run commands from `awards-page/`, the folder containing `package.json`. Check `node --version` and `npm --version`. Use Node.js 22 or a newer supported LTS version. If Node is missing, guide Rizelle through the [official Node.js LTS installer](https://nodejs.org/en/download) for her computer, then reopen the terminal.
- **Install the app.** Run `npm ci` to install the versions in the lockfile. Local mode saves to files automatically. Leave the database and cloud settings unset in both the local environment and the launch shell.
- **Set up the local login.** On first run, copy `.env.example` to `.env` inside `awards-page/`. Use the settings below, replacing the password placeholder with a freshly generated private password. On repeat runs, fill in missing settings and keep the existing login.

```dotenv
username=rizelle
password=REPLACE_WITH_A_GENERATED_LOCAL_PASSWORD
PORT=3000
BASE_URL=http://127.0.0.1:3000
COOKIE_SECURE=false
```

- **Start and verify.** Run `npm run local`. This starts the builder on this computer using the local username and password. Leave it running, check that `http://127.0.0.1:3000/healthz` returns `ok`, and open **http://127.0.0.1:3000/admin**. Local mode needs no hCaptcha account, database, cloud bucket, or hostname setup.
- **If port 3000 is busy**, check whether this builder is already running. Otherwise select a free port, update both `PORT` and `BASE_URL`, and give Rizelle the matching link.
- **If the login page shows hCaptcha**, stop the old process and restart with `npm run local` from the updated project. The password is the `password=` entry in the local file.
- **After pulling new code**, restart the builder: server files (`server.js`, `lib/`) load only at start. Builder files in `admin/` load fresh on each page reload.
- **Before pushing a change**, run `npm test` in `awards-page/` and try it on the local builder. A push to `main` deploys the live site, so only push when Rizelle says so.

For help using the page editor, badges, or asset library, see the [builder feature guide](awards-page/README.md).
