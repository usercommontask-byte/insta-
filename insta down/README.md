# InstaDown — Instagram Video Downloader

A colourful, full-stack Instagram downloader. Supports:
- Single post / reel link → download with quality options
- Profile username → bulk download all reels (public profiles)

---

## Setup (5 minutes)

### 1. Install yt-dlp

**macOS:**
```bash
brew install yt-dlp
```

**Linux:**
```bash
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
sudo chmod +x /usr/local/bin/yt-dlp
```

**Windows:**
Download `yt-dlp.exe` from https://github.com/yt-dlp/yt-dlp/releases and add to PATH.

---

### 2. Install Node.js dependencies

```bash
cd instadown
npm install
```

---

### 3. Start the server

```bash
npm start
```

Open http://localhost:3000

---

## Usage

**Single post or reel:**
- Paste `https://www.instagram.com/p/XXXXXXX/` or `https://www.instagram.com/reel/XXXXXXX/`
- Click Fetch → choose quality → Download

**Profile (bulk):**
- Switch to "Profile (Bulk)" tab
- Enter `@username` or `instagram.com/username`
- Select the videos you want (or "Select All")
- Click "Download Selected"

> ⚠️ Only works on **public** Instagram profiles and posts.
> Instagram may require you to be logged in for some content.
> To download private content, add cookies:
> ```bash
> yt-dlp --cookies-from-browser chrome "URL"
> ```
> Then modify server.js to add `--cookies-from-browser chrome` to the yt-dlp commands.

---

## Project structure

```
instadown/
├── server.js          ← Express backend (yt-dlp calls)
├── package.json
└── public/
    └── index.html     ← Frontend UI
```
