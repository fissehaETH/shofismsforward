/**
 * ShopPay Verifier — Google Apps Script Web App Registry
 * Stores encrypted owner profiles in the "Users" sheet and encrypted
 * salesperson records in the "Salespeople" sheet.
 *
 * Deployment steps:
 * 1. Open script.google.com attached to your target Google Spreadsheet
 *    (or bind via SpreadsheetApp.openById('YOUR_SPREADSHEET_ID') if standalone).
 * 2. Paste this entire file into Code.gs and save.
 * 3. Click Deploy -> Manage deployments (or New deployment) -> Web app.
 * 4. Execute as: Me | Who has access: Anyone.
 * 5. Deploy and verify the /exec URL matches your app configuration.
 */

var USERS_SHEET_NAME = 'Users';
var SALESPEOPLE_SHEET_NAME = 'Salespeople';
var BANK_WHITELIST_SHEET_NAME = 'BankWhitelist';

// Optional: if you set a Script Property named SHARED_SECRET, requests must
// include matching `sharedSecret` in the JSON payload.
function getSpreadsheet_() {
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  var props = PropertiesService.getScriptProperties();
  var sheetId = props.getProperty('SPREADSHEET_ID');
  if (sheetId) {
    return SpreadsheetApp.openById(sheetId);
  }
  throw new Error(
    'No bound spreadsheet found. Create this script inside a Google Sheet (Extensions -> Apps Script) or set SPREADSHEET_ID in Script Properties.'
  );
}

function ensureSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getUsersSheet_(ss) {
  return ensureSheet_(ss, USERS_SHEET_NAME, [
    'userId',
    'emailHash',
    'passwordHash',
    'encryptedProfile',
    'status',
    'createdAt',
    'updatedAt',
  ]);
}

function getSalespeopleSheet_(ss) {
  return ensureSheet_(ss, SALESPEOPLE_SHEET_NAME, [
    'salespersonId',
    'ownerUserId',
    'encryptedInfo',
    'isOnDuty',
    'createdAt',
    'updatedAt',
  ]);
}

function getBankWhitelistSheet_(ss) {
  return ensureSheet_(ss, BANK_WHITELIST_SHEET_NAME, [
    'ownerUserId',
    'encryptedWhitelist',
    'updatedAt',
  ]);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function doGet() {
  return jsonOut_({
    ok: true,
    service: 'ShopPay Encrypted Google Sheet Registry',
    sheets: [USERS_SHEET_NAME, SALESPEOPLE_SHEET_NAME, BANK_WHITELIST_SHEET_NAME],
  });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    var raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var body = JSON.parse(raw);

    var expectedSecret = PropertiesService.getScriptProperties().getProperty('SHARED_SECRET');
    if (expectedSecret && body.sharedSecret !== expectedSecret) {
      return jsonOut_({ ok: false, error: 'Unauthorized Apps Script request' });
    }

    var ss = getSpreadsheet_();
    var action = String(body.action || '');

    if (action === 'registerUser') {
      return jsonOut_(handleRegisterUser_(ss, body));
    }
    if (action === 'getUserByEmailHash') {
      return jsonOut_(handleGetUserByEmailHash_(ss, body));
    }
    if (action === 'getUserById') {
      return jsonOut_(handleGetUserById_(ss, body));
    }
    if (action === 'updateUser') {
      return jsonOut_(handleUpdateUser_(ss, body));
    }
    if (action === 'deleteUser') {
      return jsonOut_(handleDeleteUser_(ss, body));
    }
    if (action === 'listSalespeople') {
      return jsonOut_(handleListSalespeople_(ss, body));
    }
    if (action === 'upsertSalesperson') {
      return jsonOut_(handleUpsertSalesperson_(ss, body));
    }
    if (action === 'deleteSalesperson') {
      return jsonOut_(handleDeleteSalesperson_(ss, body));
    }
    if (action === 'syncSalespeople') {
      return jsonOut_(handleSyncSalespeople_(ss, body));
    }
    if (action === 'syncBankWhitelist') {
      return jsonOut_(handleSyncBankWhitelist_(ss, body));
    }
    if (action === 'getBankWhitelist') {
      return jsonOut_(handleGetBankWhitelist_(ss, body));
    }

    return jsonOut_({ ok: false, error: 'Unsupported action: ' + action });
  } catch (err) {
    return jsonOut_({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  } finally {
    lock.releaseLock();
  }
}

function handleRegisterUser_(ss, body) {
  var userId = String(body.userId || '').trim();
  var emailHash = String(body.emailHash || '').trim();
  var passwordHash = String(body.passwordHash || '').trim();
  var encryptedProfile = String(body.encryptedProfile || '').trim();
  var nowIso = String(body.createdAt || new Date().toISOString());

  if (!userId || !emailHash || !passwordHash || !encryptedProfile) {
    return { ok: false, error: 'Missing required encrypted user registration fields' };
  }

  var sheet = getUsersSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][1]) === emailHash && String(rows[i][4]) !== 'deleted') {
      return { ok: false, error: 'An account with this email already exists' };
    }
    if (String(rows[i][0]) === userId) {
      return { ok: false, error: 'Duplicate userId' };
    }
  }

  sheet.appendRow([
    userId,
    emailHash,
    passwordHash,
    encryptedProfile,
    'active',
    nowIso,
    nowIso,
  ]);

  return { ok: true, userId: userId };
}

function handleGetUserByEmailHash_(ss, body) {
  var emailHash = String(body.emailHash || '').trim();
  if (!emailHash) {
    return { ok: false, error: 'emailHash is required' };
  }

  var sheet = getUsersSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][1]) === emailHash && String(rows[i][4]) !== 'deleted') {
      return {
        ok: true,
        user: {
          userId: String(rows[i][0]),
          emailHash: String(rows[i][1]),
          passwordHash: String(rows[i][2]),
          encryptedProfile: String(rows[i][3]),
          createdAt: String(rows[i][5]),
          updatedAt: String(rows[i][6]),
        },
      };
    }
  }

  return { ok: false, error: 'User not found' };
}

function handleGetUserById_(ss, body) {
  var userId = String(body.userId || '').trim();
  if (!userId) {
    return { ok: false, error: 'userId is required' };
  }

  var sheet = getUsersSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === userId && String(rows[i][4]) !== 'deleted') {
      return {
        ok: true,
        user: {
          userId: String(rows[i][0]),
          emailHash: String(rows[i][1]),
          passwordHash: String(rows[i][2]),
          encryptedProfile: String(rows[i][3]),
          createdAt: String(rows[i][5]),
          updatedAt: String(rows[i][6]),
        },
      };
    }
  }

  return { ok: false, error: 'User not found' };
}

function handleUpdateUser_(ss, body) {
  var userId = String(body.userId || '').trim();
  var emailHash = String(body.emailHash || '').trim();
  var passwordHash = body.passwordHash ? String(body.passwordHash).trim() : '';
  var encryptedProfile = String(body.encryptedProfile || '').trim();
  var updatedAt = String(body.updatedAt || new Date().toISOString());

  if (!userId || !emailHash || !encryptedProfile) {
    return { ok: false, error: 'userId, emailHash, and encryptedProfile are required' };
  }

  var sheet = getUsersSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  var targetRowIndex = -1;

  for (var i = 1; i < rows.length; i++) {
    var rowUserId = String(rows[i][0]);
    var rowEmailHash = String(rows[i][1]);
    var rowStatus = String(rows[i][4]);
    if (rowUserId === userId && rowStatus !== 'deleted') {
      targetRowIndex = i + 1;
    } else if (rowEmailHash === emailHash && rowUserId !== userId && rowStatus !== 'deleted') {
      return { ok: false, error: 'Another account already uses this email address' };
    }
  }

  if (targetRowIndex === -1) {
    // Insert if missing locally in sheet
    if (!passwordHash) {
      return { ok: false, error: 'User record not found in sheet' };
    }
    sheet.appendRow([
      userId,
      emailHash,
      passwordHash,
      encryptedProfile,
      'active',
      updatedAt,
      updatedAt,
    ]);
    return { ok: true, userId: userId };
  }

  sheet.getRange(targetRowIndex, 2).setValue(emailHash);
  if (passwordHash) {
    sheet.getRange(targetRowIndex, 3).setValue(passwordHash);
  }
  sheet.getRange(targetRowIndex, 4).setValue(encryptedProfile);
  sheet.getRange(targetRowIndex, 7).setValue(updatedAt);

  return { ok: true, userId: userId };
}

function handleDeleteUser_(ss, body) {
  var userId = String(body.userId || '').trim();
  if (!userId) {
    return { ok: false, error: 'userId is required' };
  }

  var usersSheet = getUsersSheet_(ss);
  var userRows = usersSheet.getDataRange().getValues();
  var deletedUser = false;

  for (var i = userRows.length - 1; i >= 1; i--) {
    if (String(userRows[i][0]) === userId) {
      usersSheet.deleteRow(i + 1);
      deletedUser = true;
    }
  }

  var spSheet = getSalespeopleSheet_(ss);
  var spRows = spSheet.getDataRange().getValues();
  var deletedSalespeople = 0;

  for (var j = spRows.length - 1; j >= 1; j--) {
    if (String(spRows[j][1]) === userId) {
      spSheet.deleteRow(j + 1);
      deletedSalespeople++;
    }
  }

  var bwSheet = getBankWhitelistSheet_(ss);
  var bwRows = bwSheet.getDataRange().getValues();
  for (var k = bwRows.length - 1; k >= 1; k--) {
    if (String(bwRows[k][0]) === userId) {
      bwSheet.deleteRow(k + 1);
    }
  }

  return {
    ok: true,
    deletedUser: deletedUser,
    deletedSalespeople: deletedSalespeople,
  };
}

function handleListSalespeople_(ss, body) {
  var ownerUserId = String(body.ownerUserId || '').trim();
  if (!ownerUserId) {
    return { ok: false, error: 'ownerUserId is required' };
  }

  var sheet = getSalespeopleSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  var result = [];

  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][1]) === ownerUserId) {
      result.push({
        salespersonId: String(rows[i][0]),
        ownerUserId: String(rows[i][1]),
        encryptedInfo: String(rows[i][2]),
        isOnDuty: rows[i][3] === true || String(rows[i][3]).toLowerCase() === 'true',
        createdAt: String(rows[i][4]),
        updatedAt: String(rows[i][5]),
      });
    }
  }

  return { ok: true, salespeople: result };
}

function handleUpsertSalesperson_(ss, body) {
  var salespersonId = String(body.salespersonId || '').trim();
  var ownerUserId = String(body.ownerUserId || '').trim();
  var encryptedInfo = String(body.encryptedInfo || '').trim();
  var isOnDuty = Boolean(body.isOnDuty);
  var createdAt = String(body.createdAt || new Date().toISOString());
  var updatedAt = String(body.updatedAt || new Date().toISOString());

  if (!salespersonId || !ownerUserId || !encryptedInfo) {
    return { ok: false, error: 'salespersonId, ownerUserId, and encryptedInfo are required' };
  }

  var sheet = getSalespeopleSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === salespersonId && String(rows[i][1]) === ownerUserId) {
      sheet.getRange(i + 1, 3).setValue(encryptedInfo);
      sheet.getRange(i + 1, 4).setValue(isOnDuty);
      sheet.getRange(i + 1, 6).setValue(updatedAt);
      return { ok: true, salespersonId: salespersonId };
    }
  }

  sheet.appendRow([
    salespersonId,
    ownerUserId,
    encryptedInfo,
    isOnDuty,
    createdAt,
    updatedAt,
  ]);
  return { ok: true, salespersonId: salespersonId };
}

function handleDeleteSalesperson_(ss, body) {
  var salespersonId = String(body.salespersonId || '').trim();
  var ownerUserId = String(body.ownerUserId || '').trim();

  if (!salespersonId || !ownerUserId) {
    return { ok: false, error: 'salespersonId and ownerUserId are required' };
  }

  var sheet = getSalespeopleSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  var removed = false;

  for (var i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][0]) === salespersonId && String(rows[i][1]) === ownerUserId) {
      sheet.deleteRow(i + 1);
      removed = true;
    }
  }

  return { ok: true, removed: removed };
}

function handleSyncSalespeople_(ss, body) {
  var ownerUserId = String(body.ownerUserId || '').trim();
  var items = Array.isArray(body.salespeople) ? body.salespeople : [];
  if (!ownerUserId) {
    return { ok: false, error: 'ownerUserId is required' };
  }

  var sheet = getSalespeopleSheet_(ss);
  var rows = sheet.getDataRange().getValues();

  for (var i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][1]) === ownerUserId) {
      sheet.deleteRow(i + 1);
    }
  }

  var nowIso = new Date().toISOString();
  for (var k = 0; k < items.length; k++) {
    var item = items[k] || {};
    var spId = String(item.salespersonId || '').trim();
    var enc = String(item.encryptedInfo || '').trim();
    if (!spId || !enc) continue;
    sheet.appendRow([
      spId,
      ownerUserId,
      enc,
      Boolean(item.isOnDuty),
      String(item.createdAt || nowIso),
      String(item.updatedAt || nowIso),
    ]);
  }

  return { ok: true, count: items.length };
}

function handleSyncBankWhitelist_(ss, body) {
  var ownerUserId = String(body.ownerUserId || '').trim();
  var encryptedWhitelist = String(body.encryptedWhitelist || '').trim();
  var updatedAt = String(body.updatedAt || new Date().toISOString());

  if (!ownerUserId || !encryptedWhitelist) {
    return { ok: false, error: 'ownerUserId and encryptedWhitelist are required' };
  }

  var sheet = getBankWhitelistSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === ownerUserId) {
      sheet.getRange(i + 1, 2).setValue(encryptedWhitelist);
      sheet.getRange(i + 1, 3).setValue(updatedAt);
      return { ok: true, ownerUserId: ownerUserId };
    }
  }

  sheet.appendRow([ownerUserId, encryptedWhitelist, updatedAt]);
  return { ok: true, ownerUserId: ownerUserId };
}

function handleGetBankWhitelist_(ss, body) {
  var ownerUserId = String(body.ownerUserId || '').trim();
  if (!ownerUserId) {
    return { ok: false, error: 'ownerUserId is required' };
  }

  var sheet = getBankWhitelistSheet_(ss);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === ownerUserId) {
      return {
        ok: true,
        encryptedWhitelist: String(rows[i][1]),
        updatedAt: String(rows[i][2]),
      };
    }
  }

  return { ok: true, encryptedWhitelist: '', updatedAt: '' };
}
