# My Auto-Updating IPTV Playlist (Xiaomi TV Box)

Zero-dependency **Node.js 20+ + GitHub Actions** pipeline that automatically fetches open, public free-to-air IPTV playlists every **6 hours**, strips IPv6/dead/HTML streams, ranks working streams by **picture resolution (4K > 1080p > 720p > SD)** and **lowest latency**, prioritizes **Malaysia** channels first, and publishes both **`.m3u`** (with EPG & logos) and **`#genre#` `.txt`** formats.

No 24/7 home server or Docker host required.

---

## Output Files (Generated in `dist/`)

| File | Purpose |
| :--- | :--- |
| `dist/playlist.m3u` | Full playlist (`#EXTM3U` with XMLTV EPG & logos) for **TiviMate / Televizo / OTT Navigator / Kodi** |
| `dist/playlist.txt` | Full playlist (`#genre#` TXT) for **TVBox / 影视仓 / DIYP / 超级直播** |
| `dist/malaysia.m3u` | Fast-loading **Malaysia + Singapore** subset (`.m3u`) |
| `dist/malaysia.txt` | Fast-loading **Malaysia + Singapore** subset (`.txt`) |
| `dist/report.md` | Latest build summary (live vs dead counts, 4K/1080p/720p/SD breakdown, source health) |

---

## Step 1: Upload to a Public GitHub Repository

1. Sign in to GitHub and create a **new Public repository** (e.g., `my-iptv-playlist`).
   > Public repos get unlimited free GitHub Actions minutes and direct raw URLs that work on your Xiaomi TV Box without tokens.
2. Upload all files from this folder (including the hidden `.github/workflows/update-playlist.yml` file!).
   - **Using Git CLI (if installed):**
     ```bash
     git init
     git branch -M main
     git add .
     git commit -m "feat: initial auto-updating IPTV playlist builder"
     git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
     git push -u origin main
     ```
   - **Using GitHub Desktop:** Open this folder as a repository, commit, and publish as **Public**.
   - *(Note: If you use the GitHub Web UI upload, make sure `.github/workflows/update-playlist.yml` is created/uploaded too — drag-and-drop sometimes skips dotfiles.)*

---

## Step 2: Enable GitHub Actions Write Permissions

1. In your GitHub repo, open **Settings → Actions → General**.
2. Under **Workflow permissions**, select **Read and write permissions**.
3. Click **Save**.

---

## Step 3: Run Your First Build

1. Open the **Actions** tab in your repo.
2. Click **Auto-Update IPTV Playlist** on the left.
3. Click **Run workflow** → **Run workflow**.
4. Wait ~8–15 minutes for the first run to finish (check `dist/report.md` afterward).
   After that, GitHub automatically refreshes your playlists every **6 hours**.

---

## Step 4: Add to Your Xiaomi TV Box

Replace `<YOUR_USERNAME>` and `<YOUR_REPO>` with your real GitHub details:

- **TiviMate / Televizo / OTT Navigator / Kodi (`.m3u`):**
  - Full list: `https://raw.githubusercontent.com/<YOUR_USERNAME>/<YOUR_REPO>/main/dist/playlist.m3u`
  - Malaysia + SG only: `https://raw.githubusercontent.com/<YOUR_USERNAME>/<YOUR_REPO>/main/dist/malaysia.m3u`
- **TVBox / 影视仓 / DIYP / 超级直播 (`.txt`):**
  - Full list: `https://raw.githubusercontent.com/<YOUR_USERNAME>/<YOUR_REPO>/main/dist/playlist.txt`
  - Malaysia + SG only: `https://raw.githubusercontent.com/<YOUR_USERNAME>/<YOUR_REPO>/main/dist/malaysia.txt`

---

## Customizing Sources & Settings

- **Enable/disable feeds:** Edit `config/sources.json` and flip `"enabled": true` / `false`.
  - Pure IPv6 feeds and the 10k+ channel `iptv-org/index.m3u` are pre-listed with `"enabled": false` for easy toggling.
- **Adjust ranking/concurrency/group order:** Edit `config/settings.json`.
- **Add your own public direct links:** Edit `config/custom_channels.m3u` or `config/custom_channels.txt`.

> **Security Reminder:** Never paste personal IP-locked or token-authenticated subscription URLs into a **public** GitHub repository. They would be visible to everyone online and could trigger an IP ban from the provider.

---

## Important Note About Channels

Default sources in `config/sources.json` come from open, publicly maintained free-to-air IPTV feeds. Free public sources reliably cover free-to-air channels (e.g., RTM, TV3, 8TV, Bernama, Astro Awani, Mediacorp, HK/TW/CN/JP/KR FTA, News, Sports, Movies, Docs, Kids), but cannot guarantee paid/DRM-protected subscription channels.

---

## Optional: Local Testing

Requires Node.js 20+ (zero `npm install` needed):

```bash
npm test
node src/build.mjs --offline-dir test/fixtures --skip-check --out-dir tmp/test-out
```
