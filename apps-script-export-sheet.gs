/**
 * BELIEF NFT — Google Sheets link export (STRICTLY ADDITIVE backend update).
 *
 * This file adds ONE new function (createWalletSheet) and requires ONE new line
 * in your existing doPost(e) router. It does NOT change any existing handler,
 * sheet ID, column layout or existing action.
 *
 * PASTE STEPS
 * 1. Open script.google.com -> open your existing BeliefNFT Apps Script project.
 * 2. Click + (Files) -> Script -> name it e.g. export-sheet -> paste this entire file.
 * 3. In your existing doPost(e), after the request JSON is parsed into `data`
 *    (same place your other action checks run), add ONLY this single line:
 *
 *        if (data.action === "createWalletSheet") return createWalletSheet(data);
 *
 *    (If your doPost uses a different variable name than `data`, use that name.
 *     Do not modify any existing action or handler.)
 * 4. Deploy > Manage deployments > Edit (pencil) > Version: New version > Deploy.
 *    Keep Execute as: Me and Who has access: Anyone.
 *
 * CORS: the frontend sends a simple POST (Content-Type: text/plain, no
 * cache:no-store header), so no preflight is sent. Do not add Cache-Control:
 * no-store to POST responses.
 *
 * The frontend sends the existing admin/manager token as data.token. If your
 * project already validates tokens in doPost before the router, this function
 * simply requires that a token is present; you can also call your existing
 * validator inside this function without touching any other handler.
 */
function createWalletSheet(data) {
  try {
    data = data || {};
    if (!String(data.token || "").trim()) {
      return ContentService.createTextOutput(JSON.stringify({
        ok: false,
        error: "Unauthorized — admin or manager sign-in required."
      })).setMimeType(ContentService.MimeType.JSON);
    }

    function cell(v) {
      var s = v == null ? "" : String(v);
      if (/^[=+\-@]/.test(s)) return "'" + s; // avoid formula interpretation
      return s;
    }
    function row(arr, width) {
      arr = Array.isArray(arr) ? arr.slice() : [arr];
      while (arr.length < width) arr.push("");
      if (arr.length > width) arr = arr.slice(0, width);
      return arr.map(cell);
    }
    function headersFrom(d) {
      if (Array.isArray(d.headers)) return d.headers.map(function (h) { return String(h == null ? "" : h); });
      if (Array.isArray(d.columns)) {
        return d.columns.map(function (c) {
          return String(c == null ? "" : (typeof c === "string" ? c : (c.label || c.key || "")));
        });
      }
      return [];
    }

    var headers = headersFrom(data);
    var width = Math.max(headers.length, 1);
    var sections = Array.isArray(data.sections) && data.sections.length ? data.sections : null;
    var rows = Array.isArray(data.rows) ? data.rows : [];
    var values = [];

    // Grouped ALL export: GTD Wallets -> headers -> rows -> blank row ->
    // FCFS Wallets -> headers -> rows -> (Spot Wallets if present).
    if (sections) {
      sections.forEach(function (sec, si) {
        if (si > 0) values.push(row([], width));
        values.push(row([String((sec && sec.title) || "")], width));
        values.push(row(headers, width));
        ((sec && sec.rows) || []).forEach(function (r) { values.push(row(r, width)); });
      });
    } else {
      values.push(row(headers, width));
      rows.forEach(function (r) { values.push(row(r, width)); });
    }
    if (!values.length) values.push(row(headers, width));

    var title = String(data.title || data.filename || "BeliefNFT Wallets")
      .replace(/\.(xlsx|csv)$/i, "")
      .trim()
      .slice(0, 180) || "BeliefNFT Wallets";
    var tabName = String(data.sheetName || "Wallets")
      .replace(/[\[\]:*?\/\\]/g, " ")
      .trim()
      .slice(0, 31) || "Wallets";

    var ss = SpreadsheetApp.create(title);
    var sheet = ss.getSheets()[0];
    sheet.setName(tabName);
    sheet.getRange(1, 1, values.length, width).setValues(values);

    // Bold section titles + column header rows (and bold header for flat exports).
    if (sections) {
      var r = 1;
      sections.forEach(function (sec, si) {
        if (si > 0) r += 1; // blank row between sections
        sheet.getRange(r, 1, 1, width).setFontWeight("bold").setBackground("#f2f2f2");
        r += 1;
        sheet.getRange(r, 1, 1, width).setFontWeight("bold");
        r += 1 + ((sec && sec.rows) || []).length;
      });
    } else if (headers.length) {
      sheet.getRange(1, 1, 1, width).setFontWeight("bold");
    }

    // Share: anyone with the link can open (view-only).
    DriveApp.getFileById(ss.getId()).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    return ContentService.createTextOutput(JSON.stringify({
      ok: true,
      url: ss.getUrl(),
      id: ss.getId(),
      title: title,
      sheetName: tabName
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      error: String((err && err.message) || err)
    })).setMimeType(ContentService.MimeType.JSON);
  }
}
