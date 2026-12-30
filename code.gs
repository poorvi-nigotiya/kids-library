// Backend for the Kids Book Library. Paste into Extensions > Apps Script of a Google Sheet.
// Set the secret code under Project Settings > Script properties: PASSCODE = something

const HEADERS = ['id', 'title', 'ownerName', 'ownerFlat', 'borrowerName', 'borrowerFlat', 'from', 'to'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000); // stops two kids borrowing the same book at once
    const req = JSON.parse(e.postData.contents);
    const passcode = PropertiesService.getScriptProperties().getProperty('PASSCODE');
    if (!passcode || req.passcode !== passcode) throw new Error('Wrong secret code');

    const user = { name: clean(req.name, 30), flat: clean(req.flat, 10).toUpperCase().replace(/\s/g, '') };
    if (!user.name || !user.flat) throw new Error('Enter your name and flat number');

    const sheet = getSheet();
    if (req.action !== 'list') handle(sheet, req, user);
    return reply({ books: readBooks(sheet) });
  } catch (err) {
    return reply({ error: err.message });
  } finally {
    lock.releaseLock();
  }
}

function handle(sheet, req, user) {
  if (req.action === 'add') {
    const title = clean(req.title, 100);
    if (!title) throw new Error('Enter the book name');
    writeRow(sheet, sheet.getLastRow() + 1,
      [Utilities.getUuid(), title, user.name, user.flat, '', '', '', '']);
    return;
  }

  const books = readBooks(sheet);
  const index = books.findIndex(b => b.id === req.id);
  if (index < 0) throw new Error('That book is no longer listed');
  const book = books[index];
  const row = index + 2; // row 1 is the header
  const isOwner = same(user, book.ownerName, book.ownerFlat);
  const isBorrower = same(user, book.borrowerName, book.borrowerFlat);

  if (req.action === 'borrow') {
    if (isOwner) throw new Error('This is your own book');
    if (book.borrowerName) throw new Error('Someone has already taken this book');
    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d);
    if (!isDate(req.from) || !isDate(req.to) || req.to < req.from || req.to < today) {
      throw new Error('Please check the dates');
    }
    Object.assign(book, { borrowerName: user.name, borrowerFlat: user.flat, from: req.from, to: req.to });
  } else if (req.action === 'return') {
    if (!isOwner && !isBorrower) throw new Error('Only the owner or borrower can do this');
    Object.assign(book, { borrowerName: '', borrowerFlat: '', from: '', to: '' }); // no history kept
  } else if (req.action === 'remove') {
    if (!isOwner) throw new Error('Only the owner can remove this book');
    if (book.borrowerName) throw new Error('Get the book back before removing it');
    sheet.deleteRow(row);
    return;
  } else {
    throw new Error('Unknown action');
  }
  writeRow(sheet, row, HEADERS.map(h => book[h]));
}

function getSheet() {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = file.getSheetByName('Books');
  if (!sheet) {
    sheet = file.insertSheet('Books');
    writeRow(sheet, 1, HEADERS);
  }
  return sheet;
}

// Plain-text format stops Sheets turning dates or flat numbers into something else
function writeRow(sheet, row, values) {
  sheet.getRange(row, 1, 1, HEADERS.length).setNumberFormat('@').setValues([values]);
}

function readBooks(sheet) {
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  return sheet.getRange(2, 1, count, HEADERS.length).getDisplayValues()
    .map(r => Object.fromEntries(HEADERS.map((h, i) => [h, r[i]])));
}

// Trims text and blocks spreadsheet formulas
function clean(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().replace(/^[=+\-@' ]+/, '').slice(0, max);
}

function same(user, name, flat) {
  return user.name.toLowerCase() === name.toLowerCase() && user.flat === flat;
}

function reply(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
