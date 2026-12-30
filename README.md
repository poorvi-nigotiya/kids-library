# Kids Book Library — Phase 1 upgrade

## Scope
Adds author, genre, language, recommended age and short description; owner-only editing; migration of existing Books sheet; backend loan/return/remove checks. The original theme, single-book addition and existing search remain. No borrowing history, maximum duration, or preselected return date. A book is blocked immediately on borrowing, including a future start date, and stays blocked until explicitly returned.

## Deploy
1. Back up your Google Sheet (File > Make a copy) and keep the original Apps Script and HTML.
2. Open the original Sheet > Extensions > Apps Script. Replace the script contents with the included code.gs. Save. Keep your script property PASSCODE and set the project timezone to Asia/Kolkata (or your community's timezone).
3. Update your existing web app deployment to a new version (Deploy > Manage deployments > Edit > New version > Deploy). Keep Execute as Me and Access Anyone, as in the original setup. If deploying anew, copy the new /exec URL. Never put PASSCODE in live HTML.
4. The existing Apps Script /exec URL is preserved in index.html. Change it only if you created a different deployment. Merge the upgrade branch into main after testing and updating Apps Script. The demo is for testing only; it contains fictional sample data and does not call the live backend.
5. Load the site and sign in. The first authorized request migrates the Books sheet automatically. Test with disposable books and two separate logins before asking children to use it.

## Migration
Original headers (A–H) are untouched:
id | title | ownerName | ownerFlat | borrowerName | borrowerFlat | from | to

New headers (I–M):
author | genre | language | recommendedAge | description

Existing books and borrowing records are retained. The new fields will initially be blank on legacy entries. Title, genre and language are required for additions and edits; author, age and description (up to 300 characters) are optional. The owner can fill gaps via Edit details, even if the book is borrowed. The script refuses to overwrite unexpected data in the new columns.

## Try the demo
Open demo.html locally in a browser; passcode 1234; sample login Ravi / B-202. Try Anaya / A-304 or Myra / C-102 after logout to see other roles. It uses sample data, the actual backend logic with a browser-local sheet adapter, and localStorage (memory fallback). It does not contact Google. The demo is not a production security or multi-user concurrency test.

## Loan rules
- Owner cannot borrow their own book; another borrower cannot take a blocked book.
- Script-wide lock guards read/check/write and Sheets writes are flushed before release. A stale request gets an error and refreshed book list.
- Start defaults to today, not a past date; return date is blank and must be selected, on/after start. No fixed loan length.
- Books remain blocked once overdue; only owner or borrower can clear loan details. Owner only can remove available books or edit book details.
- The Refresh button fetches current status. Status is current at last successful response (not live pushed updates).
- Shared passcode and name/flat identity are still weak authentication; someone who knows the passcode can impersonate another child. Restrict use to the trusted community. The app does not collect phone numbers or emails.

## Verification
Passed automated backend tests using a simulated Sheet: migration, legacy records, blank rows, invalid inputs, unauthorized actions, long loans, stale second borrow, overdue block, owner editing while borrowed, returns, deletion and conflicting headers. Demo adapter smoke test passed. JS syntax checked. A real Chromium run could not launch because the local browser binary was unavailable; actual Google deployment, concurrent requests on Google's servers, phone rendering and mobile usability still require manual testing. Do not deploy without checking these.

## Next phase
Visual identity, navigation, bulk add and discovery features are intentionally deferred.

A tiny book-sharing app for the apartment. Cost: free.
`index.html` is the web page (GitHub Pages). `code.gs` is the backend (Google Apps Script + Google Sheet).

## First-time setup (for new installations only)

### 1. Google Sheet backend
1. Create a new Google Sheet, e.g. "Kids Library".
2. Open **Extensions > Apps Script**, delete what's there, paste all of `code.gs`, and save.
3. **Project Settings** (gear icon): set the time zone to yours.
4. In the same page, under **Script properties**, add `PASSCODE` with a secret code for your building.
5. **Deploy > New deployment > Web app**. Set *Execute as*: **Me**, *Who has access*: **Anyone**.
6. Authorize when asked. Google may warn that the app is unverified. It is your own script:
   choose **Advanced > Go to (project name)**.
7. Copy the web app URL (ends with `/exec`).

### 2. Web page on GitHub Pages
1. In `index.html`, set `API_URL` to the web app URL.
2. Create a **public** GitHub repository and upload `index.html`.
3. **Settings > Pages**: *Deploy from a branch*, branch `main`, folder `/ (root)`, then Save.
4. After a minute or two your link appears: `https://<username>.github.io/<repo>/`

### 3. Share
Send parents the link and the secret code.

