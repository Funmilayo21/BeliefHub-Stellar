#!/usr/bin/env node
// Verify a BELIEF Stellar testnet anchor transaction.
//
// Usage:
//   node scripts/verify-anchor.js <txHash> [results.json]
//
// 1. Fetches the transaction and its first operation from Horizon testnet.
// 2. Confirms it is a successful ManageData operation whose key starts with "belief_".
// 3. Prints the key and the 64-char SHA-256 commitment stored on-chain.
// 4. If results.json is given, recomputes the commitment from the same canonical
//    JSON the API uses and compares it with the on-chain value:
//      { "campaignId": "...", "slug": "...", "name": "...",
//        "claims": [ { "id": "...", "status": "approved", "tier": "gtd",
//                      "wallet": "0x...", "xHandle": "@...", "discordUsername": "" } ] }
//
// No dependencies. Node 18+.

const crypto = require("crypto");
const HORIZON = "https://horizon-testnet.stellar.org";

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

async function main() {
  const txHash = String(process.argv[2] || "").trim();
  const jsonPath = process.argv[3];
  if (!/^[0-9a-f]{64}$/i.test(txHash)) {
    console.error("Usage: node scripts/verify-anchor.js <64-char tx hash> [results.json]");
    process.exit(1);
  }
  const txRes = await fetch(HORIZON + "/transactions/" + txHash);
  if (!txRes.ok) { console.error("Horizon transaction lookup failed: HTTP " + txRes.status); process.exit(1); }
  const tx = await txRes.json();
  const opsRes = await fetch(HORIZON + "/transactions/" + txHash + "/operations");
  const ops = await opsRes.json();
  const op = ((ops._embedded && ops._embedded.records) || [])[0];
  if (!op || op.type !== "manage_data") { console.error("Not a ManageData transaction."); process.exit(1); }
  const value = Buffer.from(op.value || "", "base64").toString("utf8");
  console.log("tx hash      :", tx.hash);
  console.log("successful   :", tx.successful);
  console.log("ledger       :", tx.ledger);
  console.log("created_at   :", tx.created_at);
  console.log("source       :", tx.source_account);
  console.log("manageData   :", op.name, "=>", value);
  console.log("explorer     :", "https://stellar.expert/explorer/testnet/tx/" + tx.hash);
  if (!/^belief_/.test(op.name || "")) { console.error("Key does not start with belief_"); process.exit(1); }
  if (!/^[0-9a-f]{64}$/.test(value)) { console.error("Value is not a 64-char SHA-256 hex commitment."); process.exit(1); }
  if (jsonPath) {
    const fs = require("fs");
    const input = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const campaign = input.campaign || input;
    const claims = input.claims || campaign.claims || [];
    const expected = crypto.createHash("sha256").update(canonicalWinners(campaign, claims), "utf8").digest("hex");
    console.log("expected     :", expected);
    if (expected === value) {
      console.log("MATCH — the on-chain commitment matches the supplied results.");
    } else {
      console.error("MISMATCH — the supplied results do not match the on-chain commitment.");
      process.exit(2);
    }
  }
}

main().catch((e) => { console.error(String((e && e.message) || e)); process.exit(1); });
