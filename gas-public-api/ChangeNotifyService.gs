/**
 * JS Neurominds V1 — gas-public-api/ChangeNotifyService.gs
 * Receives "website content changed" reports from the GitHub Action (scripts/notify-change.js) and
 *   1. emails them (HTML body + PDF attachment) to the owner, the editor and the maintainer,
 *   2. saves the PDF in the Drive folder "JS Neurominds — change reports",
 *   3. appends a row to the Google Sheet "JS Neurominds — Website change log".
 * All of it uses the clinic Google account's free quota (MailApp ≈ 100 recipients/day on Gmail).
 *
 * Security: the endpoint is public, so every call must carry the shared secret stored in the
 * Script Property NOTIFY_SECRET (set it by running setupChangeNotify() once). Recipients are
 * validated and capped; the HTML is only ever mailed/PDF'd, never rendered on a site.
 *
 * Setup: docs/CHANGE_NOTIFICATIONS.md.
 */

var ChangeNotifyService = {
  MAX_RECIPIENTS: 8,
  MAX_HTML: 400000,
  EMAIL_RE: /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/,

  /** Constant-time-ish string compare so the secret can't be probed by timing. */
  _same: function (a, b) {
    a = String(a || ''); b = String(b || '');
    var diff = a.length ^ b.length;
    for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
    return diff === 0;
  },

  send: function (p) {
    p = p || {};
    var secret = getProp_('NOTIFY_SECRET');
    if (!secret) return { success: false, error: 'NOTIFY_SECRET is not set. Run setupChangeNotify() in the Apps Script editor.', code: 'NOT_CONFIGURED' };
    if (!ChangeNotifyService._same(p.secret, secret)) return { success: false, error: 'Forbidden', code: 'FORBIDDEN' };

    var html = String(p.html || '');
    if (!html || html.length > ChangeNotifyService.MAX_HTML) return { success: false, error: 'Report is empty or too large', code: 'BAD_REPORT' };
    var seen = {}; var to = [];
    (p.to || []).forEach(function (e) {
      e = String(e || '').trim().toLowerCase();
      if (ChangeNotifyService.EMAIL_RE.test(e) && !seen[e]) { seen[e] = true; to.push(e); }
    });
    to = to.slice(0, ChangeNotifyService.MAX_RECIPIENTS);
    if (!to.length) return { success: false, error: 'No valid recipients', code: 'NO_RECIPIENTS' };
    var subject = String(p.subject || 'Website change report').replace(/[\r\n]+/g, ' ').slice(0, 200);
    var pdfName = String(p.pdfName || 'website-change.pdf').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
    if (!/\.pdf$/i.test(pdfName)) pdfName += '.pdf';

    if (MailApp.getRemainingDailyQuota() < to.length) {
      ChangeNotifyService._log(p, to, 'skipped_quota', '');
      return { success: false, error: 'Daily email quota exhausted', code: 'QUOTA' };
    }

    var pdf = null; var pdfUrl = '';
    try {
      pdf = Utilities.newBlob(html, 'text/html', 'report.html').getAs('application/pdf').setName(pdfName);
      pdfUrl = ChangeNotifyService._archive(pdf);
    } catch (e) { pdf = null; /* still send the email without the attachment */ }

    var opts = { to: to.join(','), subject: subject, htmlBody: html, body: String(p.text || subject), name: 'JS Neurominds Website', noReply: false };
    if (pdf) opts.attachments = [pdf];
    MailApp.sendEmail(opts);
    ChangeNotifyService._log(p, to, 'sent', pdfUrl);
    return { success: true, data: { sent: to.length, pdf: !!pdf, archived: pdfUrl } };
  },

  _folder: function () {
    var name = 'JS Neurominds — change reports';
    var it = DriveApp.getFoldersByName(name);
    return it.hasNext() ? it.next() : DriveApp.createFolder(name);
  },

  _archive: function (pdfBlob) {
    try { return ChangeNotifyService._folder().createFile(pdfBlob).getUrl(); } catch (e) { return ''; }
  },

  _sheet: function () {
    var id = getProp_('CHANGE_LOG_SHEET_ID');
    var ss;
    if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
    if (!ss) {
      ss = SpreadsheetApp.create('JS Neurominds — Website change log');
      PropertiesService.getScriptProperties().setProperty('CHANGE_LOG_SHEET_ID', ss.getId());
      var sh = ss.getSheets()[0]; sh.setName('Changes');
      sh.appendRow(['Time (IST)', 'Status', 'Changed by', 'What changed', 'Pages', 'Images', 'Fields', 'Commit', 'Emailed to', 'PDF']);
      sh.setFrozenRows(1); sh.getRange(1, 1, 1, 10).setFontWeight('bold').setBackground('#0e1b2a').setFontColor('#ffffff');
    }
    return ss.getSheetByName('Changes') || ss.getSheets()[0];
  },

  _log: function (p, to, status, pdfUrl) {
    try {
      var s = p.summary || {};
      var repoUrl = s.repo ? 'https://github.com/' + s.repo + '/commit/' + s.sha : '';
      ChangeNotifyService._sheet().appendRow([
        Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm'),
        status === 'sent' ? String(s.state || 'saved').toUpperCase() : status,
        s.editor || '', s.what || '', s.files || 0, s.images || 0, s.fields || 0,
        repoUrl, to.join(', '), pdfUrl || ''
      ]);
    } catch (e) { /* the log must never block the email */ }
  }
};

/** Run ONCE from the Apps Script editor: creates the shared secret, authorises Mail/Drive/Sheets, prints next steps. */
function setupChangeNotify() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('NOTIFY_SECRET');
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('NOTIFY_SECRET', secret);
  }
  ChangeNotifyService._folder(); ChangeNotifyService._sheet(); // triggers the Drive + Sheets permission prompts
  Logger.log('NOTIFY_SECRET  (copy into GitHub → Settings → Secrets → NOTIFY_SECRET):\n' + secret);
  Logger.log('Web app URL: Deploy → Manage deployments → copy the /exec URL → GitHub secret NOTIFY_URL');
  Logger.log('Change log sheet: ' + SpreadsheetApp.openById(props.getProperty('CHANGE_LOG_SHEET_ID')).getUrl());
}

/** Optional: sends a sample report to the account that owns this script, to check the PDF and layout. */
function _testChangeNotify() {
  var html = '<html><body style="font-family:Arial"><h2>Test report</h2><p>If you can read this email and the attached PDF, change notifications work.</p></body></html>';
  Logger.log(JSON.stringify(ChangeNotifyService.send({
    secret: getProp_('NOTIFY_SECRET'), to: [Session.getEffectiveUser().getEmail()],
    subject: '[JS Neurominds] Test: change notifications', html: html, text: 'Test report', pdfName: 'test.pdf',
    summary: { state: 'test', editor: 'Test', what: 'Test', files: 0, images: 0, fields: 0 }
  })));
}
