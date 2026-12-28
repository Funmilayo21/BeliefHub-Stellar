/**
 * ============================================================================
 * BeliefNFT — Points Spent ledger (ADDITIVE Apps Script snippet)
 * File: apps-script-points-spent.gs   (repo copy — paste into the Apps Script project)
 * ============================================================================
 *
 * WHY
 *   Staking/flip points used to claim a spot or enter a campaign raffle were
 *   only recorded in the browser's localStorage. This file adds a tiny backend
 *   ledger (a "PointsSpent" sheet tab) with two new actions:
 *
 *     spendPoints     — records one spend for a wallet. Idempotent per `ref`
 *                       (the claim id), so retries can never double-charge.
 *     getPointsSpent  — returns the total points spent for a wallet plus the
 *                       individual entries.
 *
 *   No existing handler, action or sheet is modified or replaced.
 *
 * WHAT TO PASTE (3 small lines in the existing backend, nothing else changed)
 * ----------------------------------------------------------------------------
 * 1. Apps Script editor -> existing BeliefNFT backend project -> "+" (Files)
 *    -> Script -> name it `PointsSpent` -> paste EVERYTHING below this comment.
 *
 * 2. Open the existing `doPost(e)` function. It already parses the JSON body
 *    and reads an `action` variable (names may differ in your file, e.g.
 *    `body`, `data`, `req`; use whichever variable holds the parsed object and
 *    the action string). Add ONE of these lines before the unknown-action /
 *    default branch:
 *
 *        var _psOut = pointsSpentRoute_(action, body); if (_psOut) return _psOut;
 *
 *    (If you prefer explicit lines instead, add these two:)
 *        if (action === 'spendPoints')    return pointsSpentHandleSpend_(body);
 *        if (action === 'getPointsSpent') return pointsSpentHandleGet_(body);
 *
 * 3. Open the existing `doGet(e)` function and add ONE line before its
 *    unknown-action / default branch (the frontend reads points with a GET
 *    `?action=getPointsSpent&wallet=...`):
 *
 *        if (String(e.parameter.action) === 'getPointsSpent') return pointsSpentHandleGet_(e.parameter);
 *
 * 4. Save (Ctrl/Cmd+S), then Deploy -> Manage deployments -> pencil (Edit)
 *    on the existing web app deployment -> Version: "New version" ->
 *    Deploy. Keep the same "Execute as" / "Who has access" settings so the
 *    /exec URL does not change. (If you use the legacy editor: Deploy >
 *    New deployment is NOT needed; use Manage deployments > Edit > New version.)
 *
 * 5. Optional: if the first call returns
 *    {"ok":false,"error":"PointsSpent: set POINTS_SPENT_SPREADSHEET_ID ..."},
 *    copy the Spreadsheet ID from the backend spreadsheet URL
 *    (docs.google.com/spreadsheets/d/<THIS_ID>/edit) into
 *    POINTS_SPENT_SPREADSHEET_ID below (or add Script Property
 *    SPREADSHEET_ID = <THIS_ID>) and deploy a new version again.
 *
 * HOW THE FRONTEND USES IT
 *   - On claim / campaign raffle submission with points, app.js immediately
 *     records the spend locally, updates the UI, then POSTs
 *     { action:'spendPoints', wallet, points, ref:<claimId>, reason, project,
 *       campaign, timestamp } here. If this action is not deployed yet it
 *       returns {"ok":false,"error":"unknown action"} and the frontend keeps
 *       working from its local ledger (retrying in the background later).
 *   - Balances call { action:'getPointsSpent', wallet } (GET) and subtract the
 *     returned pointsSpent, so the remaining balance shows on every device.
 *   - Backfill for an already-made claim: from the Apps Script editor run
 *     pointsSpentBackfill_('0xWALLET', 5, 'manual-backfill-<claimId>', 'claim')
 *     (or add a row to the PointsSpent tab by hand). Use a unique ref per spend.
 *
 * Sheet layout ("PointsSpent" tab is created automatically if missing):
 *   A: id | B: wallet | C: points | D: reason | E: ref | F: project | G: campaign | H: timestamp | I: createdAt
 * ============================================================================
 */

/** Optional: paste the backend spreadsheet ID here if auto-detection fails. */
var POINTS_SPENT_SPREADSHEET_ID = '';

/** Tab name for the ledger. */
var POINTS_SPENT_TAB = 'PointsSpent';

/** Max entries returned by getPointsSpent (newest kept). */
var POINTS_SPENT_MAX_ENTRIES = 500;

/* ---------------------------------------------------------------------------
 * Spreadsheet + sheet helpers
 * ------------------------------------------------------------------------- */

function pointsSpentSpreadsheet_() {
  if (POINTS_SPENT_SPREADSHEET_ID) return SpreadsheetApp.openById(POINTS_SPENT_SPREADSHEET_ID);
  // Container-bound script: the backend spreadsheet is the active one.
  try {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  } catch (e) { /* not container-bound */ }
  // Script Properties used by many standalone backends.
  try {
    var props = PropertiesService.getScriptProperties();
    var id = props.getProperty('SPREADSHEET_ID') || props.getProperty('SHEET_ID') || props.getProperty('SPREADSHEETID') || props.getProperty('SPREADSHEET');
    if (id) return SpreadsheetApp.openById(id);
  } catch (e) { /* ignore */ }
  // Reuse a global spreadsheet id constant if the existing backend defines one.
  try { if (typeof SPREADSHEET_ID !== 'undefined' && SPREADSHEET_ID) return SpreadsheetApp.openById(SPREADSHEET_ID); } catch (e) { /* ignore */ }
  try { if (typeof SHEET_ID !== 'undefined' && SHEET_ID) return SpreadsheetApp.openById(SHEET_ID); } catch (e) { /* ignore */ }
  try { if (typeof SPREADSHEETID !== 'undefined' && SPREADSHEETID) return SpreadsheetApp.openById(SPREADSHEETID); } catch (e) { /* ignore */ }
  throw new Error('PointsSpent: set POINTS_SPENT_SPREADSHEET_ID in apps-script-points-spent.gs (or Script Property SPREADSHEET_ID) to the backend spreadsheet ID.');
}

function pointsSpentSheet_() {
  var ss = pointsSpentSpreadsheet_();
  var sh = ss.getSheetByName(POINTS_SPENT_TAB);
  var header = ['id', 'wallet', 'points', 'reason', 'ref', 'project', 'campaign', 'timestamp', 'createdAt'];
  if (!sh) {
    sh = ss.insertSheet(POINTS_SPENT_TAB);
    sh.appendRow(header);
    sh.setFrozenRows(1);
    return sh;
  }
  if (sh.getLastRow() === 0) {
    sh.appendRow(header);
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Returns all ledger rows as plain objects (row 1 is the header). */
function pointsSpentReadRows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, 9).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    if (!r || !String(r[1] || '').trim()) continue;
    out.push({
      id: String(r[0] || ''),
      wallet: String(r[1] || '').trim().toLowerCase(),
      points: Math.max(0, Math.floor(Number(r[2]) || 0)),
      reason: String(r[3] || ''),
      ref: String(r[4] || ''),
      project: String(r[5] || ''),
      campaign: String(r[6] || ''),
      timestamp: String(r[7] || ''),
      createdAt: String(r[8] || '')
    });
  }
  return out;
}

function pointsSpentSum_(rows, wallet) {
  var w = String(wallet || '').trim().toLowerCase();
  var sum = 0;
  for (var i = 0; i < rows.length; i++) {
    if (!w || rows[i].wallet === w) sum += rows[i].points;
  }
  return sum;
}

function pointsSpentOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------------------------------------------------------------------
 * Action: spendPoints
 * Params (POST JSON body or GET query): wallet, points (or amount), ref,
 *   reason, project, campaign, timestamp
 * Idempotent per ref: a retry with the same ref returns the existing row and
 * does NOT add points again. A blank ref is accepted but cannot be deduped,
 * so the frontend always sends the claim id as ref.
 * ------------------------------------------------------------------------- */
function pointsSpentHandleSpend_(body) {
  try {
    body = body || {};
    var wallet = String(body.wallet || '').trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(wallet)) return pointsSpentOut_({ ok: false, error: 'invalid wallet' });
    var pts = Math.floor(Number(body.points != null ? body.points : body.amount) || 0);
    if (!(pts > 0)) return pointsSpentOut_({ ok: false, error: 'invalid points' });
    var ref = String(body.ref != null ? body.ref : (body.claimId != null ? body.claimId : '')).trim().slice(0, 200);
    var reason = String(body.reason || 'claim').trim().slice(0, 80);
    var project = String(body.project || '').trim().slice(0, 120);
    var campaign = String(body.campaign || '').trim().slice(0, 120);
    var ts = String(body.timestamp || new Date().toISOString());

    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      var sh = pointsSpentSheet_();
      var rows = pointsSpentReadRows_(sh);
      if (ref) {
        for (var i = 0; i < rows.length; i++) {
          if (rows[i].ref === ref) {
            return pointsSpentOut_({
              ok: true,
              duplicate: true,
              wallet: wallet,
              pointsSpent: pointsSpentSum_(rows, wallet),
              entry: rows[i]
            });
          }
        }
      }
      var id = 'ps-' + Date.now() + '-' + Math.floor(Math.random() * 1e6);
      sh.appendRow([id, wallet, pts, reason, ref, project, campaign, ts, new Date().toISOString()]);
      var entry = { id: id, wallet: wallet, points: pts, reason: reason, ref: ref, project: project, campaign: campaign, timestamp: ts, createdAt: new Date().toISOString() };
      rows.push(entry);
      return pointsSpentOut_({
        ok: true,
        duplicate: false,
        wallet: wallet,
        pointsSpent: pointsSpentSum_(rows, wallet),
        entry: entry
      });
    } finally {
      try { lock.releaseLock(); } catch (e) { /* ignore */ }
    }
  } catch (err) {
    return pointsSpentOut_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------------------------------------------------------------------------
 * Action: getPointsSpent
 * Params: wallet (required for a per-wallet total; omit for network total)
 * Returns: { ok:true, wallet, pointsSpent, total, entries:[...] }
 * ------------------------------------------------------------------------- */
function pointsSpentHandleGet_(params) {
  try {
    params = params || {};
    var wallet = String(params.wallet || '').trim().toLowerCase();
    if (wallet && !/^0x[a-f0-9]{40}$/.test(wallet)) return pointsSpentOut_({ ok: false, error: 'invalid wallet' });
    var sh = pointsSpentSheet_();
    var rows = pointsSpentReadRows_(sh);
    var total = pointsSpentSum_(rows, wallet);
    var entries = [];
    if (wallet) {
      for (var i = 0; i < rows.length; i++) if (rows[i].wallet === wallet) entries.push(rows[i]);
    } else {
      entries = rows.slice();
    }
    if (entries.length > POINTS_SPENT_MAX_ENTRIES) entries = entries.slice(entries.length - POINTS_SPENT_MAX_ENTRIES);
    return pointsSpentOut_({ ok: true, wallet: wallet, pointsSpent: total, total: total, count: entries.length, entries: entries });
  } catch (err) {
    return pointsSpentOut_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------------------------------------------------------------------------
 * Router helper — optional single-line hook for doPost/doGet.
 * Returns a ContentService output for our actions, or null for all others so
 * the existing router continues untouched.
 * ------------------------------------------------------------------------- */
function pointsSpentRoute_(action, body) {
  var a = String(action || '').trim();
  if (a === 'spendPoints') return pointsSpentHandleSpend_(body);
  if (a === 'getPointsSpent') return pointsSpentHandleGet_(body);
  return null;
}

/* ---------------------------------------------------------------------------
 * Manual backfill helper (run from the Apps Script editor if needed).
 * Example: pointsSpentBackfill_('0xabc...', 5, 'backfill-claim-123', 'claim')
 * Uses the same idempotency: running it twice with the same ref charges once.
 * ------------------------------------------------------------------------- */
function pointsSpentBackfill_(wallet, points, ref, reason) {
  var res = pointsSpentHandleSpend_({ wallet: wallet, points: points, ref: ref, reason: reason || 'backfill', timestamp: new Date().toISOString() });
  return res.getContent();
}
