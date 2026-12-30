// Kids Book Library — Phase 1. Bound to the Google Sheet.
// Set PASSCODE in Apps Script > Project Settings > Script properties.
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
  let locked = false, sheet = null, readers = null;
  try {
    const req = JSON.parse(e.postData.contents);
    const passcode = PropertiesService.getScriptProperties().getProperty('PASSCODE');
    if (!passcode || req.passcode !== passcode) throw new Error('Wrong secret code');
    const user = { name: clean(req.name, 30), flat: clean(req.flat, 10).toUpperCase().replace(/\s/g, '') };
    if (!user.name || !user.flat) throw new Error('Enter your name and flat number');

    lock.waitLock(20000);
    locked = true;
    sheet = getSheet();
    const history = getBorrowHistorySheet();
    readers = syncReaders(getReadersSheet(), readBooks(sheet), user);
    if (req.action !== 'list') handle(sheet, req, user, readers, history);
    SpreadsheetApp.flush(); // commit writes before releasing the script-wide lock
    return reply({ books: readBooks(sheet), readers, today: today() });
  } catch (err) {
    const result = { error: err.message };
    // Refresh stale cards after an authorized request fails, without leaking data on failed login.
    if (locked && sheet) {
      try { SpreadsheetApp.flush(); result.books = readBooks(sheet); result.today = today(); if (readers) result.readers = readers; } catch (_) {}
    }
    return reply(result);
  } finally {
    if (locked) lock.releaseLock();
  }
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
function getReadersSheet() {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = file.getSheetByName('Readers');
  if (!sheet) sheet = file.insertSheet('Readers');
  if (sheet.getMaxColumns() < 2) sheet.insertColumnsAfter(sheet.getMaxColumns(), 2 - sheet.getMaxColumns());
  if (!sheet.getLastRow()) {
    sheet.getRange(1, 1, 1, 2).setNumberFormat('@').setValues([['name', 'flat']]);
  } else {
    const header = sheet.getRange(1, 1, 1, 2).getDisplayValues()[0];
    if (header[0] !== 'name' || header[1] !== 'flat') {
      throw new Error('Unexpected Readers sheet headers. Expected name and flat.');
    }
  }
  return sheet;
}
function syncReaders(sheet, books, user) {
  const count = sheet.getLastRow() - 1;
  const existing = count > 0 ? sheet.getRange(2, 1, count, 2).getDisplayValues() : [];
  const directory = new Map();
  for (const [name, flat] of existing) {
    const reader = readerIdentity(name, flat);
    if (reader.name && reader.flat) directory.set(readerKey(reader), reader);
  }
  const additions = [];
  const add = (reader) => {
    if (!reader.name || !reader.flat || directory.has(readerKey(reader))) return;
    directory.set(readerKey(reader), reader);
    additions.push([reader.name, reader.flat]);
  };
  // Seed from current book ownership and active loans, then remember the authenticated reader.
  for (const book of books) {
    add(readerIdentity(book.ownerName, book.ownerFlat));
    add(readerIdentity(book.borrowerName, book.borrowerFlat));
  }
  add(readerIdentity(user.name, user.flat));
  if (additions.length) {
    const start = sheet.getLastRow() + 1;
    const last = start + additions.length - 1;
    if (last > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), last - sheet.getMaxRows());
    sheet.getRange(start, 1, additions.length, 2).setNumberFormat('@').setValues(additions);
  }
  return [...directory.values()].sort((a, b) => a.name.localeCompare(b.name) || a.flat.localeCompare(b.flat));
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
