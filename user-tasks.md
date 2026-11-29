# User Tasks — Dan's Library

This checklist covers everything you need to set up or test outside the code itself (local testing, free Turso database setup, GitHub Pages hosting, iPhone installation, and Libib export).

---

## 1. Right Now (Slice 1 — Test Locally on Linux)

Slice 1 runs completely locally in your browser using `IndexedDB`—no accounts or cloud setup needed yet.

- [ ] **Start a local web server** in the project folder:
  ```bash
  cd "/home/danmagennis/Projects/Dan's library"
  python3 -m http.server 8765
  ```
- [x] **Open the app** in your browser at `http://127.0.0.1:8765`.
- [x] **Explore the core features:**
  - Click **Load 4 Sample Books** (or **+ Add Book** to create your own).
  - In the **Currently Reading** strip at the top, type a notebook reference (e.g. `NB 3, p. 42`), click outside the box to auto-save, and test the 1-click **Finish** button + **Undo** toast (visible for 4 seconds).
  - Tap the 4 status icons at the bottom of any book card (`Wishlist`, `Unread`, `Reading`, `Read`) to switch status in one click.
  - Click a book's title or cover to open the **Book Details** slide-over drawer. Edit fields inline, add/delete a custom field, and check the **Find in UK Bookshops** buttons on the sample Wishlist book (*Piranesi*).
  - Toggle **Paint Mode** in the bottom-left sidebar, pick a tag or shelf, and click multiple book cards in rapid succession.
  - Try the desktop keyboard shortcuts (while not typing in a text box):
    - `/` — Jump to search (try searching an ISBN or exact title to trigger the **Pocket Check** banner)
    - `r` — Toggle `Reading` on the hovered/focused book
    - `f` — Mark hovered/focused book `Read` (Finished)
    - `t` — Open quick-tag popover on hovered/focused book
    - `Esc` — Close popover/drawer/modal or exit Paint Mode
  - Open browser DevTools (`F12` → Toggle Device Toolbar) and resize below `900px` wide to verify the iPhone layout, slide-out menu, and bottom **Scan ISBN / + Add Title** bar.
- [x] **Stop the local server** when done by pressing `Ctrl + C` in the terminal.

---

## 2. Before Slice 2 — Create Your Free Turso Cloud Database (£0/month)

Turso gives you a free cloud SQLite database that syncs your library between your Linux desktop and iPhone.

> [!IMPORTANT]
> **Keep your credentials private:** Never paste or commit your Turso Database URL or Auth Token into any file inside this repository. In Slice 2, you will enter them directly into the app's encrypted Settings screen.

- [x] **Create a free Turso account** at `https://turso.tech` (signing in with GitHub is fastest).
- [ ] **Create a database** named `dans-library` and generate a permanent auth token using either method below:

  **Option A — Turso Web Dashboard (easiest):**
  1. Log into the Turso dashboard and click **Create Database**.
  2. Name it `dans-library` and pick the region closest to you (e.g., London `lhr`).
  3. Copy the **Database URL** (looks like `libsql://dans-library-<yourname>.turso.io`).
  4. Click **Generate Token** (choose **No expiration** or a long duration for personal use) and copy the **Auth Token**.

  **Option B — Turso CLI (terminal):**
  ```bash
  # Install CLI if needed, then sign in
  turso auth login

  # Create the database
  turso db create dans-library

  # Get your Database URL
  turso db show dans-library --url

  # Create a non-expiring Auth Token
  turso db tokens create dans-library --expiration none
  ```

- [x] **Save these two values in your password manager:**
  1. **Turso Database URL** (`libsql://...` or `https://...`)
  2. **Turso Auth Token** (long JWT string)
- [ ] *(No SQL setup required)* — You do **not** need to create tables manually; Slice 2 will create `books`, `tags`, and `book_tags` automatically the first time you connect.

---

## 3. Before Testing on iPhone — Publish to GitHub Pages (Free HTTPS)

iPhones require **HTTPS** for Home Screen PWAs, offline caching (Service Worker), and camera access (for Slice 3 barcode scanning). GitHub Pages provides this for free.

- [x] **Create a new public repository on GitHub** (e.g., `dans-library`). *(Free GitHub Pages for static sites uses a public repo; your book data and credentials stay private in your encrypted browser storage and Turso.)*
- [x] **Do not put personal CSV exports or backups inside the repo folder** (or add a `.gitignore` if you keep notes locally).
- [ ] **Push your project files from your Linux terminal:**
  ```bash
  cd "/home/danmagennis/Projects/Dan's library"
  git init -b main
  git add .
  git commit -m "Initial Slice 1: Dan's Library PWA"
  git remote add origin https://github.com/<your-username>/<repo-name>.git
  git push -u origin main
  ```
- [ ] **Enable GitHub Pages:**
  1. Open your repository on GitHub → **Settings** → **Pages**.
  2. Under **Build and deployment → Source**, select **Deploy from a branch**.
  3. Choose branch **`main`** and folder **`/ (root)`**, then click **Save**.
  4. Wait ~1–2 minutes until GitHub shows your live URL:
     `https://<your-username>.github.io/<repo-name>/`

---

## 4. Install on iPhone as a Home Screen App (After GitHub Pages is Live)

- [ ] Open your live GitHub Pages URL in **Safari** on your iPhone *(iOS requires Safari to install PWAs—Chrome/Firefox on iOS cannot add full-screen PWAs)*.
- [ ] Tap the **Share** button (square with upward arrow) at the bottom of Safari.
- [ ] Scroll down and tap **Add to Home Screen**, confirm the name **Dan's Library**, and tap **Add**.
- [ ] Launch **Dan's Library** from your Home Screen icon.
- [ ] **After Slice 2 is built & pushed:** Open **Cloud Sync & Vault** in the app on both your Linux browser and your iPhone, enter your **Turso Database URL**, **Turso Auth Token**, and choose a **Master Passphrase** on each device to link them.

---

## 5. Before Slice 4 — Export Your Libib Library

- [ ] Sign in to `https://www.libib.com` on your Linux desktop.
- [ ] Go to **Settings / Export** and export your library as a **CSV** file.
- [ ] Save the `.csv` file somewhere **outside** this GitHub repository (for example, `~/Downloads/libib-export.csv`) so your personal notes and tags aren't accidentally pushed to GitHub.
