# Stellar testnet anchor — quick setup (new repo + Vercel + existing Apps Script)

This repo was created from `Funmilayo21/BeliefNFT` via GitHub Import with the Stellar testnet campaign-result anchor files added.
Full click-by-click instructions (with screenshots-level detail) are in the delivery's
`SETUP-STEPS.md`; this is the short version for the repo.

## 1. What is already in this repo

- `api/stellar-anchor.js` — Vercel function, zero npm dependencies. Builds, signs and submits one
  Stellar testnet `ManageData` transaction per campaign (`belief_<slug>` → SHA-256 of approved
  winners), then saves the proof through the Apps Script action `saveCampaignAnchor`.
- `scripts/verify-anchor.js` — CLI to inspect an anchor tx and recompute the commitment.
- `app.js` — "Anchor on Stellar testnet" card in the campaign admin console + "Results anchored on
  Stellar testnet" badge on the public campaign page.
- `index.html`, `app.update.json` — cache version bump / release label.
- No `package.json`, no new npm dependencies, no `vercel.json`/CSP change.

## 2. Create a testnet account and env var

1. Open https://laboratory.stellar.org/#account-creator?network=testnet → **Generate keypair**.
2. Copy the `G…` public key and the `S…` secret key (keep the secret private).
3. Fund it: https://friendbot.stellar.org/?addr=YOUR_G_PUBLIC_KEY
4. Vercel → your project → **Settings → Environment Variables**:
   - `STELLAR_SECRET` = your testnet `S…` seed (required)
   - `STELLAR_PUBLIC_KEY` = your `G…` public key (optional sanity check)
5. Redeploy the Vercel project so the env var takes effect.

## 3. Apps Script (use your EXISTING project — do not create a new one)

1. Open https://script.google.com → open the existing BELIEF backend project attached to the
   campaign Google Sheet.
2. Paste the patched `outputs/Code.gs` (delivered separately) over the existing `Code.gs` — it is
   the current backend with `stellarTx`, `stellarAnchoredAt`, `stellarHash` added to
   `CAMP_CAMPAIGNS_HEADERS`, returned in `campPublicCampaign`, preserved in `campSaveCampaign`,
   plus the `campSaveAnchor` function and the `saveCampaignAnchor` route. If your live file has
   newer changes, apply the six edits from `Code.gs.PATCH.md` instead.
3. **Deploy → Manage deployments → pencil (Edit) on the existing deployment → Version: New version
   → Deploy.** Keep *Execute as: Me* and *Who has access: Anyone*.
4. Do NOT create a new Apps Script project — the existing project holds the Sheet binding, manager
   accounts and Script Properties.

## 4. Test

1. Open your new deployment → `#manager` → sign in → open a campaign with approved winners.
2. Click **Anchor on Stellar testnet** → expect a green message and a tx link.
3. Verify on https://stellar.expert/explorer/testnet/tx/<hash>: successful tx with one
   **Manage Data** operation, name `belief_<slug>`.
4. Open the public campaign page `/#c/<slug>` → "Results anchored on Stellar testnet" badge.
5. Or from a terminal: `node scripts/verify-anchor.js <txHash>`.

## 5. Proof from this build

Real testnet transactions made with this exact `api/stellar-anchor.js` (2026-12-28, throwaway
funded account `GBKHROBGWUINF4ULFGBJQW2QVDTLQPQT6QL46PWKAOFUDM2MWC4FEEWD`):

- `34f922e86f973116fddc0e773bca72192a1ac8d09b77fd05c7230ce587aa3cdb` — ledger 6487708
- `9c365b33c933c085d1c74e248f1bda97bfdaec75d52dbd1360dc2759bf21a06d` — ledger 6487709
- `f1b933efed5ea0b75a36350f2b70be44a0a856cd3759eb812b17746186d42700` — ledger 6487712
- `3901ffedb99280ddc1a50087e2349f360f0e0df8514d0d2f05152790c2bc238b` — ledger 6487752
- `94cc2238d6b34d3b1ed0ea74aa68f9457d5df0a8f69686b33cc418bc6c6a0e06` — ledger 6487791
- `58deaa2014ec14e73314c6f11db365d69598f264ed28dc39c38547da6426ce5f` — ledger 6488056

Testnet only. No mainnet, no token, no Soroban contract.
