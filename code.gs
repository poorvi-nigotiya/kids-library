// Kids Book Library — Phase 1. Bound to the Google Sheet.
// PASSCODE: admin only. READER_PEPPER is generated automatically and must remain private.
const HEADERS = ['id', 'title', 'ownerName', 'ownerFlat', 'borrowerName', 'borrowerFlat', 'from', 'to',
  'author', 'genre', 'language', 'recommendedAge', 'description', 'loanId'];
const HISTORY_HEADERS = ['loanId', 'bookId', 'title', 'author', 'genre', 'language', 'ownerName', 'ownerFlat',
  'borrowerName', 'borrowerFlat', 'borrowedFrom', 'returnedOn', 'returnMonth', 'daysBorrowed', 'status'];
const ORIGINAL_HEADERS = HEADERS.slice(0, 8);
const GENRES = ['Picture Books', 'Adventure', 'Fantasy & Magic', 'Mystery & Detective', 'Humour & Comics',
  'Fairy Tales & Folktales', 'Science & Nature', 'General Knowledge', 'History & Biography', 'Activity & Educational', 'Other'];
const LANGUAGES = ['English', 'Hindi', 'Gujarati', 'Marathi', 'Other'];
const AGES = ['0–3', '4–6', '7–9', '10–12', '13+', 'All Ages'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  let locked = false, sheet = null, readers = null, readerAuthorized = false;
  try {
    const req = JSON.parse(e.postData.contents);
    lock.waitLock(20000);
    locked = true;

    if (req.action === 'catalog') {
      const catalog = publicCatalog();
      SpreadsheetApp.flush();
      return reply({ catalog });
    }
    if (req.action === 'requestAccess' || req.action === 'requestAccessWithPassword') {
      requestReaderAccess(req, req.action === 'requestAccessWithPassword');
      SpreadsheetApp.flush();
      return reply({ ok: true, message: 'Request received. You can browse books while the admin reviews access.' });
    }
    if (req.action === 'adminLogin') {
      checkThrottle('admin');
      if (!sameSecret(adminSecret(), req.passcode)) failedLogin('admin');
      clearThrottle('admin');
      pepper(true);
      const accounts = preparePendingAccounts(getReadersSheet(), readBooks(getSheet()));
      SpreadsheetApp.flush();
      return reply({ session: issueSession('admin'), accounts: adminAccounts(accounts) });
    }
    if (req.action === 'readerLookup' || req.action === 'readerLogin' || req.action === 'readerDirectory') {
      const accounts = readAccounts(getReadersSheet());
      if (req.action === 'readerDirectory') {
        const flats = [...new Set(accounts.filter(activeAccount).map(account => account.flat))]
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        return reply({ flats }); // no names, account IDs or credential fields before authentication
      }
      const flat = readerIdentity('', req.flat).flat;
      if (!flat) throw new Error('Select your flat number');
      const scope = 'reader-' + flat;
      checkThrottle(scope);
      if (req.action === 'readerLookup') {
        const matches = accounts.filter(account => account.flat === flat && matchesPasscode(account, req.passcode)).map(accountPublic);
        if (!matches.length) failedLogin(scope);
        clearThrottle(scope);
        return reply({ matches });
      }
      const account = accounts.find(x => x.accountId === req.accountId && x.flat === flat);
      if (!account || !matchesPasscode(account, req.passcode)) failedLogin(scope);
      clearThrottle(scope);
      return reply({ session: issueSession('reader', account) });
    }

    const session = readSession(req.token);
    if (req.action === 'logout') {
      removeSession(req.token);
      return reply({ ok: true });
    }
    if (session.role === 'admin') {
      if (!adminSecret() || !sameSecret(session.version, adminVersion())) authError();
      const result = adminAction(req, getReadersSheet(), readAccounts(getReadersSheet()));
      SpreadsheetApp.flush();
      return reply(result);
    }
    if (session.role !== 'reader') authError();
    const accountsSheet = getReadersSheet();
    const accounts = readAccounts(accountsSheet);
    const account = accounts.find(x => x.accountId === session.accountId);
    if (!account || !activeAccount(account) || !sameSecret(session.version, account.passcodeHash)) authError();

    if (req.action === 'changePasscode') {
      if (!matchesPasscode(account, req.currentPasscode)) throw new Error('Current password is incorrect');
      const newCode = req.newPasscode;
      if (!validNewPassword(newCode, account.flat) || matchesPasscode(account, newCode)) {
        throw new Error('Choose a different password of 6 to 64 characters, not your flat number');
      }
      setPasscode(account, newCode, false);
      saveAccount(accountsSheet, account);
      SpreadsheetApp.flush();
      removeSession(req.token);
      return reply({ session: issueSession('reader', account) });
    }
    if (REQUIRE_CHANGE && account.defaultPasscode === 'yes') {
      return reply({ error: 'Change your initial password before using the library', mustChange: true });
    }

    readerAuthorized = true;
    const user = { name: account.name, flat: account.flat };
    readers = approvedAccounts(accounts).map(({ name, flat }) => ({ name, flat }));
    sheet = getSheet();
    const history = getBorrowHistorySheet();
    if (!['list', 'add', 'edit', 'borrow', 'lend', 'return', 'remove'].includes(req.action)) throw new Error('Unknown reader action');
    if (req.action !== 'list') handle(sheet, req, user, readers, history);
    SpreadsheetApp.flush();
    return reply({ books: readBooks(sheet), readers, today: today() });
  } catch (err) {
    const result = { error: err.message };
    if (err.authRequired) result.authRequired = true;
    if (readerAuthorized && sheet) {
      try { SpreadsheetApp.flush(); result.books = readBooks(sheet); result.today = today(); if (readers) result.readers = readers; } catch (_) {}
    }
    return reply(result);
  } finally {
    if (locked) lock.releaseLock();
  }
}

// Explicit allowlist: the public catalogue never serializes a full book row.
function publicCatalog() {
  return readBooks(getSheet()).map(book => ({
    title: book.title, author: book.author, genre: book.genre, language: book.language,
    recommendedAge: book.recommendedAge, description: book.description,
    available: !isBlocked(book)
  }));
}
function requestReaderAccess(req, withPassword) {
  const identity = readerIdentity(req.ownerName, req.ownerFlat);
  if (!identity.name || !identity.flat) throw new Error('Enter your name and flat number');
  const password = req.password;
  if (withPassword && !validNewPassword(password, identity.flat)) {
    throw new Error('Choose a password of 6 to 64 characters, not your flat number, without leading or trailing spaces');
  }
  // Existing approved, disabled, and credentialed pending accounts are never overwritten.
  // A legacy pending account without a password may submit one for the admin to approve.
  const sheet = getReadersSheet();
  const accounts = readAccounts(sheet);
  const existing = accounts.find(account => readerKey(account) === readerKey(identity));
  if (existing && !(withPassword && existing.status === 'Pending' && !existing.passcodeHash && !existing.passcodeSalt)) return;
  // Best-effort throttling for public requests; pending records can never sign in.
  const store = cache(), globalKey = 'access-requests-total', flatKey = 'access-requests-' + identity.flat;
  const total = Number(store.get(globalKey) || 0), perFlat = Number(store.get(flatKey) || 0);
  if (total >= 30 || perFlat >= 4) throw new Error('Too many new access requests. Please try again in a few minutes.');
  const account = existing || Object.assign(identity, { accountId: Utilities.getUuid(), status: 'Pending' });
  if (withPassword) {
    pepper(true);
    setPasscode(account, password, false);
  }
  saveAccount(sheet, account);
  SpreadsheetApp.flush();
  store.put(globalKey, String(total + 1), 600);
  store.put(flatKey, String(perFlat + 1), 600);
}

function details(req) {
  const title = clean(req.title, 100), author = clean(req.author, 100);
  const genre = clean(req.genre, 50), language = clean(req.language, 30) || 'English';
  const recommendedAge = clean(req.recommendedAge, 20), description = clean(req.description, 300);
  if (!title) throw new Error('Enter the book name');
  if (genre && !GENRES.includes(genre)) throw new Error('Select a valid genre');
  if (!LANGUAGES.includes(language)) throw new Error('Select a language');
  if (recommendedAge && !AGES.includes(recommendedAge)) throw new Error('Select a valid recommended age');
  return { title, author, genre, language, recommendedAge, description };
}

function handle(sheet, req, user, readers, history) {
  if (req.action === 'add') {
    const book = Object.assign({
      id: Utilities.getUuid(), ownerName: user.name, ownerFlat: user.flat,
      borrowerName: '', borrowerFlat: '', from: '', to: '', loanId: ''
    }, details(req));
    writeRow(sheet, sheet.getLastRow() + 1, HEADERS.map(h => book[h]));
    return;
  }

  const books = readBooks(sheet);
  const book = books.find(b => b.id === req.id);
  if (!book) throw new Error('That book is no longer listed');
  const row = book._row;
  const isOwner = same(user, book.ownerName, book.ownerFlat);
  const isBorrower = same(user, book.borrowerName, book.borrowerFlat);
  const blocked = isBlocked(book);

  if (req.action === 'borrow' || req.action === 'lend') {
    const lending = req.action === 'lend';
    if (lending && !isOwner) throw new Error('Only the owner can mark this book as borrowed');
    if (!lending && isOwner) throw new Error('This is your own book');
    if (blocked) throw new Error('Someone has already borrowed this book');
    const selected = readerIdentity(req.borrowerName, req.borrowerFlat);
    const borrower = lending
      ? readers.find(reader => readerKey(reader) === readerKey(selected))
      : user;
    if (!borrower) throw new Error('Select an existing reader. Ask them to sign in first if they are missing.');
    if (same(borrower, book.ownerName, book.ownerFlat)) throw new Error('The owner cannot borrow their own book');
    if (!validDate(req.from) || req.from < today()) {
      throw new Error('Please check the borrowing date');
    }
    // New loans are open-ended. The old to column remains for legacy records.
    Object.assign(book, { borrowerName: borrower.name, borrowerFlat: borrower.flat, from: req.from, to: '', loanId: Utilities.getUuid() });
  } else if (req.action === 'return') {
    if (!isOwner && !isBorrower) throw new Error('Only the owner or borrower can do this');
    if (!blocked) throw new Error('This book is already available');
    const returnDate = req.to === undefined ? today() : req.to;
    if (!validDate(returnDate) || returnDate > today() ||
        (validDate(book.from) && book.from <= today() && returnDate < book.from)) {
      throw new Error('Please check the return date');
    }
    // Assign a stable ID to older in-progress loans before logging them.
    if (!book.loanId) {
      book.loanId = Utilities.getUuid();
      writeRow(sheet, row, HEADERS.map(h => book[h]));
      SpreadsheetApp.flush();
    }
    appendLoanHistory(history, book, returnDate, readers);
    SpreadsheetApp.flush(); // ensure the history row is saved before clearing the active loan
    Object.assign(book, { borrowerName: '', borrowerFlat: '', from: '', to: '', loanId: '' });
  } else if (req.action === 'remove') {
    if (!isOwner) throw new Error('Only the owner can remove this book');
    if (blocked) throw new Error('Get the book back before removing it');
    sheet.deleteRow(row);
    return;
  } else if (req.action === 'edit') {
    if (!isOwner) throw new Error('Only the owner can edit this book');
    Object.assign(book, details(req)); // never accept owner, ID or borrowing changes from client
  } else {
    throw new Error('Unknown action');
  }
  writeRow(sheet, row, HEADERS.map(h => book[h]));
}

// Completed loan ledger for the Sheet owner only; never returned via the library API.
function getBorrowHistorySheet() {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = file.getSheetByName('Borrow History');
  if (!sheet) sheet = file.insertSheet('Borrow History');
  if (sheet.getMaxColumns() < HISTORY_HEADERS.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), HISTORY_HEADERS.length - sheet.getMaxColumns());
  }
  const range = sheet.getRange(1, 1, 1, HISTORY_HEADERS.length);
  if (!sheet.getLastRow()) {
    range.setNumberFormat('@').setValues([HISTORY_HEADERS]);
  } else if (range.getDisplayValues()[0].some((field, i) => field !== HISTORY_HEADERS[i])) {
    throw new Error('Unexpected Borrow History headers. Back up and restore the expected column order.');
  }
  return sheet;
}

function appendLoanHistory(sheet, book, returnDate, readers) {
  // Script lock covers lookup and write. Retrying a partially completed return
  // with the same persisted loanId cannot add a second history row.
  const count = sheet.getLastRow() - 1;
  if (count > 0 && sheet.getRange(2, 1, count, 1).getDisplayValues().some(row => row[0] === book.loanId)) return;

  const identity = readerIdentity(book.borrowerName, book.borrowerFlat);
  const borrower = readers.find(reader => readerKey(reader) === readerKey(identity)) || identity;
  const cancelled = validDate(book.from) && returnDate < book.from;
  const days = validDate(book.from) && !cancelled
    ? Math.round((Date.parse(returnDate + 'T00:00:00Z') - Date.parse(book.from + 'T00:00:00Z')) / 86400000)
    : '';
  const values = [
    book.loanId, clean(book.id, 100), clean(book.title, 100), clean(book.author, 100),
    clean(book.genre, 50), clean(book.language, 30), clean(book.ownerName, 30),
    clean(book.ownerFlat, 10), borrower.name, borrower.flat, clean(book.from, 20),
    returnDate, returnDate.slice(0, 7), days, cancelled ? 'Cancelled' : 'Returned'
  ];
  const row = sheet.getLastRow() + 1;
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), row - sheet.getMaxRows());
  const range = sheet.getRange(row, 1, 1, HISTORY_HEADERS.length);
  range.setNumberFormat('@');
  sheet.getRange(row, HISTORY_HEADERS.indexOf('daysBorrowed') + 1, 1, 1).setNumberFormat('0');
  range.setValues([values]);
}

// Directory contains identities only, not loan or login history.
function readerIdentity(name, flat) {
  return { name: clean(name, 30), flat: clean(flat, 10).toUpperCase().replace(/\s/g, '') };
}
function readerKey(reader) {
  return JSON.stringify([reader.name.toLowerCase(), reader.flat]);
}
const ACCOUNT_HEADERS = ['name', 'flat', 'accountId', 'status', 'passcodeHash', 'passcodeSalt', 'defaultPasscode'];
const REQUIRE_CHANGE = false;
const SESSION_SECONDS = 21600;

function authError(message) {
  const err = new Error(message || 'Please log in again');
  err.authRequired = true;
  throw err;
}
function adminSecret() {
  return PropertiesService.getScriptProperties().getProperty('PASSCODE') || '';
}
function pepper(create) {
  const properties = PropertiesService.getScriptProperties();
  let value = properties.getProperty('READER_PEPPER');
  if (!value && create) {
    value = Utilities.getUuid() + Utilities.getUuid();
    properties.setProperty('READER_PEPPER', value);
  }
  if (!value) throw new Error('Ask the admin to set up reader accounts first');
  return value;
}
function md5(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, value, Utilities.Charset.UTF_8)
    .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}
function passwordHash(salt, passcode) {
  return md5(JSON.stringify([salt, pepper(false), passcode]));
}
function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function validNewPassword(value, flat) {
  return typeof value === 'string' && value.length >= 6 && value.length <= 64 &&
    value.trim() === value && value.toUpperCase().replace(/\s/g, '') !== flat;
}
function acceptableCode(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 64;
}
function activeAccount(account) {
  return account.status === 'Approved' && Boolean(account.accountId && account.passcodeHash && account.passcodeSalt);
}
function matchesPasscode(account, input) {
  if (!activeAccount(account) || !acceptableCode(input)) return false;
  if (account.defaultPasscode === 'yes') input = input.trim().toUpperCase().replace(/\s/g, '');
  return sameSecret(account.passcodeHash, passwordHash(account.passcodeSalt, input));
}
function setPasscode(account, passcode, isDefault) {
  account.passcodeSalt = Utilities.getUuid();
  account.passcodeHash = passwordHash(account.passcodeSalt, passcode);
  account.defaultPasscode = isDefault ? 'yes' : 'no';
}
function accountPublic(account) {
  return { accountId: account.accountId, name: account.name, flat: account.flat };
}
function adminAccounts(accounts) {
  return accounts.map(account => Object.assign(accountPublic(account), {
    status: account.status || 'Pending', defaultPasscode: account.defaultPasscode === 'yes'
  })).sort((a, b) => a.name.localeCompare(b.name) || a.flat.localeCompare(b.flat));
}
function approvedAccounts(accounts) {
  return accounts.filter(activeAccount).map(accountPublic)
    .sort((a, b) => a.name.localeCompare(b.name) || a.flat.localeCompare(b.flat));
}
function getReadersSheet() {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = file.getSheetByName('Readers');
  if (!sheet) sheet = file.insertSheet('Readers');
  if (sheet.getMaxColumns() < ACCOUNT_HEADERS.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), ACCOUNT_HEADERS.length - sheet.getMaxColumns());
  }
  const headerRange = sheet.getRange(1, 1, 1, ACCOUNT_HEADERS.length);
  if (!sheet.getLastRow()) {
    headerRange.setNumberFormat('@').setValues([ACCOUNT_HEADERS]);
    return sheet;
  }
  const header = headerRange.getDisplayValues()[0];
  if (header[0] !== 'name' || header[1] !== 'flat') throw new Error('Unexpected Readers sheet headers. Expected name and flat.');
  for (let i = 2; i < ACCOUNT_HEADERS.length; i++) {
    if (header[i] === ACCOUNT_HEADERS[i]) continue;
    if (header[i] || (sheet.getLastRow() > 1 && !sheet.getRange(2, i + 1, sheet.getLastRow() - 1, 1).isBlank())) {
      throw new Error('Unexpected data in Readers account columns. Back up the sheet before upgrading.');
    }
  }
  if (ACCOUNT_HEADERS.some((h, i) => h !== header[i])) headerRange.setNumberFormat('@').setValues([ACCOUNT_HEADERS]);
  return sheet;
}
function readAccounts(sheet) {
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  const unique = new Map();
  return sheet.getRange(2, 1, count, ACCOUNT_HEADERS.length).getDisplayValues().map((r, i) => {
    const account = Object.fromEntries(ACCOUNT_HEADERS.map((h, j) => [h, r[j]]));
    Object.assign(account, readerIdentity(account.name, account.flat));
    account._row = i + 2;
    return account;
  }).filter(account => {
    if (!account.name || !account.flat) return false;
    const key = readerKey(account);
    if (unique.has(key)) return false;
    unique.set(key, true);
    return true;
  });
}
function saveAccount(sheet, account) {
  if (!account._row) account._row = sheet.getLastRow() + 1;
  if (account._row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), account._row - sheet.getMaxRows());
  sheet.getRange(account._row, 1, 1, ACCOUNT_HEADERS.length).setNumberFormat('@')
    .setValues([ACCOUNT_HEADERS.map(h => account[h] || '')]);
}
function preparePendingAccounts(sheet, books) {
  const accounts = readAccounts(sheet);
  const index = new Map(accounts.map(account => [readerKey(account), account]));
  for (const account of accounts) {
    if (!account.accountId || !['Pending', 'Approved', 'Disabled'].includes(account.status)) {
      account.accountId = account.accountId || Utilities.getUuid();
      account.status = 'Pending';
      account.passcodeHash = account.passcodeSalt = account.defaultPasscode = '';
      saveAccount(sheet, account);
    }
  }
  for (const book of books) {
    for (const identity of [readerIdentity(book.ownerName, book.ownerFlat), readerIdentity(book.borrowerName, book.borrowerFlat)]) {
      if (!identity.name || !identity.flat || index.has(readerKey(identity))) continue;
      const account = Object.assign(identity, { accountId: Utilities.getUuid(), status: 'Pending' });
      saveAccount(sheet, account);
      index.set(readerKey(account), account);
    }
  }
  return readAccounts(sheet);
}
function approveAccount(sheet, account) {
  account.accountId = account.accountId || Utilities.getUuid();
  // Preserve the password chosen during an access request. Admin-added readers
  // and older pending records without credentials keep the existing default flow.
  const preservePassword = account.status === 'Pending' && account.passcodeHash && account.passcodeSalt && account.defaultPasscode === 'no';
  account.status = 'Approved';
  if (!preservePassword) setPasscode(account, account.flat, true);
  saveAccount(sheet, account);
}
function adminAction(req, sheet, accounts) {
  if (req.action === 'adminList') return { accounts: adminAccounts(accounts) };
  if (req.action === 'adminAdd') {
    const identity = readerIdentity(req.ownerName, req.ownerFlat);
    if (!identity.name || !identity.flat) throw new Error('Enter owner name and flat number');
    let account = accounts.find(x => readerKey(x) === readerKey(identity));
    if (account && activeAccount(account)) throw new Error('This reader is already approved');
    if (!account) account = identity;
    approveAccount(sheet, account);
  } else {
    const account = accounts.find(x => x.accountId === req.accountId);
    if (!account) throw new Error('Reader not found');
    if (req.action === 'adminApprove') {
      if (activeAccount(account)) throw new Error('This reader is already approved');
      approveAccount(sheet, account);
    } else if (req.action === 'adminReset') {
      if (!activeAccount(account)) throw new Error('Approve this reader first');
      setPasscode(account, account.flat, true);
      saveAccount(sheet, account);
    } else if (req.action === 'adminDisable') {
      account.status = 'Disabled';
      account.passcodeHash = account.passcodeSalt = account.defaultPasscode = '';
      saveAccount(sheet, account);
    } else {
      throw new Error('Unknown admin action');
    }
  }
  return { accounts: adminAccounts(readAccounts(sheet)) };
}
function cache() {
  return CacheService.getScriptCache();
}
function tokenKey(token) {
  return typeof token === 'string' && /^[a-zA-Z0-9-]{40,100}$/.test(token) ? 'session-' + token : '';
}
function adminVersion() {
  return passwordHash('admin-session', adminSecret());
}
function issueSession(role, account) {
  const token = Utilities.getUuid() + Utilities.getUuid();
  const session = role === 'admin'
    ? { role, version: adminVersion() }
    : { role, accountId: account.accountId, version: account.passcodeHash };
  cache().put(tokenKey(token), JSON.stringify(session), SESSION_SECONDS);
  return Object.assign({ token, role }, account ? accountPublic(account) : {},
    { mustChange: Boolean(account && REQUIRE_CHANGE && account.defaultPasscode === 'yes'), defaultPasscode: Boolean(account && account.defaultPasscode === 'yes') });
}
function readSession(token) {
  const key = tokenKey(token);
  const raw = key && cache().get(key);
  if (!raw) authError();
  try { return JSON.parse(raw); } catch (_) { authError(); }
}
function removeSession(token) {
  const key = tokenKey(token);
  if (key) cache().remove(key);
}
function checkThrottle(scope) {
  if (Number(cache().get('failed-' + scope) || 0) >= (scope === 'admin' ? 8 : 10)) {
    throw new Error('Too many unsuccessful attempts. Please try again in five minutes.');
  }
}
function failedLogin(scope) {
  const key = 'failed-' + scope;
  cache().put(key, String(Number(cache().get(key) || 0) + 1), 300);
  throw new Error('Incorrect password or no approved reader found');
}
function clearThrottle(scope) {
  cache().remove('failed-' + scope);
}

function today() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function validDate(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const date = new Date(d + 'T00:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === d;
}

function isBlocked(book) {
  // Fail closed even if a borrower/date cell was accidentally cleared in the Sheet.
  return Boolean(book.borrowerName || book.borrowerFlat || book.from || book.to || book.loanId);
}

function getSheet() {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = file.getSheetByName('Books');
  if (!sheet) sheet = file.insertSheet('Books');
  if (sheet.getMaxColumns() < HEADERS.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), HEADERS.length - sheet.getMaxColumns());
  }
  if (!sheet.getLastRow()) {
    writeRow(sheet, 1, HEADERS);
    return sheet;
  }
  const width = Math.max(sheet.getLastColumn(), HEADERS.length);
  const header = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  if (ORIGINAL_HEADERS.some((h, i) => header[i] !== h)) {
    throw new Error('The Books sheet headers were changed. Restore the original column order before upgrading.');
  }
  // Only append missing headers into genuinely empty columns; never overwrite data.
  for (let i = ORIGINAL_HEADERS.length; i < HEADERS.length; i++) {
    if (header[i] === HEADERS[i]) continue;
    if (header[i] || (sheet.getLastRow() > 1 &&
        !sheet.getRange(2, i + 1, sheet.getLastRow() - 1, 1).isBlank())) {
      throw new Error('Unexpected data in the Books sheet upgrade columns. Please back up and check the sheet.');
    }
  }
  if (HEADERS.slice(8).some((h, i) => header[i + 8] !== h)) {
    sheet.getRange(1, 9, 1, HEADERS.length - 8).setNumberFormat('@').setValues([HEADERS.slice(8)]);
  }
  return sheet;
}

function writeRow(sheet, row, values) {
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), row - sheet.getMaxRows());
  sheet.getRange(row, 1, 1, HEADERS.length).setNumberFormat('@').setValues([values]);
}

function readBooks(sheet) {
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  return sheet.getRange(2, 1, count, HEADERS.length).getDisplayValues()
    .map((r, i) => {
      const book = Object.fromEntries(HEADERS.map((h, j) => [h, r[j]]));
      // Non-enumerable: backend can address true row even after blank rows, clients never see it.
      Object.defineProperty(book, '_row', { value: i + 2 });
      return book;
    }).filter(book => book.id);
}

// Plain text and prevention of spreadsheet formula injection.
function clean(value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().replace(/^[=+\-@' ]+/, '').slice(0, max) : '';
}
function same(user, name, flat) {
  return user.name.toLowerCase() === name.toLowerCase() && user.flat === flat.toUpperCase().replace(/\s/g, '');
}
function reply(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
