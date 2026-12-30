# Kids Book Library — Phase 1 upgrade

## Scope
Adds author, genre, language, recommended age and short description; owner-only editing; migration of existing Books sheet; backend loan/return/remove checks. The original theme, single-book addition and existing search remain. New loans have no maximum duration or due date. Completed loans are logged privately in Borrow History. A book is blocked immediately on borrowing, including a future start date, and stays blocked until explicitly returned.

## Deploy
1. Back up your Google Sheet (File > Make a copy) and keep the original Apps Script and HTML.
2. Open the original Sheet > Extensions > Apps Script. Replace the script contents with the included code.gs. Save. Keep your script property PASSCODE and set the project timezone to Asia/Kolkata (or your community's timezone).
3. Update your existing web app deployment to a new version (Deploy > Manage deployments > Edit > New version > Deploy). Keep Execute as Me and Access Anyone, as in the original setup. If deploying anew, copy the new /exec URL. Never put PASSCODE in live HTML.
4. Deploy the frontend through the GitHub Actions workflow. API URLs are supplied by repository secrets, not edited in source code. Promote staging to main only after testing and updating the production Apps Script.
5. Load the site and sign in. The first authorized request migrates the Books sheet automatically. Test with disposable books and two separate logins before asking children to use it.

## Migration
Original headers (A–H) are untouched:
id | title | ownerName | ownerFlat | borrowerName | borrowerFlat | from | to

New headers (I–N):
author | genre | language | recommendedAge | description | loanId

Existing books and borrowing records are retained. The new fields will initially be blank on legacy entries. Title and language are required for additions and edits; language defaults to English unless changed. Genre, author, age and description (up to 300 characters) are optional. The owner can fill gaps via Edit details, even if the book is borrowed. The script refuses to overwrite unexpected data in the new columns.

## Try the demo
Open demo.html locally in a browser; passcode 1234; sample login Ravi / B-202. Try Anaya / A-304 or Myra / C-102 after logout to see other roles. It uses sample data, the actual backend logic with a browser-local sheet adapter, and localStorage (memory fallback). It does not contact Google. The demo is not a production security or multi-user concurrency test.

## Loan rules
- Owner cannot borrow their own book; another borrower cannot take a blocked book.
- Owners may choose **Mark as borrowed** for an available book, select another child from the borrower dropdown (name and flat), and choose the From date, which defaults to today. No To date is requested until return. The backend verifies ownership, prevents self-loans and double booking, and records the borrower. The borrower or owner can mark it as returned. The list is populated from the Readers sheet, automatically seeded from existing owners and active borrowers. Every valid sign-in adds the reader if missing, including children without books. Names are deduplicated by case-insensitive name + normalized flat number. The owner is excluded. If someone is missing, ask them to log in and tap Refresh. The Readers tab stores only name and flat, with no loan history or login timestamps.
- Script-wide lock guards read/check/write and Sheets writes are flushed before release. A stale request gets an error and refreshed book list.
- Start defaults to today, not a past date. New loans are open-ended, with no To date or overdue deadline. When marking a loan as returned, the actual return date (To) defaults to today and cannot be in the future or before a past/current start date. Future-start loans can be cancelled today.
- Books remain blocked until returned; only the owner or borrower can clear loan details. Existing loans with legacy due dates retain their due-date/overdue display until returned. The actual return date is logged privately in Borrow History before current loan details are cleared. Owner only can remove available books or edit book details.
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
Follow the one-time staging and production configuration below.

### 3. Share
Send parents the link and the secret code.


## Staging and production (one-time setup)

The Pages workflow builds both branches in one deployment: `main` at
`https://poorvi-nigotiya.github.io/kids-library/`, and `staging` at
`https://poorvi-nigotiya.github.io/kids-library/staging/`.
Only the public index pages are included in the generated site.

1. Keep your original production Google Sheet and Apps Script deployment. Create a separate test Google Sheet and test Apps Script deployment with its own PASSCODE. Use fictional test records.
2. Repository Settings > Secrets and variables > Actions > New repository secret:
   * `PRODUCTION_API_URL`: production web app /exec URL.
   * `STAGING_API_URL`: test web app /exec URL.
3. Repository Settings > Pages > Build and deployment > Source: GitHub Actions.
4. Repository Settings > Environments > github-pages: allow both main and staging as deployment branches (create environment if needed). Keep other branches excluded. If the initial staging workflow failed before setup, re-run it in Actions after configuring both secrets and Pages. Manual workflow dispatch becomes available once the workflow is on main.
5. The workflow requires two distinct valid Apps Script URLs and fails without deploying if either is missing or invalid. It builds both sites together to avoid a staging push replacing production. Staging has its own saved login and a visible test banner.
6. Merge future feature branches into staging, test the staging URL, update the production Apps Script version when code.gs changes, then merge staging into main. Both URLs remain fixed. Apps Script backend updates still need a saved/new version on the corresponding deployment; frontend-only changes do not.

The endpoint is kept out of newly committed source and injected during the build, but it **is visible to users in the delivered HTML/network requests** because this is a static client. Do not treat it as an authentication secret. The real PASSCODE stays inside each Apps Script's Script Properties. A previously committed endpoint remains in Git history. Do not store service credentials in the frontend. Staging and production share an origin; they use separate login keys but paths do not provide a security boundary.

## Borrow History (private Sheet tab)
The first authenticated request creates the Borrow History tab and adds loanId to Books if missing. Each loan has a unique ID. Active loans stay in Books; confirming a return appends one history row before clearing the current loan. Existing active loans receive an ID and are logged on return; earlier returns that were never recorded cannot be reconstructed. Retrying a return after the history row was saved cannot create a duplicate for the same loan ID.

History columns: loanId, bookId, title, author, genre, language, ownerName, ownerFlat, borrowerName, borrowerFlat, borrowedFrom, returnedOn, returnMonth, daysBorrowed, status.

Dates are ISO text, returnMonth is YYYY-MM for grouping, daysBorrowed is numeric (same-day return = 0), and status is Returned or Cancelled (future-start loan cancelled before start). Book metadata represents the book at the time of return. The tab is not available from the public web app or its API. Keep the Sheet private and limit access to the history, since it contains children's borrowing records.

For a reader summary, make a pivot table from Borrow History: filter status = Returned, use borrowerName plus borrowerFlat as rows, count loanId as values, and optionally group by returnMonth or genre. To count distinct titles rather than loan events, use distinct bookId. Returned books are a proxy for reading, not proof that each book was read.
