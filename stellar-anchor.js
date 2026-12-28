// Vercel serverless: POST /api/stellar-anchor
//
// Anchors a campaign's finalized winners on the Stellar TESTNET as a single
// ManageData operation: key "belief_<slug>", value = SHA-256 commitment of the
// approved winners (64 hex chars). The transaction is built, signed and
// submitted straight to Horizon testnet from this function using Node
// built-ins only (no npm dependencies, no Soroban/Rust).
//
// Body: { campaignId: "cmp-...", token: "<manager session token>", reanchor?: true }
// Env:  STELLAR_SECRET      (required) testnet secret seed "S..."
//       STELLAR_PUBLIC_KEY  (optional) "G..." — checked against the seed if set
//
// The manager token is verified by the existing Apps Script backend
// (action "listCampaignClaims"); the anchor is then saved back onto the
// campaign with action "saveCampaignAnchor".

const crypto = require("crypto");

const ENDPOINT = "https://script.google.com/macros/s/AKfycbx_aFLZsEaTM3efXb5Vd70zZRT-u5FLWg18vEeZ3mCaDhl7qZryizuerJMlqAvKgcX5/exec";
const HORIZON = "https://horizon-testnet.stellar.org";
const EXPLORER = "https://stellar.expert/explorer/testnet/tx/";
const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
const BASE_FEE = 1000; // stroops for the single operation (base fee is 100)
const MAX_TIME_MS = 45000;

/* ---------------- HTTP helpers ---------------- */
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body !== undefined && req.body !== null) {
      if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) { resolve(req.body); return; }
      const text = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body);
      try { resolve(text ? JSON.parse(text) : {}); } catch (e) { reject(new Error("Invalid JSON body")); }
      return;
    }
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 32 * 1024) { reject(new Error("Request body too large")); req.destroy(); }
    });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(new Error("Invalid JSON body")); } });
    req.on("error", (err) => reject(err));
  });
}

async function fetchWithTimeout(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || MAX_TIME_MS);
  try {
    return await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal }));
  } finally {
    clearTimeout(timer);
  }
}

// POST JSON to the Apps Script web app (same simple-request pattern the site uses).
async function callBackend(payload, timeoutMs) {
  const bust = (ENDPOINT.indexOf("?") === -1 ? "?" : "&") + "_ts=" + Date.now();
  const res = await fetchWithTimeout(ENDPOINT + bust, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload || {}),
    redirect: "follow"
  }, timeoutMs);
  const txt = await res.text();
  if (!res.ok) throw new Error("Backend HTTP " + res.status);
  try { return JSON.parse(txt); } catch (e) { throw new Error("Backend returned an invalid response"); }
}

/* ---------------- StrKey (base32 + CRC16-XModem) ---------------- */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const s = String(str || "").replace(/=+$/, "").toUpperCase();
  let bits = 0, value = 0;
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const idx = B32.indexOf(s[i]);
    if (idx < 0) throw new Error("Invalid base32 character");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function crc16Xmodem(buf) {
  let crc = 0;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i] << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

function decodeSecret(secret) {
  const raw = base32Decode(String(secret || "").trim());
  if (raw.length !== 35) throw new Error("STELLAR_SECRET is not a valid Stellar secret seed");
  if (raw[0] !== (18 << 3)) throw new Error("STELLAR_SECRET must be an S... secret seed (testnet)");
  const payload = raw.subarray(1, 33);
  const checksum = raw.readUInt16LE(33);
  if (crc16Xmodem(raw.subarray(0, 33)) !== checksum) throw new Error("STELLAR_SECRET checksum is invalid");
  return payload;
}

function encodePublicKey(pub) {
  const body = Buffer.concat([Buffer.from([6 << 3]), pub]);
  const crc = Buffer.alloc(2);
  crc.writeUInt16LE(crc16Xmodem(body), 0);
  return base32Encode(Buffer.concat([body, crc]));
}

function encodeSecret(seed) {
  const body = Buffer.concat([Buffer.from([18 << 3]), seed]);
  const crc = Buffer.alloc(2);
  crc.writeUInt16LE(crc16Xmodem(body), 0);
  return base32Encode(Buffer.concat([body, crc]));
}

/* ---------------- Ed25519 keypair ---------------- */
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

function keypairFromSeed(seed) {
  const priv = crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: "der",
    type: "pkcs8"
  });
  const spki = crypto.createPublicKey(priv).export({ format: "der", type: "spki" });
  const pub = spki.subarray(spki.length - 32);
  return { priv, pub, publicKey: encodePublicKey(pub) };
}

function signTransaction(txHash, priv) {
  // Stellar signs the 32-byte SHA-256 hash of the Transaction XDR with Ed25519.
  return crypto.sign(null, txHash, priv);
}

/* ---------------- Minimal XDR encoder ---------------- */
function xdrInt(n) { const b = Buffer.alloc(4); b.writeInt32BE(n | 0, 0); return b; }
function xdrUInt(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; }
function xdrInt64(n) { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(n), 0); return b; }
function pad4(len) { return (4 - (len % 4)) % 4; }
function xdrOpaque(buf) { // variable-length opaque / string
  return Buffer.concat([xdrUInt(buf.length), buf, Buffer.alloc(pad4(buf.length))]);
}

// Transaction with a single Operation.manageData(key, value). No source-account
// override, no preconditions, no memo, ext = 0.
function buildTransaction(sourcePub, seqNum, key, value) {
  const name = Buffer.from(String(key), "utf8");
  const val = Buffer.from(String(value), "utf8");
  if (name.length === 0 || name.length > 64) throw new Error("ManageData key must be 1-64 bytes");
  if (val.length > 64) throw new Error("ManageData value must be at most 64 bytes");
  const op = Buffer.concat([
    xdrInt(0),            // Operation.sourceAccount: not present
    xdrInt(10),           // OperationType.manageData
    xdrOpaque(name),      // ManageDataOp.dataName (string64)
    xdrInt(1),            // optional dataValue present
    xdrOpaque(val)        // DataValue (opaque<64>)
  ]);
  return Buffer.concat([
    xdrInt(0), sourcePub, // MuxedAccount: KEY_TYPE_ED25519 + uint256
    xdrUInt(BASE_FEE),    // fee
    xdrInt64(seqNum),     // seqNum
    xdrInt(0),            // Preconditions: PRECOND_NONE
    xdrInt(0),            // Memo: MEMO_NONE
    xdrUInt(1), op,       // operations<100>
    xdrInt(0)             // TransactionExt v = 0
  ]);
}

function buildEnvelope(tx, pub, signature) {
  return Buffer.concat([
    xdrInt(2),                                // EnvelopeType.ENVELOPE_TYPE_TX
    tx,
    xdrUInt(1),                               // signatures<20>
    pub.subarray(pub.length - 4),             // SignatureHint (last 4 bytes of pubkey)
    xdrOpaque(signature)                      // Signature (opaque<64>)
  ]);
}

/* ---------------- Horizon ---------------- */
async function getAccount(publicKey) {
  const res = await fetchWithTimeout(HORIZON + "/accounts/" + encodeURIComponent(publicKey), {
    headers: { Accept: "application/json" }
  }, 15000);
  if (res.status === 404) throw new Error("Stellar testnet account " + publicKey + " does not exist — fund it with Friendbot first.");
  if (!res.ok) throw new Error("Horizon account lookup failed (HTTP " + res.status + ")");
  return res.json();
}

async function submitTransaction(envelopeXdr) {
  const form = "tx=" + encodeURIComponent(envelopeXdr.toString("base64"));
  const res = await fetchWithTimeout(HORIZON + "/transactions", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: form
  }, 25000);
  let json = null;
  try { json = await res.json(); } catch (e) { json = null; }
  if (!res.ok) {
    const codes = json && json.extras && json.extras.result_codes
      ? JSON.stringify(json.extras.result_codes)
      : "";
    const detail = (json && (json.detail || json.title)) || ("HTTP " + res.status);
    throw new Error("Horizon rejected the transaction: " + detail + (codes ? " " + codes : ""));
  }
  return json;
}

// Core anchor: fetch sequence, build tx, sign, submit. Returns Horizon JSON + hash.
async function anchorOnStellar(opts) {
  const seed = decodeSecret(opts.secret);
  const kp = keypairFromSeed(seed);
  if (opts.publicKey && String(opts.publicKey).trim() && String(opts.publicKey).trim() !== kp.publicKey) {
    throw new Error("STELLAR_PUBLIC_KEY does not match STELLAR_SECRET");
  }
  const key = String(opts.key || "");
  const value = String(opts.value || "");
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error("Anchor value must be a 64-char hex SHA-256 hash");

  const account = await getAccount(kp.publicKey);
  const seqNum = BigInt(account.sequence) + 1n;
  const tx = buildTransaction(kp.pub, seqNum, key, value.toLowerCase());
  // Stellar signs SHA-256(networkId || ENVELOPE_TYPE_TX || Transaction XDR),
  // where networkId = SHA-256(network passphrase).
  const networkId = crypto.createHash("sha256").update(NETWORK_PASSPHRASE, "utf8").digest();
  const txHash = crypto.createHash("sha256").update(Buffer.concat([networkId, xdrInt(2), tx])).digest();
  const signature = signTransaction(txHash, kp.priv);
  const envelope = buildEnvelope(tx, kp.pub, signature);
  const result = await submitTransaction(envelope);
  return {
    txHash: result.hash || txHash.toString("hex"),
    ledger: result.ledger || null,
    anchoredAt: result.created_at || new Date().toISOString(),
    key: key,
    value: value.toLowerCase(),
    publicKey: kp.publicKey,
    networkPassphrase: NETWORK_PASSPHRASE,
    explorerUrl: EXPLORER + (result.hash || txHash.toString("hex"))
  };
}

/* ---------------- Commitment ---------------- */
function canonicalWinners(campaign, claims) {
  const rows = [];
  for (const c of claims || []) {
    if (!c || String(c.status || "").toLowerCase() !== "approved") continue;
    rows.push([
      String(c.tier || "").toLowerCase(),
      String(c.wallet || "").toLowerCase(),
      String(c.xHandle || ""),
      String(c.discordUsername || ""),
      String(c.id || "")
    ]);
  }
  rows.sort((a, b) => {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return -1;
      if (a[i] > b[i]) return 1;
    }
    return 0;
  });
  return JSON.stringify({
    v: 1,
    campaignId: String(campaign.id || ""),
    slug: String(campaign.slug || ""),
    name: String(campaign.name || ""),
    winners: rows
  });
}

function anchorKey(slug) {
  const clean = String(slug || "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "campaign";
  return ("belief_" + clean).slice(0, 64);
}

/* ---------------- Handler ---------------- */
module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return;
  }

  const secret = process.env.STELLAR_SECRET;
  if (!secret) {
    sendJson(res, 503, {
      ok: false,
      code: "not_configured",
      error: "Stellar anchoring is not configured: STELLAR_SECRET is missing in Vercel env vars."
    });
    return;
  }

  let body;
  try { body = await readBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: "Invalid request body" }); return; }

  const campaignId = String(body.campaignId || "").trim();
  const token = String(body.token || "").trim();
  const reanchor = body.reanchor === true || body.reanchor === "true" || body.reanchor === 1;
  if (!campaignId) { sendJson(res, 400, { ok: false, error: "Missing campaignId" }); return; }
  if (!token) { sendJson(res, 401, { ok: false, error: "Missing manager session token" }); return; }

  try {
    // 1. Verify the manager session and read the authoritative campaign + claims.
    const backend = await callBackend({ action: "listCampaignClaims", campaignId: campaignId, token: token }, 20000);
    if (!backend || !backend.ok || !backend.campaign) {
      sendJson(res, 403, { ok: false, error: (backend && backend.error) || "Could not verify the campaign manager session." });
      return;
    }
    const campaign = backend.campaign;
    const claims = Array.isArray(backend.claims) ? backend.claims : [];

    // 2. Already anchored → return the existing proof (unless explicitly re-anchoring).
    if (campaign.stellarTx && !reanchor) {
      sendJson(res, 200, {
        ok: true,
        alreadyAnchored: true,
        stored: true,
        txHash: campaign.stellarTx,
        hash: campaign.stellarHash || "",
        anchoredAt: campaign.stellarAnchoredAt || "",
        key: anchorKey(campaign.slug),
        explorerUrl: EXPLORER + campaign.stellarTx
      });
      return;
    }

    // 3. Build the commitment over the approved winners.
    const approved = claims.filter((c) => String(c.status || "").toLowerCase() === "approved");
    if (!approved.length) {
      sendJson(res, 400, { ok: false, error: "No approved winners to anchor yet. Approve or raffle winners first." });
      return;
    }
    const canonical = canonicalWinners(campaign, approved);
    const hash = crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
    const key = anchorKey(campaign.slug);

    // 4. Submit the Stellar testnet transaction.
    let anchor;
    try {
      anchor = await anchorOnStellar({
        secret: secret,
        publicKey: process.env.STELLAR_PUBLIC_KEY || "",
        key: key,
        value: hash
      });
    } catch (e) {
      sendJson(res, 502, { ok: false, error: String((e && e.message) || "Stellar transaction failed") });
      return;
    }

    // 5. Save the proof on the campaign (best effort — the tx already exists on-chain).
    let stored = false;
    let storeError = "";
    try {
      const save = await callBackend({
        action: "saveCampaignAnchor",
        token: token,
        campaignId: campaignId,
        txHash: anchor.txHash,
        hash: hash,
        anchoredAt: anchor.anchoredAt
      }, 20000);
      if (save && save.ok) stored = true;
      else storeError = (save && save.error) || "Backend did not save the anchor.";
    } catch (e) {
      storeError = String((e && e.message) || "Backend save failed");
    }

    sendJson(res, 200, {
      ok: true,
      stored: stored,
      storeError: storeError || undefined,
      txHash: anchor.txHash,
      hash: hash,
      key: key,
      ledger: anchor.ledger,
      anchoredAt: anchor.anchoredAt,
      explorerUrl: anchor.explorerUrl,
      winners: approved.length
    });
  } catch (e) {
    sendJson(res, 502, { ok: false, error: String((e && e.message) || "Stellar anchor failed") });
  }
};

// Exported for local testing only (not used by Vercel).
module.exports._core = {
  decodeSecret,
  keypairFromSeed,
  encodePublicKey,
  encodeSecret,
  buildTransaction,
  buildEnvelope,
  anchorOnStellar,
  canonicalWinners,
  anchorKey
};
