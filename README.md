# Kids Book Library

A tiny book-sharing app for the apartment. Cost: free.
`index.html` is the web page (GitHub Pages). `Code.gs` is the backend (Google Apps Script + Google Sheet).

## Setup (about 15 minutes, on a computer)

### 1. Google Sheet backend
1. Create a new Google Sheet, e.g. "Kids Library".
2. Open **Extensions > Apps Script**, delete what's there, paste all of `Code.gs`, and save.
3. **Project Settings** (gear icon): set the time zone to yours.
4. In the same page, under **Script properties**, add `PASSCODE` with a secret code for your building.
5. **Deploy > New deployment > Web app**. Set *Execute as*: **Me**, *Who has access*: **Anyone**.
6. Authorize when asked. Google may warn that the app is unverified. It is your own script:
   choose **Advanced > Go to (project name)**.
7. Copy the web app URL (ends with `/exec`).

### 2. Web page on GitHub Pages
1. In `index.html`, replace `PASTE_YOUR_WEB_APP_URL_HERE` with that URL.
2. Create a **public** GitHub repository and upload `index.html`.
3. **Settings > Pages**: *Deploy from a branch*, branch `main`, folder `/ (root)`, then Save.
4. After a minute or two your link appears: `https://<username>.github.io/<repo>/`

### 3. Share
Send parents the link and the secret code.

## Using it
- Log in with first name, flat number and secret code.
- Add your books. Others tap **Borrow** and pick dates.
- The owner or borrower taps **Mark as returned**. The borrow details are then erased.

## Good to know
- Kids must type the same name and flat each time, or their books won't show as theirs.
- Anyone with the secret code can log in as any name. That is fine among neighbours, not for anything sensitive.
- Never write the secret code in `index.html` or anywhere in GitHub.
- To fix a mistake, edit the `Books` tab in the Sheet. Don't reorder or rename its columns.
- After changing `Code.gs`: **Deploy > Manage deployments > Edit > Version: New version**, so the URL stays the same.
