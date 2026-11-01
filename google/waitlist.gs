/**
 * Snap Theory waitlist: saves sign-ups from the website into this Google Sheet.
 *
 * Setup (once, about 5 minutes; full steps with pictures-free wording are in LAUNCH.md):
 *   1. Signed in to the Snap Theory Gmail, create a blank Google Sheet named "Snap Theory waitlist".
 *   2. Extensions > Apps Script. Delete what's there, paste this whole file, click Save.
 *   3. Deploy > New deployment > type "Web app". Execute as: Me. Who has access: Anyone. Deploy, allow access.
 *   4. Copy the Web app URL and add it in Cloudflare as the secret WAITLIST_SHEET_URL.
 *
 * Each person gets one row (signing up again with the same email updates their row).
 * The "Summary" tab counts the answers so you can see what people would pay at a glance.
 */

// Send each new sign-up a short "you're on the list" email from this Gmail. Set to false to turn off.
var SEND_CONFIRMATION = true;
// Email yourself (this Gmail) whenever someone new joins. Set to false to turn off.
var NOTIFY_ME = false;

var HEADERS = ['Joined', 'Email', 'Would pay / month', 'Features they want', 'Next sport', 'How they found us', 'Has account', 'Signed up from', 'Country', 'Last updated'];
var PRICES = ['$5', '$10', '$15', '$20', '$30+', 'Free only'];

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var d = JSON.parse(e.postData.contents);
    var email = String(d.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply({ ok: false, error: 'bad email' });

    var sheet = waitlistSheet();
    var now = new Date();
    var row = [
      now,
      email,
      clean(d.wants),
      (d.features || []).map(clean).join(', '),
      clean(d.sport),
      clean(d.heard),
      d.hasAccount ? 'Yes' : 'No',
      clean(d.source),
      clean(d.country),
      now,
    ];

    // Update the existing row for this email, if any (keeps the original Joined date).
    var last = sheet.getLastRow();
    var found = 0;
    if (last > 1) {
      var emails = sheet.getRange(2, 2, last - 1, 1).getValues();
      for (var i = 0; i < emails.length; i++) if (emails[i][0] === email) { found = i + 2; break; }
    }
    if (found) {
      row[0] = sheet.getRange(found, 1).getValue();
      sheet.getRange(found, 1, 1, row.length).setValues([row]);
    } else {
      sheet.appendRow(row);
      if (SEND_CONFIRMATION) confirm(email);
      if (NOTIFY_ME) MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'New Snap Theory waitlist sign-up', email + ' would pay ' + (row[2] || '(no answer)'));
    }
    summary();
    return reply({ ok: true, updated: !!found });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Visiting the web app URL in a browser shows this, which is a quick way to check the deployment works.
function doGet() {
  return reply({ ok: true, message: 'Snap Theory waitlist is connected.' });
}

function waitlistSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Waitlist');
  if (!sheet) {
    sheet = ss.getSheets()[0];
    sheet.setName('Waitlist');
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold').setBackground('#c6ff3a');
    sheet.getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
    sheet.getRange('J:J').setNumberFormat('yyyy-mm-dd hh:mm');
    sheet.setColumnWidth(2, 240);
    sheet.setColumnWidth(4, 320);
  }
  return sheet;
}

/** Rebuilds the Summary tab: totals, the price poll, and which features people want. */
function summary() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var s = ss.getSheetByName('Summary') || ss.insertSheet('Summary');
  s.clear();
  var rows = [['Snap Theory waitlist', ''], ['People on the list', '=COUNTA(Waitlist!B2:B)'], ['', ''], ['Would pay per month', 'People']];
  PRICES.forEach(function (p) { rows.push([p, '=COUNTIF(Waitlist!C2:C,"' + p + '")']); });
  rows.push(['', ''], ['Features they want', 'People']);
  ['Every season since 1999', 'Situational filters', 'Strategy finder', 'Player prop splits', 'Email alerts', 'No ads', 'More sports'].forEach(function (f) {
    rows.push([f, '=COUNTIF(Waitlist!D2:D,"*' + f + '*")']);
  });
  rows.push(['', ''], ['Next sport', 'People']);
  ['NBA', 'MLB', 'NHL', 'College football', 'College basketball', 'Just NFL'].forEach(function (sp) {
    rows.push([sp, '=COUNTIF(Waitlist!E2:E,"' + sp + '")']);
  });
  s.getRange(1, 1, rows.length, 2).setValues(rows);
  s.getRange('A1').setFontWeight('bold').setFontSize(14);
  [4, 4 + PRICES.length + 2, 4 + PRICES.length + 2 + 8 + 1].forEach(function (r) { s.getRange(r, 1, 1, 2).setFontWeight('bold'); });
  s.setColumnWidth(1, 240);
}

function confirm(email) {
  try {
    MailApp.sendEmail({
      to: email,
      subject: "You're on the Snap Theory Premium waitlist",
      htmlBody:
        '<p>Thanks for joining the Snap Theory Premium waitlist.</p>' +
        "<p>We'll email you once when Premium launches, with founding-member pricing. Until then, everything free on the site is yours to use.</p>" +
        '<p>Snap Theory</p><p style="color:#888;font-size:12px">21+. Gambling problem? Call 1-800-GAMBLER. To be removed from the list, just reply to this email.</p>',
      name: 'Snap Theory',
    });
  } catch (err) {
    // Daily email limit reached or similar: the sign-up is still saved.
  }
}

function clean(v) {
  return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/^[=+\-@]/, "'").slice(0, 200);
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
