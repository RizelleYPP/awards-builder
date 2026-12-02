# Run the P Awards builder on your computer

Rizelle, you can use Claude to set this up. You’ll get your own builder where you can try templates, upload images, and preview voting pages. Your work stays on your computer. The only account you need to get started is the GitHub account that already has access to this project.

## First time

1. Open [awards-builder on GitHub](https://github.com/RizelleYPP/awards-builder). If you already have the project on your computer, use that folder. Otherwise, click the green **Code** button, choose **Download ZIP**, and unzip it. The folder containing this guide is the one you want.
2. In Claude, open a local coding session with access to that folder and its terminal. If you only use regular Claude chat, paste the same message below and add “I’m using chat only. Ask whether I’m on Mac or Windows and walk me through one step at a time.”
3. Paste this message into Claude:

> Please set up my local P Awards builder. Read the “Setup details for Claude” in the root README and follow them. Keep my existing settings, drafts, and images if I’ve used this folder before. Handle the terminal steps for me. Tell me if my computer needs permission to install something or add the local web address. When the app is running, open the login page and tell me my local username and where to find my password. Keep all changes on my computer.

4. On the login page, enter your local username and password, check **I am human**, then click **Log in**. You should see the dashboard with a sample draft with the link name `example-award` on a fresh setup. **Remember me** keeps this browser signed in for 30 days.

## Next time

Open the **same folder** in Claude and say **“Start my local awards builder again and open the login page. Keep my saved work.”** When you’re done, say **“Stop the local builder.”** You can also stop it with **Ctrl+C** in the terminal that is running it.

Pages and uploads stay in `awards-page/data/` when you stop the app. Keep that folder and `awards-page/.env` when moving the project to another computer. **Publish** in your local builder creates a local preview link. To publish a link for voters, use the [live builder](https://awards.paysite.com/admin). A code merge to `main` deploys the software, but local drafts and uploads stay on your computer.

## Setup details for Claude

- **Open the app folder.** If this is an older Git checkout, check for local edits before updating it to the latest version of `main`. Run commands from `awards-page/`, the folder containing `package.json`. Check `node --version` and `npm --version`. Use Node.js 22 or a newer supported LTS version. If Node is missing, guide Rizelle through the [official Node.js LTS installer](https://nodejs.org/en/download) for her computer, then reopen the terminal.
- **Install the app.** Run `npm ci` to install the versions in the lockfile. Local mode saves to files automatically. Leave the database and cloud settings unset in both the local environment and the launch shell.
- **Give the local app a name.** Use `awards.test` so the hCaptcha widget has a hostname it supports. Check whether that name already resolves to `127.0.0.1`. If needed, guide Rizelle through approving one hosts-file entry, `127.0.0.1 awards.test`. Preserve existing entries. The file is `/etc/hosts` on Mac or `C:\Windows\System32\drivers\etc\hosts` on Windows. This is a local address on her computer. [hCaptcha local development guide](https://docs.hcaptcha.com/#local-development)
- **Set up the local login.** On first run, copy `.env.example` to `.env` inside `awards-page/`. Use the settings below, replacing the password placeholder with a freshly generated private password. On repeat runs, fill in missing settings and keep the existing login. The two hCaptcha values are the provider’s published development pair. Use them only for local testing. [Official hCaptcha test keys](https://docs.hcaptcha.com/#integration-testing-test-keys)

```dotenv
username=rizelle
password=REPLACE_WITH_A_GENERATED_LOCAL_PASSWORD
PORT=3000
BASE_URL=http://awards.test:3000
COOKIE_SECURE=false
AWARDS_HCAPTCHA_SITE_KEY=10000000-ffff-ffff-ffff-000000000001
AWARDS_HCAPTCHA_SECRET=0x0000000000000000000000000000000000000000
```

- **Start and verify.** Run `node --env-file=.env server.js`. Use that command each time so Node loads the hCaptcha settings too. Leave the process running, check that `http://awards.test:3000/healthz` returns `ok`, then open **http://awards.test:3000/admin** for Rizelle. The startup banner also prints a localhost address. Use the `awards.test` address for login.
- **If port 3000 is busy**, check whether this builder is already running. Otherwise select a free port, update both `PORT` and `BASE_URL`, and give Rizelle the matching link.
- **If verification fails**, check the browser address, internet access, both development key values, and the launch command above. Restart after changing `.env`. The password is the `password=` entry in the local file.

For help using the page editor, badges, or asset library, see the [builder feature guide](awards-page/README.md).
