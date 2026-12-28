# BELIEF NFT

## Faith. Identity. Access.

BELIEF is a 2,222-piece NFT collection and holder dApp on Robinhood Chain.

Belief NFT is a collection celebrating faith, identity, diversity and individuality through vintage comic-inspired digital artwork.

BELIEF is more than an NFT collection. It is a holder utility platform built to help NFT communities run GTD and FCFS raffles, reward holders, collect winner wallets and announce results in one place.

Website: https://beliefnft.site
X: https://x.com/ThebeliefNFT
OpenSea: https://opensea.io/collection/belief-faith-identity
GitHub: https://github.com/Funmilayo21/BeliefNFT

## What is BELIEF?

Many NFT communities still manage allowlist spots manually with forms, spreadsheets and direct messages. This creates confusion, bot entries, missed wallets and unfair raffle results.

BELIEF solves this by giving holders and community managers one platform to:

- Verify NFT ownership on-chain
- Enter GTD and FCFS raffles
- Claim

## Stellar testnet: campaign result anchors (Stellar Hacks: Full Orbit)

BELIEF now writes a public, verifiable record of a campaign's finalized winners to the **Stellar testnet**.

When a campaign manager has approved / auto-raffled the winners, the campaign admin page shows a
**"Anchor on Stellar testnet"** button. Clicking it calls the Vercel function
`POST /api/stellar-anchor`, which:

1. Re-reads the campaign and its claims from the Apps Script backend using the manager's session token
   (the browser cannot choose the winner list).
2. Builds a SHA-256 commitment over the approved winners:
   `{"v":1,"campaignId":…,"slug":…,"name":…,"winners":[[tier,wallet,xHandle,discordUsername,claimId],…]}`
   with rows sorted by tier → wallet → handle → discord → claim id.
3. Builds a Stellar transaction with one `Operation.manageData`:
   - key: `belief_<campaign-slug>` (max 64 bytes)
   - value: the 64-char lowercase hex SHA-256 commitment
4. Signs it with the testnet account in `STELLAR_SECRET` and submits it to
   `https://horizon-testnet.stellar.org`.
5. Stores `stellarTx`, `stellarAnchoredAt` and `stellarHash` on the campaign (Apps Script action
   `saveCampaignAnchor`), so the public campaign page shows **"Results anchored on Stellar testnet"**
   with a link to `https://stellar.expert/explorer/testnet/tx/<hash>`.

The function is dependency-free CommonJS (`https`/`fetch`, `crypto` Ed25519, and a ~120-line XDR
encoder) — no `package.json`, no Soroban/Rust, no npm install. It is not a token, bridge or custody
product: it only publishes a tamper-evident commitment of who won.

### Proof on Stellar testnet (real transactions)

These transactions were submitted with the exact `api/stellar-anchor.js` in this repository on
2026-12-28, from throwaway testnet account
`GBKHROBGWUINF4ULFGBJQW2QVDTLQPQT6QL46PWKAOFUDM2MWC4FEEWD`:

| What | Transaction hash | Ledger | ManageData key → value |
| --- | --- | --- | --- |
| Core anchor test | `34f922e86f973116fddc0e773bca72192a1ac8d09b77fd05c7230ce587aa3cdb` | 6487708 | `belief_full-orbit-demo` → `2b5df9645a0af59e40f4a9bed9b10ed5fdd8baddb36b33fa6471d49165ae2107` |
| Sequence handling | `9c365b33c933c085d1c74e248f1bda97bfdaec75d52dbd1360dc2759bf21a06d` | 6487709 | `belief_second-test` → `2b5df9645a0af59e40f4a9bed9b10ed5fdd8baddb36b33fa6471d49165ae2107` |
| Full handler run (3 approved winners, backend stubbed) | `f1b933efed5ea0b75a36350f2b70be44a0a856cd3759eb812b17746186d42700` | 6487712 | `belief_full-orbit-demo` → `8005943e4c77750e77e5318ec6314494311b80c24e6239c7c22795cab68d76aa` |
| Re-run against the final delivered file | `3901ffedb99280ddc1a50087e2349f360f0e0df8514d0d2f05152790c2bc238b` | 6487752 | `belief_full-orbit-demo` → `8005943e4c77750e77e5318ec6314494311b80c24e6239c7c22795cab68d76aa` |
| Re-run after deliverables restore | `94cc2238d6b34d3b1ed0ea74aa68f9457d5df0a8f69686b33cc418bc6c6a0e06` | 6487791 | `belief_full-orbit-demo` → `8005943e4c77750e77e5318ec6314494311b80c24e6239c7c22795cab68d76aa` |
| Re-run after GitHub Import update | `58deaa2014ec14e73314c6f11db365d69598f264ed28dc39c38547da6426ce5f` | 6488056 | `belief_full-orbit-demo` → `8005943e4c77750e77e5318ec6314494311b80c24e6239c7c22795cab68d76aa` |

Verify any of them at `https://stellar.expert/explorer/testnet/tx/<hash>` or with Horizon:
`https://horizon-testnet.stellar.org/transactions/<hash>` and
`https://horizon-testnet.stellar.org/transactions/<hash>/operations`.

Or with the included zero-dependency verifier:

```bash
node scripts/verify-anchor.js f1b933efed5ea0b75a36350f2b70be44a0a856cd3759eb812b17746186d42700
# prints the successful ManageData op: belief_full-orbit-demo => 8005943e...

# with a JSON of the campaign + claims, it also recomputes and compares the commitment:
node scripts/verify-anchor.js <txHash> results.json
```

### Environment variables (no secrets committed)

| Variable | Required | Purpose |
| --- | --- | --- |
| `STELLAR_SECRET` | yes, for anchoring | Testnet secret seed (`S…`) of the anchor account. Set in Vercel → Project → Settings → Environment Variables. If missing, the API returns `not_configured` and the UI says anchoring is not configured. |
| `STELLAR_PUBLIC_KEY` | optional | `G…` public key; if set, the function refuses to sign unless it matches `STELLAR_SECRET`. |
| `TURNSTILE_SECRET_KEY` | existing site feature | Cloudflare Turnstile verification in `api/verify-turnstile.js` (unchanged). |

Copy `.env.example` for the list. Never commit a real `S…` seed.

### How to run locally / deploy

The site is a static Vercel deployment plus zero-dependency serverless functions in `api/`.

1. Create a new public repo from `Funmilayo21/BeliefNFT` via GitHub Import
   (https://github.com/new/import, e.g. `belief-hub-stellar`), then unzip
   `belief-stellar-fork-files.zip` and upload its files to the new repo
   (see `STELLAR-SETUP.md` / the delivery's `SETUP-STEPS.md`).
2. Import the new repo at https://vercel.com/new (framework preset: Other, no build command,
   output directory `.`), and add `STELLAR_SECRET` (and optionally `STELLAR_PUBLIC_KEY`) in
   Vercel → Project → Settings → Environment Variables.
3. Create a free testnet keypair at https://laboratory.stellar.org (Account Creator, Testnet) and
   fund it at `https://friendbot.stellar.org/?addr=<G…>`.
4. In the **existing** Apps Script project, paste the patched `Code.gs` (delivered separately as
   `outputs/Code.gs`; see `Code.gs.PATCH.md`), then
   Deploy → Manage deployments → Edit existing deployment → Version: New version → Deploy.
5. Open the deployed site → `#manager` → sign in → open a campaign → approve/raffle winners →
   **Anchor on Stellar testnet**.
6. Verify the returned hash on Stellar Expert (testnet).

There is no start command beyond deploying: `vercel dev` works if the Vercel CLI is installed, and
the static site alone can be served by any file server (the Stellar anchor requires the Vercel
function).

### Repository layout (relevant parts)

- `api/stellar-anchor.js` — builds, signs and submits the Stellar testnet ManageData transaction; verifies the manager session via Apps Script; saves the anchor.
- `scripts/verify-anchor.js` — dependency-free CLI to inspect an anchor tx and recompute the commitment from a results JSON.
- `api/campaign.js`, `api/campaign-image.js`, `api/page.js`, `api/verify-turnstile.js` — existing link-preview and Turnstile functions (unchanged).
- `app.js` — campaign manager console + public campaign page; includes the "Anchor on Stellar testnet" card and the public "Results anchored on Stellar testnet" badge.
- `index.html` — app shell (script cache version bumped).
- `Code.gs` — Google Apps Script backend (kept in Apps Script, not in this repo; patched copy delivered separately with the `saveCampaignAnchor` action).
- `vercel.json` — headers, CSP and rewrites (unchanged; the anchor call is same-origin and the explorer link is a normal external link).
