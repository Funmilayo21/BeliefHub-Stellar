/**
 * ============================================================================
 * BeliefNFT — Task comment ownership ledger (ADDITIVE Apps Script snippet)
 * File: apps-script-task-comments.gs   (repo copy — paste into Apps Script)
 * ============================================================================
 *
 * WHY
 *   Tasks ask users to comment on different X posts (BELIEF, partner project,
 *   gaming post, …). Previously the frontend only checked the link format, the
 *   author handle and that it was not the original post — it did not record
 *   which comment (status ID) had already been credited to a task. This file
 *   adds a small backend ledger ("TaskComments" sheet tab) so one X comment
 *   can be credited to ONLY ONE task, across tasks, campaigns and devices.
 *
 *   New actions (none of the existing handlers are modified):
 *
 *     checkCommentUse  — read-only. Checks whether a comment status ID was
 *                        already used for another task (or the same task),
 *                        and (optional, if X_BEARER_TOKEN is set) verifies the
 *                        tweet is a reply to the task's target post.
 *     recordCommentUse — writes the comment -> task claim. Idempotent per
 *                        (commentStatusId, taskKey): retries return duplicate,
 *                        a different task gets code "already_used".
 *     getUsedComments  — lists recorded/derived comment uses (optional
 *                        wallet / taskKey filters).
 *
 *   Existing claim/task records in the backend spreadsheet are also scanned
 *   (rows containing tasksJson / tasks columns) so comments used BEFORE this
 *   ledger existed are caught too.
 *
 * WHAT TO PASTE (only 2 small router lines in the existing backend)
 * ----------------------------------------------------------------------------
 * 1. script.google.com -> existing BeliefNFT Apps Script project -> "+"
 *    (Files) -> Script -> name it `TaskComments` -> paste EVERYTHING below
 *    this comment block.
 *
 * 2. Open the existing doPost(e). After the JSON body is parsed into the
 *    request object (e.g. `data` / `body`) and the action string is known,
 *    add ONE line before the unknown-action / default branch:
 *
 *        var _tcOut = taskCommentsRoute_(action, body); if (_tcOut) return _tcOut;
 *
 *    (Explicit alternative:)
 *        if (action === 'checkCommentUse')  return taskCommentsHandleCheck_(body);
 *        if (action === 'recordCommentUse') return taskCommentsHandleRecord_(body);
 *        if (action === 'getUsedComments')  return taskCommentsHandleGet_(body);
 *
 * 3. Open the existing doGet(e) and add ONE line before its unknown-action /
 *    default branch (the frontend may fall back to GET):
 *
 *        var _tcOut = taskCommentsRoute_(e.parameter.action, e.parameter); if (_tcOut) return _tcOut;
 *
 * 4. Save (Ctrl/Cmd+S), then Deploy -> Manage deployments -> pencil (Edit) on
 *    the existing web app deployment -> Version: "New version" -> Deploy.
 *    Keep the same "Execute as" / "Who has access" settings so the /exec URL
 *    does not change.
 *
 * 5. Optional (only if first call says TaskComments: set
 *    TASK_COMMENTS_SPREADSHEET_ID ...): copy the backend Spreadsheet ID from
 *    docs.google.com/spreadsheets/d/<THIS_ID>/edit into
 *    TASK_COMMENTS_SPREADSHEET_ID below (or add Script Property
 *    SPREADSHEET_ID = <THIS_ID>) and deploy a new version again.
 *
 * 6. Optional X reply verification: add Script Property
 *    X_BEARER_TOKEN = <X API v2 bearer token>. When present, checkCommentUse
 *    and recordCommentUse call GET /2/tweets/<id> and reject a comment that is
 *    not a reply to that task's target post (or is from another handle). If
 *    the token is absent or X API errors, the check fails open and the
 *    frontend still enforces handle + target-post + one-comment-one-task.
 *
 * Sheet layout ("TaskComments" tab is created automatically if missing):
 *   A: commentStatusId | B: taskKey | C: taskId | D: wallet | E: xHandle |
 *   F: commentUrl | G: targetStatusId | H: scope | I: timestamp | J: createdAt
 * ============================================================================
 */

/** Optional: paste the backend spreadsheet ID here if auto-detection fails. */
var TASK_COMMENTS_SPREADSHEET_ID = '';

/** Tab name for the comment ownership ledger. */
var TASK_COMMENTS_TAB = 'TaskComments';

/** Max rows returned by getUsedComments. */
var TASK_COMMENTS_MAX_ENTRIES = 2000;

var TASK_COMMENTS_ALREADY_MSG = "This comment was already used for another task. Please leave a fresh comment on this task's post.";
var TASK_COMMENTS_WRONG_POST_MSG = "That comment isn't a reply to this task's post. Open this task's post on X, leave a fresh comment there, then paste the link to your comment.";

/* ---------------------------------------------------------------------------
 * Spreadsheet + sheet helpers
 * ------------------------------------------------------------------------- */

function taskCommentsSpreadsheet_() {
  if (TASK_COMMENTS_SPREADSHEET_ID) return SpreadsheetApp.openById(TASK_COMMENTS_SPREADSHEET_ID);
  try {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  } catch (e) { /* not container-bound */ }
  try {
    var props = PropertiesService.getScriptProperties();
    var id = props.getProperty('SPREADSHEET_ID') || props.getProperty('SHEET_ID') || props.getProperty('SPREADSHEETID') || props.getProperty('SPREADSHEET');
    if (id) return SpreadsheetApp.openById(id);
  } catch (e) { /* ignore */ }
  try { if (typeof SPREADSHEET_ID !== 'undefined' && SPREADSHEET_ID) return SpreadsheetApp.openById(SPREADSHEET_ID); } catch (e) { /* ignore */ }
  try { if (typeof SHEET_ID !== 'undefined' && SHEET_ID) return SpreadsheetApp.openById(SHEET_ID); } catch (e) { /* ignore */ }
  try { if (typeof SPREADSHEETID !== 'undefined' && SPREADSHEETID) return SpreadsheetApp.openById(SPREADSHEETID); } catch (e) { /* ignore */ }
  // Reuse the points-spent snippet's spreadsheet resolver if it is also pasted.
  try { if (typeof pointsSpentSpreadsheet_ === 'function') return pointsSpentSpreadsheet_(); } catch (e) { /* ignore */ }
  throw new Error('TaskComments: set TASK_COMMENTS_SPREADSHEET_ID in apps-script-task-comments.gs (or Script Property SPREADSHEET_ID) to the backend spreadsheet ID.');
}

function taskCommentsSheet_() {
  var ss = taskCommentsSpreadsheet_();
  var sh = ss.getSheetByName(TASK_COMMENTS_TAB);
  var header = ['commentStatusId', 'taskKey', 'taskId', 'wallet', 'xHandle', 'commentUrl', 'targetStatusId', 'scope', 'timestamp', 'createdAt'];
  if (!sh) {
    sh = ss.insertSheet(TASK_COMMENTS_TAB);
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

function taskCommentsOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function taskCommentsExtractStatus_(raw) {
  var s = String(raw || '').trim();
  if (!s) return '';
  var m = /^(\d{5,25})$/.exec(s);
  if (m) return m[1];
  m = /(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status(?:es)?\/([0-9]{5,25})/i.exec(s);
  return m ? m[1] : '';
}

function taskCommentsNormHandle_(h) {
  return String(h || '').trim().replace(/^@+/, '').toLowerCase();
}

/* Stored rows from the TaskComments tab. */
function taskCommentsReadStored_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, 10).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var sid = taskCommentsExtractStatus_(r[0]);
    if (!sid) continue;
    out.push({
      commentStatusId: sid,
      taskKey: String(r[1] || ''),
      taskId: String(r[2] || ''),
      wallet: String(r[3] || '').trim().toLowerCase(),
      xHandle: taskCommentsNormHandle_(r[4]),
      commentUrl: String(r[5] || ''),
      targetStatusId: taskCommentsExtractStatus_(r[6]),
      scope: String(r[7] || ''),
      timestamp: String(r[8] || ''),
      createdAt: String(r[9] || ''),
      source: 'ledger'
    });
  }
  return out;
}

/* Derive comment usage from existing claim/task records in the backend
   spreadsheet (rows that carry tasksJson or a tasks/taskNames column). Only
   comment-type task entries are read, so a task's target-post link is never
   mistaken for a comment. */
function taskCommentsReadDerived_(ss) {
  var out = [];
  var sheets = [];
  try { sheets = ss.getSheets(); } catch (e) { return out; }
  for (var si = 0; si < sheets.length; si++) {
    var sh = sheets[si];
    if (!sh) continue;
    var name = '';
    try { name = sh.getName(); } catch (e) { name = ''; }
    if (name === TASK_COMMENTS_TAB || name === 'PointsSpent') continue;
    var lastRow = 0, lastCol = 0;
    try { lastRow = sh.getLastRow(); lastCol = sh.getLastColumn(); } catch (e) { continue; }
    if (lastRow < 2 || lastCol < 2) continue;
    var startRow = Math.max(2, lastRow - 1999);
    var numRows = lastRow - startRow + 1;
    var values;
    try { values = sh.getRange(startRow, 1, numRows, lastCol).getValues(); } catch (e) { continue; }
    if (!values || !values.length) continue;
    // Header is row 1.
    var header = [];
    try { header = sh.getRange(1, 1, 1, lastCol).getValues()[0]; } catch (e) { header = []; }
    var cols = {};
    for (var c = 0; c < header.length; c++) {
      var h = String(header[c] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (h === 'tasksjson') cols.tasksJson = c;
      else if (h === 'tasks' || h === 'tasknames' || h === 'tasklist') cols.tasks = c;
      else if (h === 'tweetlinks' || h === 'commentlinks') cols.tweetLinks = c;
      else if (h === 'campaignslug' || h === 'slug') cols.slug = c;
      else if (h === 'campaign' || h === 'campaignname') cols.campaign = c;
      else if (h === 'project' || h === 'projectid') cols.project = c;
      else if (h === 'wallet') cols.wallet = c;
    }
    if (cols.tasksJson === undefined && cols.tasks === undefined) continue;
    for (var ri = 0; ri < values.length; ri++) {
      var row = values[ri];
      if (!row) continue;
      var isCampaignRow = !!((cols.slug !== undefined && row[cols.slug]) || (cols.campaign !== undefined && row[cols.campaign]));
      var scope = String((cols.slug !== undefined && row[cols.slug]) || (cols.campaign !== undefined && row[cols.campaign]) || (cols.project !== undefined && row[cols.project]) || name).slice(0, 120);
      var keyPrefix = isCampaignRow ? 'campaign:' : 'project:';
      var wallet = cols.wallet !== undefined ? String(row[cols.wallet] || '').trim().toLowerCase() : '';
      if (cols.tasksJson !== undefined) {
        var rawJson = row[cols.tasksJson];
        var parsed = rawJson;
        if (typeof rawJson === 'string' && rawJson.trim()) {
          try { parsed = JSON.parse(rawJson); } catch (e) { parsed = null; }
        }
        if (parsed && Object.prototype.toString.call(parsed) === '[object Array]') {
          for (var ti = 0; ti < parsed.length; ti++) {
            var it = parsed[ti];
            if (!it || typeof it !== 'object') continue;
            if (String(it.type || '').toLowerCase() !== 'comment') continue;
            var link = String(it.link || it.url || it.commentUrl || '');
            var sid = taskCommentsExtractStatus_(link);
            if (!sid) continue;
            out.push({
              commentStatusId: sid,
              taskKey: keyPrefix + scope + ':' + String(it.id !== undefined && it.id !== null ? it.id : ti),
              taskId: String(it.id !== undefined && it.id !== null ? it.id : ti),
              wallet: wallet,
              xHandle: '',
              commentUrl: link,
              targetStatusId: '',
              scope: scope,
              timestamp: '',
              createdAt: '',
              source: 'derived'
            });
          }
        }
      }
      if (cols.tasks !== undefined) {
        var rawTasks = row[cols.tasks];
        var lines = [];
        if (Object.prototype.toString.call(rawTasks) === '[object Array]') lines = rawTasks;
        else if (typeof rawTasks === 'string') lines = rawTasks.split(/\n|\|\|/);
        for (var li = 0; li < lines.length; li++) {
          var line = String(lines[li] || '');
          if (!/\bcomment\b/i.test(line)) continue;
          var urls = line.match(/https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]+\/status(?:es)?\/[0-9]+/ig) || [];
          for (var ui = 0; ui < urls.length; ui++) {
            var usid = taskCommentsExtractStatus_(urls[ui]);
            if (!usid) continue;
            out.push({
              commentStatusId: usid,
              taskKey: keyPrefix + scope + ':legacy-' + li + '-' + ui,
              taskId: '',
              wallet: wallet,
              xHandle: '',
              commentUrl: urls[ui],
              targetStatusId: '',
              scope: scope,
              timestamp: '',
              createdAt: '',
              source: 'derived'
            });
          }
        }
      }
    }
  }
  return out;
}

/* All known uses: ledger rows first, then derived rows for any status ID not
   already in the ledger. */
function taskCommentsAllRows_(ss, sh) {
  var stored = taskCommentsReadStored_(sh);
  var seen = {};
  var all = [];
  for (var i = 0; i < stored.length; i++) {
    if (!seen[stored[i].commentStatusId]) seen[stored[i].commentStatusId] = stored[i];
    all.push(stored[i]);
  }
  var derived = taskCommentsReadDerived_(ss);
  for (var j = 0; j < derived.length; j++) {
    var d = derived[j];
    if (seen[d.commentStatusId]) continue;
    seen[d.commentStatusId] = d;
    all.push(d);
  }
  return all;
}

function taskCommentsFind_(rows, statusId) {
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].commentStatusId === statusId) return rows[i];
  }
  return null;
}

/* Optional X API reply verification (only when X_BEARER_TOKEN is configured).
   Fails open (checked:false) on missing token / API errors so legitimate
   submissions are never blocked by an unavailable X API. */
function taskCommentsXToken_() {
  try {
    var p = PropertiesService.getScriptProperties();
    return String(p.getProperty('X_BEARER_TOKEN') || p.getProperty('TWITTER_BEARER_TOKEN') || '').trim();
  } catch (e) { return ''; }
}

function taskCommentsVerifyReply_(statusId, targetStatusId, xHandle) {
  var token = taskCommentsXToken_();
  if (!token || !targetStatusId) return { checked: false, ok: true };
  if (statusId === targetStatusId) return { checked: true, ok: false, wrongPost: true, message: TASK_COMMENTS_WRONG_POST_MSG };
  var url = 'https://api.twitter.com/2/tweets/' + encodeURIComponent(statusId) +
    '?tweet.fields=author_id,conversation_id,referenced_tweets,in_reply_to_user_id,created_at' +
    '&expansions=author_id&user.fields=username';
  var res;
  try {
    res = UrlFetchApp.fetch(url, { method: 'get', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  } catch (e) {
    return { checked: false, ok: true, note: 'x-api-unavailable' };
  }
  var code = 0;
  try { code = res.getResponseCode(); } catch (e) { code = 0; }
  if (code !== 200) {
    if (code === 404) return { checked: true, ok: false, wrongPost: true, message: 'That comment link was not found on X. Paste the link to your fresh comment on this task\'s post.' };
    return { checked: false, ok: true, note: 'x-api-' + code };
  }
  var data = null;
  try { data = JSON.parse(res.getContentText()); } catch (e) { data = null; }
  if (!data || !data.data) return { checked: false, ok: true, note: 'x-api-empty' };
  var tw = data.data;
  var author = '';
  try {
    var users = (data.includes && data.includes.users) || [];
    if (users.length && users[0]) author = taskCommentsNormHandle_(users[0].username);
  } catch (e) { author = ''; }
  var wantHandle = taskCommentsNormHandle_(xHandle);
  if (wantHandle && author && author !== wantHandle) {
    return { checked: true, ok: false, wrongPost: true, message: 'That comment is from @' + author + ', but your handle is @' + wantHandle + '. Comment from the account you are claiming with.' };
  }
  var isReplyToTarget = false;
  var refs = tw.referenced_tweets || [];
  for (var i = 0; i < refs.length; i++) {
    if (refs[i] && String(refs[i].type || '') === 'replied_to' && String(refs[i].id || '') === String(targetStatusId)) { isReplyToTarget = true; break; }
  }
  if (!isReplyToTarget) {
    return { checked: true, ok: false, wrongPost: true, message: TASK_COMMENTS_WRONG_POST_MSG };
  }
  return { checked: true, ok: true, author: author };
}

/* ---------------------------------------------------------------------------
 * Action: checkCommentUse
 * Params: commentStatusId (or statusId / commentUrl), taskKey, targetStatusId,
 *         xHandle, commentUrl
 * Returns: { ok:true, used, sameTask, usedFor, wrongPost, message, verified }
 * ------------------------------------------------------------------------- */
function taskCommentsHandleCheck_(body) {
  try {
    body = body || {};
    var statusId = taskCommentsExtractStatus_(body.commentStatusId || body.statusId || body.commentUrl || '');
    if (!statusId) return taskCommentsOut_({ ok: false, error: 'invalid comment status id' });
    var taskKey = String(body.taskKey || '').trim().slice(0, 300);
    var targetStatusId = taskCommentsExtractStatus_(body.targetStatusId || '');
    var xHandle = taskCommentsNormHandle_(body.xHandle);
    var ss = taskCommentsSpreadsheet_();
    var sh = taskCommentsSheet_();
    var rows = taskCommentsAllRows_(ss, sh);
    var existing = taskCommentsFind_(rows, statusId);
    var sameTask = !!(existing && taskKey && existing.taskKey === taskKey);
    if (targetStatusId && statusId === targetStatusId) {
      return taskCommentsOut_({
        ok: true,
        used: !!existing,
        sameTask: sameTask,
        usedFor: existing || null,
        wrongPost: true,
        message: TASK_COMMENTS_WRONG_POST_MSG,
        verified: true
      });
    }
    var verify = { checked: false, ok: true };
    if (String(body.verify || '1') !== '0') verify = taskCommentsVerifyReply_(statusId, targetStatusId, xHandle);
    if (verify.checked && !verify.ok) {
      return taskCommentsOut_({
        ok: true,
        used: !!existing,
        sameTask: sameTask,
        usedFor: existing || null,
        wrongPost: true,
        message: verify.message || TASK_COMMENTS_WRONG_POST_MSG,
        verified: true
      });
    }
    return taskCommentsOut_({
      ok: true,
      used: !!existing,
      sameTask: sameTask,
      usedFor: existing || null,
      wrongPost: false,
      message: existing && !sameTask ? TASK_COMMENTS_ALREADY_MSG : '',
      verified: !!verify.checked
    });
  } catch (err) {
    return taskCommentsOut_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------------------------------------------------------------------------
 * Action: recordCommentUse
 * Params: wallet, taskKey, taskId, commentStatusId (or statusId / commentUrl),
 *         targetStatusId, commentUrl, xHandle, scope, timestamp
 * Idempotent per (commentStatusId, taskKey). A different taskKey for an
 * already-recorded comment returns ok:false code:"already_used".
 * ------------------------------------------------------------------------- */
function taskCommentsHandleRecord_(body) {
  try {
    body = body || {};
    var statusId = taskCommentsExtractStatus_(body.commentStatusId || body.statusId || body.commentUrl || '');
    if (!statusId) return taskCommentsOut_({ ok: false, error: 'invalid comment status id' });
    var taskKey = String(body.taskKey || '').trim().slice(0, 300);
    var taskId = String(body.taskId || '').trim().slice(0, 120);
    if (!taskKey) taskKey = taskId || 'task';
    var wallet = String(body.wallet || '').trim().toLowerCase().slice(0, 120);
    var xHandle = taskCommentsNormHandle_(body.xHandle);
    var commentUrl = String(body.commentUrl || '').trim().slice(0, 500);
    var targetStatusId = taskCommentsExtractStatus_(body.targetStatusId || '');
    var scope = String(body.scope || '').trim().slice(0, 160);
    var ts = String(body.timestamp || new Date().toISOString());

    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      var ss = taskCommentsSpreadsheet_();
      var sh = taskCommentsSheet_();
      var rows = taskCommentsAllRows_(ss, sh);
      var existing = taskCommentsFind_(rows, statusId);
      if (existing) {
        if (existing.taskKey === taskKey) {
          return taskCommentsOut_({ ok: true, duplicate: true, recorded: false, entry: existing });
        }
        return taskCommentsOut_({
          ok: false,
          code: 'already_used',
          error: TASK_COMMENTS_ALREADY_MSG,
          message: TASK_COMMENTS_ALREADY_MSG,
          usedFor: existing
        });
      }
      if (targetStatusId && statusId === targetStatusId) {
        return taskCommentsOut_({ ok: false, code: 'wrong_post', error: TASK_COMMENTS_WRONG_POST_MSG, message: TASK_COMMENTS_WRONG_POST_MSG });
      }
      var verify = { checked: false, ok: true };
      if (String(body.verify || '1') !== '0') verify = taskCommentsVerifyReply_(statusId, targetStatusId, xHandle);
      if (verify.checked && !verify.ok) {
        return taskCommentsOut_({
          ok: false,
          code: 'wrong_post',
          error: verify.message || TASK_COMMENTS_WRONG_POST_MSG,
          message: verify.message || TASK_COMMENTS_WRONG_POST_MSG
        });
      }
      sh.appendRow([statusId, taskKey, taskId, wallet, xHandle, commentUrl, targetStatusId, scope, ts, new Date().toISOString()]);
      var entry = {
        commentStatusId: statusId,
        taskKey: taskKey,
        taskId: taskId,
        wallet: wallet,
        xHandle: xHandle,
        commentUrl: commentUrl,
        targetStatusId: targetStatusId,
        scope: scope,
        timestamp: ts,
        createdAt: new Date().toISOString(),
        source: 'ledger'
      };
      return taskCommentsOut_({ ok: true, duplicate: false, recorded: true, entry: entry, verified: !!verify.checked });
    } finally {
      try { lock.releaseLock(); } catch (e) { /* ignore */ }
    }
  } catch (err) {
    return taskCommentsOut_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------------------------------------------------------------------------
 * Action: getUsedComments
 * Params: wallet (optional), taskKey (optional), limit (optional)
 * Returns: { ok:true, count, entries:[...] }
 * ------------------------------------------------------------------------- */
function taskCommentsHandleGet_(params) {
  try {
    params = params || {};
    var wallet = String(params.wallet || '').trim().toLowerCase();
    var taskKey = String(params.taskKey || '').trim();
    var limit = Math.max(1, Math.min(TASK_COMMENTS_MAX_ENTRIES, Math.floor(Number(params.limit) || TASK_COMMENTS_MAX_ENTRIES)));
    var ss = taskCommentsSpreadsheet_();
    var sh = taskCommentsSheet_();
    var rows = taskCommentsAllRows_(ss, sh);
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (wallet && r.wallet !== wallet) continue;
      if (taskKey && r.taskKey !== taskKey) continue;
      out.push(r);
    }
    if (out.length > limit) out = out.slice(out.length - limit);
    return taskCommentsOut_({ ok: true, wallet: wallet, taskKey: taskKey, count: out.length, entries: out });
  } catch (err) {
    return taskCommentsOut_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ---------------------------------------------------------------------------
 * Router helper — single-line hook for doPost/doGet. Returns null for every
 * action that is not ours so the existing router continues untouched.
 * ------------------------------------------------------------------------- */
function taskCommentsRoute_(action, body) {
  var a = String(action || '').trim();
  if (a === 'checkCommentUse') return taskCommentsHandleCheck_(body);
  if (a === 'recordCommentUse') return taskCommentsHandleRecord_(body);
  if (a === 'getUsedComments') return taskCommentsHandleGet_(body);
  return null;
}

/* ---------------------------------------------------------------------------
 * Manual backfill helper (run from the Apps Script editor if needed).
 * Example:
 *   taskCommentsBackfill_('2129...', 'campaign:belief:comment-1', '0xabc...', '2128...', 'https://x.com/u/status/2129...', '@u', 'campaign:belief')
 * ------------------------------------------------------------------------- */
function taskCommentsBackfill_(commentStatusId, taskKey, wallet, targetStatusId, commentUrl, xHandle, scope) {
  return taskCommentsHandleRecord_({
    commentStatusId: commentStatusId,
    taskKey: taskKey,
    wallet: wallet,
    targetStatusId: targetStatusId,
    commentUrl: commentUrl,
    xHandle: xHandle,
    scope: scope,
    verify: '0'
  }).getContent();
}
