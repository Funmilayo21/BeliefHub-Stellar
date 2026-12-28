// Link-preview page for the main site sections: /swap, /stake, /claim, /flip,
// /campaigns, /announcements.
//
// Real browsers are redirected instantly to the app at /#<page>.
// Link-preview bots (WhatsApp, Discord, X, Telegram, Slack, Facebook...) get a
// small HTML page with the section's own title, description and image.

const SITE = "https://beliefnft.site";

const PAGES = {
  claim: {
    title: "Claim your spot — BELIEF",
    desc: "Verify your wallet, complete the tasks and claim your BELIEF spot.",
    image: "/og-image.jpg"
  },
  stake: {
    title: "Stake — BELIEF",
    desc: "Stake your BELIEF NFTs and earn points every 24 hours.",
    image: "/og-image.jpg"
  },
  flip: {
    title: "Flip — BELIEF",
    desc: "Coin-flip your BELIEF NFTs against the vault.",
    image: "/og-image.jpg"
  },
  swap: {
    title: "Swap — BELIEF",
    desc: "Swap and upgrade your BELIEF NFTs.",
    image: "/og-image.jpg"
  },
  campaigns: {
    title: "Campaigns — BELIEF",
    desc: "Live giveaways, coming soon and ended claim-spot campaigns.",
    image: "/og-image.jpg"
  },
  announcements: {
    title: "Announcements — BELIEF",
    desc: "Official BELIEF updates and notices.",
    image: "/og-image.jpg"
  },
  roadmap: {
    title: "Roadmap — BELIEF",
    desc: "The BELIEF roadmap.",
    image: "/og-image.jpg"
  },
  manager: {
    title: "Manager — BELIEF",
    desc: "Run your own BELIEF campaign.",
    image: "/og-image.jpg"
  },
  admin: {
    title: "Admin — BELIEF",
    desc: "BELIEF admin.",
    image: "/og-image.jpg"
  },
  myclaims: {
    title: "My claims — BELIEF",
    desc: "Your BELIEF claims and activities.",
    image: "/og-image.jpg"
  },
  activity: {
    title: "Activity — BELIEF",
    desc: "Recent BELIEF activity.",
    image: "/og-image.jpg"
  }
};

const BOT_UA = /whatsapp|discordbot|twitterbot|telegrambot|slackbot|facebookexternalhit|facebot|linkedinbot|embedly|pinterest|redditbot|skypeuripreview|vkshare|w3c_validator|googlebot|bingbot|applebot|curl|wget|python-requests|axios|node-fetch/i;
const getHeader = (req, name) => {
  const h = (req && req.headers) || {};
  const v = h[name.toLowerCase()] != null ? h[name.toLowerCase()] : h[name];
  return Array.isArray(v) ? v.join(",") : String(v || "");
};
// Real browser navigations carry Fetch Metadata headers; link-preview fetchers do not.
const isBrowserNav = (req) => {
  const mode = getHeader(req, "sec-fetch-mode").toLowerCase();
  const dest = getHeader(req, "sec-fetch-dest").toLowerCase();
  const accept = getHeader(req, "accept").toLowerCase();
  return mode === "navigate" || dest === "document" || (mode !== "" && accept.includes("text/html"));
};
// WhatsApp in-app browser UAs look like a full mobile browser UA with "WhatsApp" in it.
// The WhatsApp link-preview fetcher is bare ("WhatsApp/2.x A") with no Mozilla/Mobile.
const isWhatsAppInApp = (ua) => /whatsapp/i.test(ua) && /Mozilla\//i.test(ua) && /(Android|iPhone|iPad|Mobile)/i.test(ua) && !/bot|preview|facebookexternalhit/i.test(ua);
const isBot = (req) => {
  const ua = getHeader(req, "user-agent");
  return BOT_UA.test(ua) && !isBrowserNav(req) && !isWhatsAppInApp(ua);
};

const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Serve the app shell at the clean URL (no redirect, no hash) for real browsers.
let _indexHtml = null;
async function serveApp(res) {
  if (_indexHtml === null) {
    try {
      const fs = require("fs");
      const path = require("path");
      _indexHtml = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf8");
    } catch (e) {
      try {
        const r = await fetch(SITE + "/index.html");
        _indexHtml = r.ok ? await r.text() : "";
      } catch (e2) { _indexHtml = ""; }
    }
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
  res.setHeader("Vary", "User-Agent");
  if (_indexHtml) { res.status(200).send(_indexHtml); return; }
  res.writeHead(302, { Location: "/" });
  res.end();
}

module.exports = async (req, res) => {
  const key = String((req.query && (req.query.p || req.query.page)) || "").trim().toLowerCase();
  const page = PAGES[key] || PAGES.claim;
  const cleanUrl = SITE + "/" + encodeURIComponent(key || "claim");
  // Preview fallback points at the app hash route so a mis-detected client lands in the app
  // instead of looping on the same clean URL.
  const target = SITE + "/#" + encodeURIComponent(key || "claim");
  const image = SITE + page.image;

  // Humans: serve the app right here at the clean path (/swap, /flip ...).
  if (!isBot(req)) {
    await serveApp(res);
    return;
  }

  const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.desc)}">
<link rel="canonical" href="${esc(cleanUrl)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="BELIEF">
<meta property="og:title" content="${esc(page.title)}">
<meta property="og:description" content="${esc(page.desc)}">
<meta property="og:url" content="${esc(cleanUrl)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(page.title)}">
<meta name="twitter:description" content="${esc(page.desc)}">
<meta name="twitter:image" content="${esc(image)}">
<meta http-equiv="refresh" content="0;url=${esc(target)}">
<script>location.replace(${JSON.stringify(target)});</script>
</head><body style="margin:0;background:#F6F1E6;color:#121A17;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif">
<div style="max-width:420px;margin:80px auto;padding:0 20px;text-align:center">
<div style="font-family:Georgia,serif;font-size:26px;font-weight:700">BELIEF</div>
<p style="opacity:.7;font-size:14px;margin:10px 0 18px">${esc(page.title)}</p>
<a href="${esc(target)}" style="display:inline-block;padding:12px 22px;border-radius:100px;background:#121A17;color:#F6F1E6;text-decoration:none;font-weight:600;font-size:14px">Open BELIEF →</a>
</div></body></html>`;

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Vary", "User-Agent");
  res.status(200).send(html);
};
