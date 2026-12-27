/* ==========================================================
   BELIEF — Fortune Spin prize wheel (single game)
   Replaces the old four-game layer. Front-end only.
   All outcomes still come from the existing handlers:
     Points mode -> #flPointsBtn (backend flipPoints)
     NFT mode    -> #flNftBtn    (FlipVault / treasury flow)
   This file adds: the Fortune Spin hub card, fullscreen wheel
   overlay, Points/NFT mode toggle (wheel contents change with the
   mode), wager stepper, game sounds, vibration, result popup, and
   routing glue for /flip and /flip/wheel (+ aliases).
   ========================================================== */
(function beliefFlip3D() {
  var S = {
    game: null,
    mode: "points",
    busy: false,
    sound: true,
    vib: true,
    angle: 0,
    speed: 780,
    spinRaf: 0,
    spinTok: 0,
    poll: 0,
    landTimer: 0,
    popTimer: 0,
    hardTimer: 0,
    runToken: 0,
    result: null,
    lastResult: null,
    resolving: false,
    landing: false,
    landed: false,
    openedFromHub: false,
    wasOpen: false,
    retried: false,
    clickAt: 0,
    t0: 0,
    segments: [],
    prevNft: "",
    prevNftMsg: "",
    prevPtsMsg: "",
    prevPtsResult: "",
    countdownIv: 0,
    minSpinMs: 10000,
    landMs: 2200
  };

  var ART = ["art-1.jpeg", "art-2.jpeg", "art-3.jpeg", "art-4.jpeg", "art-5.jpeg", "art-6.jpeg", "art-7.jpeg", "art-8.jpeg"];
  var PTS_VALUES = [3, 6, 9, 12, 15];
  var SEG_COUNT = 16;
  var SEG_DEG = 360 / SEG_COUNT;
  var FACE_R = 178;
  var CX = 200, CY = 200;
  var DEFAULT_MIN_SPIN_MS = 10000;
  var DEFAULT_LAND_MS = 2200;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function snap(id) { var e = $(id); return e ? (e.textContent || "").trim() : ""; }

  /* ---------------- sound + vibration (existing BeliefSound system) ---------------- */
  function soundMuted() {
    try { return !!(window.BeliefSound && window.BeliefSound.isMuted && window.BeliefSound.isMuted()); } catch (e) { return false; }
  }
  function sfx(name) {
    try { if (window.BeliefSound && typeof window.BeliefSound.play === "function") window.BeliefSound.play(name); } catch (e) {}
  }
  /* Game sounds: Web Audio whoosh/ticks/land clunk, plus existing win/lose/claim/click files. */
  var actx = null;
  function ac() {
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx && actx.state === "suspended") actx.resume();
      return actx;
    } catch (e) { return null; }
  }
  function canPlay() { return S.sound && !soundMuted(); }
  function tone(freq, dur, type, vol, slideTo) {
    if (!canPlay()) return;
    var c = ac(); if (!c) return;
    try {
      var o = c.createOscillator(), g = c.createGain();
      o.type = type || "sine";
      o.frequency.setValueAtTime(freq, c.currentTime);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, c.currentTime + dur);
      g.gain.setValueAtTime(vol || 0.05, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
      o.connect(g); g.connect(c.destination);
      o.start(); o.stop(c.currentTime + dur + 0.02);
    } catch (e) {}
  }
  function noise(dur, vol, freqFrom, freqTo) {
    if (!canPlay()) return;
    var c = ac(); if (!c) return;
    try {
      var n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var s = c.createBufferSource(); s.buffer = buf;
      var f = c.createBiquadFilter(); f.type = "bandpass";
      f.frequency.setValueAtTime(freqFrom || 700, c.currentTime);
      if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, c.currentTime + dur);
      var g = c.createGain();
      g.gain.setValueAtTime(vol || 0.05, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
      s.connect(f); f.connect(g); g.connect(c.destination);
      s.start();
    } catch (e) {}
  }
  function sfxSpinStart() { if (!canPlay()) return; noise(0.55, 0.075, 420, 2600); tone(160, 0.5, "triangle", 0.05, 760); }
  function sfxTick() { if (!canPlay()) return; tone(1250, 0.035, "triangle", 0.028, 900); }
  function sfxLand() { if (!canPlay()) return; tone(140, 0.18, "square", 0.06, 80); tone(880, 0.22, "sine", 0.05, 520); }
  function vibrate(ms) {
    try { if (S.vib && navigator.vibrate) navigator.vibrate(ms || 15); } catch (e) {}
  }
  function refreshSoundBtn() {
    var b = $("f3dSound"); if (!b) return;
    var off = !S.sound || soundMuted();
    b.classList.toggle("off", off);
    b.setAttribute("aria-pressed", off ? "false" : "true");
    b.title = off ? "Sound off" : "Sound on";
  }

  /* ---------------- styles (BELIEF red/gold festive, video layout) ---------------- */
  var CSS = `
#f3d{--f-red:#7A0E1C;--f-red2:#A8122A;--f-gold:#FFD76A;--f-gold2:#FFE9B8;--f-lime:#CFF53A;--f-cream:#FFF4DC;position:relative;margin:0 0 10px;font-family:var(--body),system-ui,sans-serif;color:#FFF4DC}
#f3d *{box-sizing:border-box}
.f3d-hide{display:none!important}
.f3d-panel{position:relative;background:radial-gradient(760px 340px at 50% 0%,#5A0D18 0%,#2A0508 64%,#1E0306 100%);border:1px solid rgba(255,215,106,.32);border-radius:26px;padding:16px 16px 18px;box-shadow:0 24px 60px -28px rgba(0,0,0,.8),inset 0 1px 0 rgba(255,255,255,.06);overflow:hidden}
.f3d-panel::before{content:"";position:absolute;inset:-1px;border-radius:26px;pointer-events:none;background:linear-gradient(180deg,rgba(255,215,106,.18),transparent 34%);opacity:.7}
.f3d-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;position:relative;z-index:2}
.f3d-brand{display:flex;align-items:center;gap:9px;font-family:var(--display),Georgia,serif;font-weight:800;font-size:17px;letter-spacing:.02em;color:#fff}
.f3d-brand i{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;overflow:hidden;border:2px solid #FFD76A;box-shadow:0 4px 12px rgba(0,0,0,.4);flex:0 0 auto;font-style:normal}
.f3d-brand i img{width:100%;height:100%;object-fit:cover;display:block}
.f3d-brand em{font-style:normal;color:#D6FF3D}
.f3d-x{width:34px;height:34px;border-radius:50%;border:1px solid rgba(255,215,106,.4);background:rgba(255,255,255,.06);color:#FFE9C0;display:grid;place-items:center;cursor:pointer;font-size:15px;line-height:1;text-decoration:none}
.f3d-x:hover{background:rgba(255,255,255,.14)}
.f3d-title{text-align:center;margin:6px 0 14px;position:relative;z-index:2}
.f3d-title h3{margin:0;font-family:var(--display),Georgia,serif;font-weight:800;font-size:clamp(24px,3.4vw,34px);letter-spacing:-.02em;color:#fff}
.f3d-title h3 em{font-style:normal;color:#D6FF3D}
.f3d-title p{margin:7px auto 0;max-width:560px;color:#FFD9C0;font-size:13px;line-height:1.5}
.f3d-title p b{color:#FFE9A8}
.f3d-gate{display:none;align-items:center;justify-content:center;gap:8px;margin:0 0 10px;padding:8px 12px;border-radius:12px;background:rgba(255,215,106,.12);border:1px solid rgba(255,215,106,.45);color:#FFE9A8;font-weight:700;font-size:12px;position:relative;z-index:3}
.f3d-gate button{appearance:none;border:0;background:linear-gradient(180deg,#FFE08A,#E8B230);color:#2A1203;border-radius:999px;padding:6px 14px;font-weight:900;font-size:11.5px;cursor:pointer}
.f3d-wallet{margin:0 0 14px;position:relative;z-index:3}
.f3d-wallet .fl-wallet{background:rgba(40,5,9,.55);border:1px solid rgba(255,215,106,.25);border-radius:18px;padding:12px 12px;margin:0;display:flex;flex-direction:column;gap:8px;color:#FFF4DC}
.f3d-wallet .fl-wallet-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.f3d-wallet .fl-wallet-label{color:#FFE9C0;font-family:var(--body);font-weight:700;font-size:12.5px}
.f3d-wallet .fl-wallet-label::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:#D6FF3D;margin-right:7px;vertical-align:middle;box-shadow:0 0 0 3px rgba(214,255,61,.22)}
.f3d-wallet .fl-wallet-msg{color:#FFD0B0;font-size:11.5px}
.f3d-wallet .fl-wallet-warn{color:#FFB4A8;font-size:11.5px}
.f3d-wallet .fl-pill{background:rgba(214,255,61,.16);border:1px solid rgba(214,255,61,.45);color:#E7FFA8;border-radius:999px;padding:6px 12px;font-family:var(--mono);font-size:12px}
.f3d-wallet #flConnectBtn{background:linear-gradient(180deg,#E4FF6A,#B7E52A)!important;color:#1B2A05!important;border:0!important;border-radius:999px!important;padding:8px 18px!important;font-weight:900!important;box-shadow:0 10px 22px -12px rgba(214,255,61,.9)}
.f3d-wallet .wallet-row{margin-top:0!important;gap:8px!important}
.f3d-wallet #flSwitchBtn{background:rgba(255,255,255,.08)!important;border:1px solid rgba(255,215,106,.35)!important;color:#FFE9C0!important;border-radius:999px!important;padding:8px 14px!important;font-weight:700!important}
.f3d-wallet .wallet-pill{background:rgba(40,5,9,.6)!important;border:1px solid rgba(255,215,106,.3)!important;color:#FFE9C0!important;border-radius:999px!important;padding:6px 12px!important}
.f3d-wallet .stat-strip{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:6px!important;background:transparent!important;border:0!important;border-radius:0!important;overflow:visible!important;margin-top:2px!important}
.f3d-wallet .stat-cell{background:rgba(0,0,0,.28)!important;border:1px solid rgba(255,215,106,.18)!important;border-radius:12px!important;padding:8px 6px!important;text-align:center;min-width:0}
.f3d-wallet .stat-cell b{display:block;font-family:var(--mono),monospace!important;font-size:14px!important;color:#FFE9B8!important;font-weight:800;line-height:1.1;word-break:break-word}
.f3d-wallet .stat-cell span{display:block;margin-top:3px!important;font-family:var(--body),sans-serif!important;font-size:8.5px!important;letter-spacing:.02em!important;text-transform:none!important;color:#FFD0B0!important;line-height:1.25}
.f3d-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;position:relative;z-index:2}
.f3d-cards-single{grid-template-columns:minmax(0,1fr)}
.f3d-card{position:relative;display:flex;align-items:center;gap:14px;text-align:left;padding:14px 14px;background:linear-gradient(135deg,rgba(168,18,42,.55),rgba(42,5,8,.96));border:1.5px solid rgba(255,215,106,.4);border-radius:20px;cursor:pointer;color:#FFF4DC;font-family:inherit;box-shadow:0 14px 34px -22px rgba(0,0,0,.9),inset 0 1px 0 rgba(255,255,255,.07);transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s ease,border-color .2s ease;width:100%}
.f3d-card:hover{transform:translateY(-3px);border-color:#FFD76A;box-shadow:0 18px 38px -18px rgba(255,180,80,.55)}
.f3d-card .f3d-ico{flex:0 0 96px;width:96px;height:96px;margin:0;border-radius:18px;display:grid;place-items:center;background:radial-gradient(70px 70px at 50% 45%,#8E1424 0%,#2A0508 82%);border:1px solid rgba(255,215,106,.35);overflow:hidden}
.f3d-card .f3d-ico svg{width:84px;height:84px;filter:drop-shadow(0 8px 12px rgba(0,0,0,.5))}
.f3d-card .f3d-cbody{flex:1 1 auto;min-width:0}
.f3d-card h4{margin:0 0 3px;padding-right:74px;font-family:var(--display),Georgia,serif;font-weight:800;font-size:19px;color:#fff}
.f3d-card p{margin:0 0 9px;font-size:11.5px;color:#FFD9C0;line-height:1.45}
.f3d-card .f3d-play{display:inline-flex;align-items:center;gap:5px;background:linear-gradient(180deg,#E4FF6A,#B7E52A);color:#1B2A05;border-radius:999px;padding:6px 14px;font-size:11.5px;font-weight:900}
.f3d-card .f3d-play svg{width:11px;height:11px}
.f3d-card .f3d-tag{position:absolute;top:10px;right:12px;font-family:var(--mono),monospace;font-size:8.5px;letter-spacing:.12em;text-transform:uppercase;color:#FFE9A8;background:rgba(255,215,106,.14);border:1px solid rgba(255,215,106,.38);border-radius:999px;padding:2px 8px}
.f3d-prizes{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:7px;margin-top:14px;position:relative;z-index:3}
.f3d-prizes-t{width:100%;text-align:center;font-family:var(--body);font-size:10.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#FFD0B0;margin-bottom:2px}
.f3d-pz{display:inline-flex;flex-direction:column;align-items:center;gap:1px;padding:5px 11px;border-radius:999px;border:1px solid rgba(255,215,106,.35);background:rgba(0,0,0,.28);color:#FFE9A8;font-family:var(--body);font-weight:800;font-size:11.5px;white-space:nowrap}
.f3d-pz small{font-weight:600;font-size:9.5px;color:#FFD0B0;letter-spacing:0}
.f3d-pz.nft{background:linear-gradient(180deg,#A8122A,#6B0C18);border-color:#FFD76A;color:#fff}
.f3d-pz.nft small{color:#FFE0C8}
.f3d-pz.lose{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.16);color:#E8C8BC}
.f3d-history{margin-top:16px;position:relative;z-index:3}
.f3d-history h5{margin:0 0 8px;font-family:var(--display),Georgia,serif;font-size:16px;color:#fff;display:flex;align-items:center;gap:8px}
.f3d-history h5::before{content:"";width:8px;height:8px;border-radius:50%;background:#FFD76A;box-shadow:0 0 10px #FFD76A}
.f3d-history #flHistory{display:grid;gap:8px}
.f3d-history .flip-row{display:flex;justify-content:space-between;gap:12px;align-items:center;border:1px solid rgba(255,215,106,.18);border-radius:12px;background:rgba(0,0,0,.25);padding:9px 11px;font-size:12px;color:#FFF4DC}
.f3d-history .flip-row b.win{color:#D6FF3D}
.f3d-history .flip-row b.lose{color:#FFB4A8}
.f3d-history .flip-row small{display:block;color:#FFD0B0;font-family:var(--mono),monospace;font-size:10px;letter-spacing:.03em;margin-top:2px}
.f3d-history .token-empty{color:#FFD0B0;font-size:12px}

/* ---------- fullscreen Fortune Spin overlay ---------- */
.f3d-game{display:none}
.f3d-game.on{display:flex;position:fixed;inset:0;z-index:9999;width:100vw;max-width:100vw;height:100vh;height:100dvh;max-height:100dvh;overflow:hidden;justify-content:center;align-items:stretch;color:#FFF4DC;font-family:var(--body),system-ui,sans-serif;background:radial-gradient(120% 62% at 50% -8%,#C92440 0%,#8E1224 24%,#5A0B16 48%,#32060C 74%,#190305 100%)}
.f3d-game.on *{box-sizing:border-box}
.f3d-game.on::after{content:"";position:absolute;inset:0;z-index:1;pointer-events:none;box-shadow:inset 0 0 120px rgba(0,0,0,.55),inset 0 0 0 2px rgba(255,215,106,.14)}
.f3d-deco{position:absolute;inset:0;pointer-events:none;overflow:hidden;background:
  radial-gradient(300px 200px at 6% 14%,rgba(255,205,110,.26),transparent 70%),
  radial-gradient(300px 200px at 94% 18%,rgba(255,205,110,.24),transparent 70%),
  radial-gradient(520px 320px at 50% 112%,rgba(255,140,60,.30),transparent 72%),
  radial-gradient(360px 300px at 50% 42%,rgba(255,225,150,.12),transparent 72%),
  repeating-linear-gradient(45deg,rgba(255,215,106,.04) 0 2px,transparent 2px 22px),
  repeating-linear-gradient(-45deg,rgba(255,215,106,.04) 0 2px,transparent 2px 22px)}
.f3d-deco::before{content:"";position:absolute;left:0;right:0;top:0;height:150px;background:radial-gradient(62% 100% at 50% 0%,rgba(255,225,150,.30),transparent 76%)}
.f3d-deco::after{content:"";position:absolute;left:0;right:0;bottom:0;height:190px;background:linear-gradient(180deg,transparent,rgba(10,1,3,.62))}
.f3d-marks{position:absolute;inset:0;opacity:.085;background-image:url(img-1.jpeg);background-size:138px 138px;background-repeat:repeat;filter:sepia(.5) saturate(.7);-webkit-mask-image:linear-gradient(180deg,transparent 0%,#000 18%,#000 72%,transparent 100%);mask-image:linear-gradient(180deg,transparent 0%,#000 18%,#000 72%,transparent 100%)}
.f3d-rays{position:absolute;left:50%;top:44%;width:170vmax;height:170vmax;transform:translate(-50%,-50%);background:repeating-conic-gradient(from 0deg,rgba(255,225,150,.14) 0deg 6deg,transparent 6deg 17deg);-webkit-mask-image:radial-gradient(circle,rgba(0,0,0,.95) 0%,rgba(0,0,0,.6) 24%,transparent 58%);mask-image:radial-gradient(circle,rgba(0,0,0,.95) 0%,rgba(0,0,0,.6) 24%,transparent 58%);animation:f3dRays 70s linear infinite;opacity:.9}
@keyframes f3dRays{to{transform:translate(-50%,-50%) rotate(360deg)}}
.f3d-sparks{position:absolute;inset:0;overflow:hidden}
.f3d-spark{position:absolute;display:block;border-radius:50%;background:#FFE9A8;box-shadow:0 0 10px 2px rgba(255,215,106,.85);opacity:0;animation:f3dSpark 3.4s ease-in-out infinite}
@keyframes f3dSpark{0%,100%{opacity:0;transform:scale(.35)}45%{opacity:.95;transform:scale(1.15)}}
.f3d-shell{position:relative;z-index:2;display:flex;flex-direction:column;width:100%;max-width:540px;height:100%;padding:calc(8px + env(safe-area-inset-top,0px)) 14px calc(8px + env(safe-area-inset-bottom,0px));gap:6px}
.f3d-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:0 0 auto;padding-top:2px}
.f3d-round{appearance:none;width:36px;height:36px;border-radius:50%;border:1.5px solid rgba(255,215,106,.55);background:linear-gradient(180deg,rgba(120,20,32,.92),rgba(60,8,14,.92));color:#FFF0C8;display:grid;place-items:center;cursor:pointer;font-size:16px;font-weight:800;box-shadow:0 4px 10px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.12);flex:0 0 auto;line-height:1;padding:0;font-family:inherit}
.f3d-round:hover{filter:brightness(1.15)}
.f3d-round.off{opacity:.45}
.f3d-round svg{width:16px;height:16px;display:block}
.f3d-topbtns{display:flex;gap:6px;flex:0 0 auto}
.f3d-brandmid{flex:1 1 auto;min-width:0;text-align:center;line-height:1}
.f3d-script{display:inline-flex;align-items:center;gap:5px;color:#FFE3A0;font-family:var(--display),Georgia,serif;font-style:italic;font-weight:700;font-size:12.5px;letter-spacing:.08em}
.f3d-script img{width:18px;height:18px;border-radius:50%;border:1.5px solid #FFD76A;object-fit:cover;display:block}
.f3d-h1{font-family:var(--display),"Arial Black",sans-serif;font-weight:900;font-size:clamp(25px,7vw,33px);letter-spacing:-.01em;color:#D6FF3D;text-shadow:0 2px 0 #6B8E0A,0 0 18px rgba(214,255,61,.45),0 4px 10px rgba(0,0,0,.5);margin-top:1px;white-space:nowrap}
.f3d-ends{font-size:10.5px;color:#FFD9A8;margin-top:3px;letter-spacing:.02em;font-weight:600}
.f3d-ends b{font-family:var(--mono),monospace;color:#FFE9B8}
.f3d-balstrip{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 12px;border-radius:999px;background:linear-gradient(180deg,rgba(98,15,26,.9),rgba(56,7,13,.9));border:1px solid rgba(255,215,106,.3);box-shadow:0 8px 18px -12px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.07);position:relative}
.f3d-balleft{display:inline-flex;align-items:center;gap:7px;min-width:0}
.f3d-coin{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 35% 30%,#FFF1B8,#FFD257 45%,#D38B1E 100%);border:2px solid #FFF3C8;box-shadow:0 2px 6px rgba(0,0,0,.4),inset 0 0 0 2px rgba(126,74,8,.5);flex:0 0 auto}
.f3d-coin b{font-family:var(--display),Georgia,serif;font-size:13px;font-weight:900;color:#6B2A06;line-height:1}
.f3d-coin.sm{width:16px;height:16px;border-width:1.5px}
.f3d-coin.sm b{font-size:9px}
.f3d-balnum{font-family:var(--mono),monospace;font-size:18px;font-weight:800;color:#FFF6E0;letter-spacing:-.02em;line-height:1}
.f3d-balunit{font-size:10px;color:#FFD0A8;text-transform:uppercase;letter-spacing:.08em;font-weight:700}
.f3d-balright{display:inline-flex;align-items:center;gap:8px;font-size:10px;color:#FFE0C0;text-transform:uppercase;letter-spacing:.05em;font-weight:700;white-space:nowrap}
.f3d-balright b{color:#FFE9B8}
.f3d-modechip{padding:2px 8px;border-radius:999px;background:rgba(255,215,106,.14);border:1px solid rgba(255,215,106,.32);color:#FFE9A8}
.f3d-modes{flex:0 0 auto;display:flex;justify-content:center;gap:8px}
.f3d-mbtn{appearance:none;border:1.5px solid rgba(255,215,106,.35);background:rgba(40,5,9,.6);color:#FFD9B8;border-radius:999px;padding:6px 18px;font-family:inherit;font-weight:800;font-size:12px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;min-height:32px;transition:all .18s ease}
.f3d-mbtn svg{width:13px;height:13px}
.f3d-mbtn.on{background:linear-gradient(180deg,#FFE08A,#F0B63A);border-color:#FFF3C8;color:#4A1A06;box-shadow:0 6px 16px -8px rgba(255,210,87,.85)}
.f3d-mbtn:disabled{opacity:.55;cursor:default}
.f3d-gate-w{margin:0;padding:6px 10px;font-size:11px;flex:0 0 auto}
.f3d-gate-w button{padding:4px 11px;font-size:10.5px}
.f3d-wheelwrap{flex:1 1 0;min-height:0;display:flex;align-items:center;justify-content:center;position:relative}
.f3d-wheel{position:relative;height:min(100%,92vw,430px);aspect-ratio:1;width:auto;max-width:100%;flex:0 0 auto}
.f3d-wheel-inner{position:absolute;inset:0;filter:drop-shadow(0 14px 24px rgba(0,0,0,.55))}
.f3d-wheel-inner svg{display:block;width:100%;height:100%;overflow:visible}
.f3d-wheel-glow{position:absolute;inset:-6%;border-radius:50%;background:radial-gradient(circle,rgba(255,215,106,.24) 0%,rgba(255,150,60,.08) 48%,transparent 68%);z-index:-1;pointer-events:none;animation:f3dGlow 3.2s ease-in-out infinite}
@keyframes f3dGlow{0%,100%{opacity:.75;transform:scale(1)}50%{opacity:1;transform:scale(1.04)}}
.f3d-pointer{position:absolute;left:50%;top:-3%;width:14%;height:19%;transform:translateX(-50%);z-index:6;pointer-events:none;filter:drop-shadow(0 4px 6px rgba(0,0,0,.55))}
.f3d-pointer svg{width:100%;height:100%;display:block}
.f3d-bulb{animation:f3dBulb 1.2s ease-in-out infinite}
@keyframes f3dBulb{0%,100%{opacity:.5}50%{opacity:1}}
.f3d-hubring{animation:f3dHub 2.4s ease-in-out infinite}
@keyframes f3dHub{0%,100%{opacity:.55}50%{opacity:1}}
.f3d-actions{flex:0 0 auto;display:flex;flex-direction:column;align-items:center;gap:5px}
.f3d-wagerrow{display:flex;align-items:center;justify-content:center;gap:6px;font-size:11.5px;font-weight:700;color:#FFE3C4}
.f3d-wagerlbl{color:#FFD0A8;text-transform:uppercase;letter-spacing:.08em;font-size:10px}
.f3d-step{appearance:none;width:28px;height:28px;border-radius:50%;border:1.5px solid rgba(255,215,106,.5);background:rgba(40,5,9,.7);color:#FFE08A;font-size:16px;font-weight:900;cursor:pointer;line-height:1;padding:0;font-family:inherit}
.f3d-step:disabled{opacity:.5}
.f3d-wagerrow #flAmount{width:62px;height:28px;text-align:center;background:#3A060C;border:1.5px solid rgba(255,215,106,.45);border-radius:9px;color:#FFF4DC;font-family:var(--mono),monospace;font-size:13px;font-weight:700;padding:2px 4px;-moz-appearance:textfield}
.f3d-wagerrow #flAmount::-webkit-outer-spin-button,.f3d-wagerrow #flAmount::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.f3d-ptsunit{color:#FFD0A8;font-size:10px;text-transform:uppercase;letter-spacing:.06em}
.f3d-nftrow{display:none;align-items:center;justify-content:center;width:100%;max-width:420px;min-height:28px}
.f3d-nftrow.on{display:flex}
.f3d-nftrow #flOwnedList{display:flex;flex-wrap:nowrap;gap:5px;overflow-x:auto;max-width:100%;padding:1px 2px;scrollbar-width:none;list-style:none;margin:0}
.f3d-nftrow #flOwnedList::-webkit-scrollbar{display:none}
.f3d-nftrow #flOwnedList .token-empty{font-size:10.5px;color:#FFD0A8;white-space:nowrap;padding:4px 8px}
.f3d-nftrow #flOwnedList .token-pick{flex:0 0 auto;border:1.5px solid rgba(255,215,106,.35);background:rgba(40,5,9,.65);color:#FFE9C0;border-radius:999px;padding:4px 10px;font-size:11px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:4px;font-family:inherit}
.f3d-nftrow #flOwnedList .token-pick i{width:6px;height:6px;border-radius:50%;background:#FFD76A;display:inline-block}
.f3d-nftrow #flOwnedList .token-pick.sel{background:linear-gradient(180deg,#FFE08A,#F0B63A);border-color:#FFF3C8;color:#4A1A06;box-shadow:0 4px 12px -6px rgba(255,210,87,.8)}
.f3d-nftrow #flOwnedList .token-pick.sel i{background:#4A1A06}
.f3d-nftrow #flOwnedCount{display:none}
.f3d-spinbtn{position:relative;appearance:none;border:0;border-radius:999px;padding:10px 60px;min-width:190px;min-height:52px;font-family:var(--display),"Arial Black",sans-serif;font-weight:900;font-size:26px;letter-spacing:.04em;color:#1B2A05;background:linear-gradient(180deg,#E4FF6A 0%,#CFF53A 45%,#A8DC1C 100%);box-shadow:0 6px 0 #6E8E10,0 14px 24px -8px rgba(0,0,0,.7),inset 0 2px 0 rgba(255,255,255,.65),0 0 0 3px #FFD76A;cursor:pointer;text-transform:uppercase;transition:transform .08s ease,filter .15s ease;line-height:1}
.f3d-spinbtn:hover{filter:brightness(1.05)}
.f3d-spinbtn:active{transform:translateY(3px);box-shadow:0 3px 0 #6E8E10,0 8px 16px -8px rgba(0,0,0,.7),inset 0 2px 0 rgba(255,255,255,.6),0 0 0 3px #FFD76A}
.f3d-spinbtn:disabled{filter:grayscale(.25) brightness(.9);cursor:default}
.f3d-spinbtn.busy span{animation:f3dSpinPulse .7s ease-in-out infinite}
@keyframes f3dSpinPulse{0%,100%{opacity:.55}50%{opacity:1}}
.f3d-msg{flex:0 0 auto;min-height:15px;text-align:center;font-size:11.5px;font-weight:600;color:#FFD9B8}
.f3d-msg.ok{color:#DFFFA8}
.f3d-msg.err{color:#FFB4A8}
.f3d-foot{flex:0 0 auto;display:flex;flex-direction:column;align-items:center;gap:1px;text-align:center;font-size:9.5px;color:#E0B7A0;letter-spacing:.02em;padding-top:1px}
.f3d-foot b{color:#FFE9B8}
.f3d-pop{position:absolute;inset:0;z-index:30;display:none;align-items:center;justify-content:center;padding:22px;background:rgba(20,2,5,.72);backdrop-filter:blur(3px)}
.f3d-pop.on{display:flex;animation:f3dFade .2s ease}
@keyframes f3dFade{0%{opacity:0}100%{opacity:1}}
.f3d-pop-card{width:100%;max-width:320px;background:linear-gradient(180deg,#7A0F1C 0%,#3A070D 100%);border:2px solid #FFD76A;border-radius:22px;padding:18px 18px 16px;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.12),0 0 0 5px rgba(255,215,106,.14);animation:f3dPop .32s cubic-bezier(.2,1.35,.4,1);position:relative}
@keyframes f3dPop{0%{transform:scale(.7) translateY(12px);opacity:0}100%{transform:scale(1) translateY(0);opacity:1}}
.f3d-pop-badge{display:inline-block;font-size:9px;font-weight:900;letter-spacing:.16em;text-transform:uppercase;color:#4A1A06;background:linear-gradient(180deg,#FFE9B8,#FFD257);border-radius:999px;padding:4px 12px;margin-bottom:8px}
.f3d-pop-badge.lose{background:linear-gradient(180deg,#FFB4A8,#E06A5A);color:#3A0606}
.f3d-pop-title{margin:0 0 10px;font-family:var(--display),Georgia,serif;font-weight:800;font-size:21px;color:#FFF4DC;line-height:1.15}
.f3d-pop-art img{width:150px;height:150px;object-fit:cover;border-radius:14px;border:3px solid #FFD76A;box-shadow:0 10px 26px rgba(0,0,0,.5);display:block;margin:0 auto}
.f3d-pop-artname{display:block;margin-top:7px;font-family:var(--mono),monospace;font-size:12px;font-weight:800;color:#FFE9B8;letter-spacing:.04em}
.f3d-pop-pts{display:flex;align-items:center;justify-content:center;gap:10px;margin:4px 0 8px}
.f3d-pop-pts .f3d-coinbig{width:52px;height:52px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 35% 30%,#FFF1B8,#FFD257 45%,#D38B1E 100%);border:3px solid #FFF3C8;font-family:var(--display),Georgia,serif;font-size:28px;font-weight:900;color:#6B2A06;box-shadow:0 6px 14px rgba(0,0,0,.45)}
.f3d-pop-pts b{font-family:var(--display),"Arial Black",sans-serif;font-size:48px;font-weight:900;color:#D6FF3D;text-shadow:0 2px 0 #6B8E0A,0 0 18px rgba(214,255,61,.4)}
.f3d-pop-lose{font-size:44px;line-height:1;color:#FFB4A8;margin:4px 0 8px;font-weight:900}
.f3d-pop-sub{margin:0 0 14px;font-size:12px;line-height:1.45;color:#FFE0C8;font-weight:600}
.f3d-pop-btns{display:flex;gap:8px;justify-content:center;flex-wrap:wrap}
.f3d-pop-btn{appearance:none;border:0;border-radius:999px;padding:10px 22px;font-family:inherit;font-weight:900;font-size:12.5px;cursor:pointer;background:linear-gradient(180deg,#E4FF6A,#B7E52A);color:#1B2A05;box-shadow:0 5px 0 #6E8E10,0 10px 18px -8px rgba(0,0,0,.6)}
.f3d-pop-btn.ghost{background:rgba(255,255,255,.08);color:#FFE9C0;border:1.5px solid rgba(255,215,106,.45);box-shadow:none}
.f3d-help-card{text-align:left;max-width:360px}
.f3d-help-card .f3d-pop-title{text-align:left}
.f3d-helplist{margin:0 0 14px;padding-left:18px;font-size:12px;line-height:1.5;color:#FFE6D2}
.f3d-helplist li{margin-bottom:7px}
.f3d-helplist b{color:#FFE9A8}
body.f3d-open{overflow:hidden!important;height:100dvh;max-height:100dvh;overscroll-behavior:none}
body.f3d-open .nav,body.f3d-open .ticker,body.f3d-open .bnav,body.f3d-open .foot{display:none!important}
body.f3d-open #view-flip{padding-top:0!important;min-height:100dvh!important}
body.f3d-open #beliefPopup{display:none!important}
@media(max-height:700px){
  .f3d-shell{gap:4px;padding-top:calc(5px + env(safe-area-inset-top,0px));padding-bottom:calc(5px + env(safe-area-inset-bottom,0px))}
  .f3d-top .f3d-round{width:32px;height:32px}
  .f3d-h1{font-size:23px}
  .f3d-balstrip{padding:5px 10px}
  .f3d-balnum{font-size:16px}
  .f3d-spinbtn{min-height:46px;padding:8px 52px;font-size:23px}
  .f3d-actions{gap:4px}
  .f3d-wheelwrap{padding:1px 0}
}
@media(max-width:380px){
  .f3d-shell{padding-left:10px;padding-right:10px}
  .f3d-card .f3d-ico{flex-basis:76px;width:76px;height:76px}
  .f3d-card .f3d-ico svg{width:68px;height:68px}
  .f3d-spinbtn{min-width:170px;padding:9px 46px;font-size:23px}
  .f3d-mbtn{padding:6px 14px;font-size:11.5px}
}
@media(min-width:900px){
  .f3d-shell{max-width:520px}
  .f3d-card .f3d-ico{flex-basis:110px;width:110px;height:110px}
  .f3d-card .f3d-ico svg{width:96px;height:96px}
}
@media(prefers-reduced-motion:reduce){
  .f3d-rays,.f3d-spark,.f3d-wheel-glow,.f3d-bulb,.f3d-hubring{animation:none!important}
}
`;

  function injectCSS() {
    if (document.getElementById("f3dStyle")) return;
    var st = document.createElement("style");
    st.id = "f3dStyle";
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  /* ---------------- wheel model ---------------- */
  function segmentsFor(mode) {
    if (mode === "nft") {
      return [
        { t: "nft", art: 1 }, { t: "pts", v: 3 }, { t: "nft", art: 2 }, { t: "lose" },
        { t: "nft", art: 3 }, { t: "pts", v: 6 }, { t: "nft", art: 4 }, { t: "pts", v: 9 },
        { t: "nft", art: 5 }, { t: "lose" }, { t: "nft", art: 6 }, { t: "pts", v: 12 },
        { t: "nft", art: 7 }, { t: "pts", v: 15 }, { t: "nft", art: 8 }, { t: "lose" }
      ];
    }
    return [
      { t: "pts", v: 3 }, { t: "lose" }, { t: "pts", v: 6 }, { t: "pts", v: 9 },
      { t: "pts", v: 12 }, { t: "lose" }, { t: "pts", v: 15 }, { t: "pts", v: 3 },
      { t: "pts", v: 6 }, { t: "pts", v: 9 }, { t: "pts", v: 12 }, { t: "pts", v: 15 },
      { t: "pts", v: 3 }, { t: "pts", v: 6 }, { t: "pts", v: 9 }, { t: "pts", v: 12 }
    ];
  }
  function segColors(i, s) {
    if (s.t === "lose") return { fill: "#4A0810", text: "#FFD9C9", op: 0.9 };
    if (i % 2 === 0) return { fill: "#A8122A", text: "#FFF6E0", op: 0.9 };
    return { fill: "#FFE6D8", text: "#7A0E1C", op: 0.86 };
  }
  function segLabel(s, col) {
    if (s.t === "pts") {
      return '<text x="200" y="69" text-anchor="middle" dominant-baseline="middle" font-size="25" font-weight="900" fill="' + col.text + '" font-family="Arial Black, Segoe UI, sans-serif" letter-spacing="-.6">+' + s.v + '</text>'
        + '<g><circle cx="200" cy="100" r="12.5" fill="#1E8A45" stroke="#FFD76A" stroke-width="2.4"/><text x="200" y="101" text-anchor="middle" dominant-baseline="middle" font-size="14" font-weight="900" fill="#FFF4DC" font-family="Georgia, serif">B</text></g>';
    }
    if (s.t === "lose") {
      return '<text x="200" y="70" text-anchor="middle" dominant-baseline="middle" font-size="17" font-weight="900" fill="#FFC7B0" font-family="Arial Black, Segoe UI, sans-serif" letter-spacing=".2">LOSE</text>'
        + '<text x="200" y="88" text-anchor="middle" dominant-baseline="middle" font-size="6.8" font-weight="800" fill="#E8A090" font-family="Arial, sans-serif" letter-spacing=".9">TREASURY</text>'
        + '<g><circle cx="200" cy="111" r="10" fill="rgba(0,0,0,.25)" stroke="#FF9B8A" stroke-width="1.8"/><path d="M195.5 106.5l9 9M204.5 106.5l-9 9" stroke="#FFC7B0" stroke-width="2.4" stroke-linecap="round"/></g>';
    }
    // NFT artwork tile
    return '<rect x="178" y="57" width="44" height="44" rx="8" fill="#2A0508" stroke="#FFD76A" stroke-width="2.2"/>'
      + '<image href="' + ART[s.art - 1] + '" x="180.6" y="59.6" width="38.8" height="38.8" preserveAspectRatio="xMidYMid slice"/>'
      + '<text x="200" y="116" text-anchor="middle" dominant-baseline="middle" font-size="10.5" font-weight="900" fill="#FFE9A8" font-family="Arial, sans-serif" letter-spacing=".8">NFT</text>';
  }
  function wheelSvg() {
    var segs = segmentsFor(S.mode);
    S.segments = segs;
    var wedges = "", labels = "", bulbs = "";
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      var mid = i * SEG_DEG;
      var a0 = (-90 - SEG_DEG / 2 + mid) * Math.PI / 180;
      var a1 = (-90 + SEG_DEG / 2 + mid) * Math.PI / 180;
      var x0 = CX + Math.cos(a0) * FACE_R, y0 = CY + Math.sin(a0) * FACE_R;
      var x1 = CX + Math.cos(a1) * FACE_R, y1 = CY + Math.sin(a1) * FACE_R;
      var d = "M" + CX + " " + CY + " L" + x0.toFixed(2) + " " + y0.toFixed(2) + " A" + FACE_R + " " + FACE_R + " 0 0 1 " + x1.toFixed(2) + " " + y1.toFixed(2) + " Z";
      var col = segColors(i, s);
      wedges += '<path class="f3d-seg f3d-seg-' + s.t + '" data-seg="' + i + '" d="' + d + '" fill="' + col.fill + '" fill-opacity="' + col.op + '" stroke="#FFD76A" stroke-width="1.6"/>';
      labels += '<g class="f3d-lbl" data-seg="' + i + '" transform="rotate(' + mid + ' 200 200)">' + segLabel(s, col) + '</g>';
    }
    for (var j = 0; j < 24; j++) {
      var ang = (-90 + j * 15) * Math.PI / 180;
      var bx = (CX + Math.cos(ang) * 188.5).toFixed(2), by = (CY + Math.sin(ang) * 188.5).toFixed(2);
      bulbs += '<circle class="f3d-bulb" cx="' + bx + '" cy="' + by + '" r="4.4" fill="url(#f3dBulb)" style="animation-delay:' + ((j % 4) * 0.28).toFixed(2) + 's"/>';
    }
    return ''
      + '<svg viewBox="0 0 400 400" role="img" aria-label="BELIEF Fortune Spin prize wheel" xmlns="http://www.w3.org/2000/svg">'
      + '  <defs>'
      + '    <radialGradient id="f3dRimGrad" cx="35%" cy="25%" r="82%"><stop offset="0" stop-color="#FFF3C4"/><stop offset=".34" stop-color="#FFD257"/><stop offset=".7" stop-color="#D38B1E"/><stop offset="1" stop-color="#7E4A08"/></radialGradient>'
      + '    <radialGradient id="f3dBulb" cx="38%" cy="32%" r="70%"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".5" stop-color="#FFE9A8"/><stop offset="1" stop-color="#FFB43A"/></radialGradient>'
      + '    <radialGradient id="f3dHubGrad" cx="35%" cy="28%" r="80%"><stop offset="0" stop-color="#FFE9A8"/><stop offset=".45" stop-color="#F0B63A"/><stop offset="1" stop-color="#8A4E0A"/></radialGradient>'
      + '    <pattern id="f3dPat" width="56" height="56" patternUnits="userSpaceOnUse" patternTransform="rotate(18)">'
      + '      <image href="img-1.jpeg" x="5" y="6" width="25" height="25" opacity=".42"/>'
      + '      <text x="34" y="22" font-size="7.5" font-weight="900" font-family="Arial, sans-serif" letter-spacing="1" fill="#FFE7A8" opacity=".42">BELIEF</text>'
      + '      <text x="34" y="33" font-size="6" font-weight="700" font-family="Arial, sans-serif" letter-spacing=".8" fill="#FFE7A8" opacity=".28">SPIN</text>'
      + '    </pattern>'
      + '    <clipPath id="f3dFaceClip"><circle cx="200" cy="200" r="178"/></clipPath>'
      + '    <clipPath id="f3dHubClip"><circle cx="200" cy="200" r="46"/></clipPath>'
      + '  </defs>'
      // static outer rim + bulbs
      + '  <circle cx="200" cy="200" r="197" fill="url(#f3dRimGrad)" stroke="#6E3A06" stroke-width="2"/>'
      + '  <circle cx="200" cy="200" r="180" fill="#3A060B"/>'
      + bulbs
      + '  <circle cx="200" cy="200" r="178" fill="#6E0C18" stroke="#FFE08A" stroke-width="2.5"/>'
      // rotating face: watermark + wedges + labels
      + '  <g id="f3dRotor" transform="rotate(' + (S.angle || 0) + ' 200 200)" clip-path="url(#f3dFaceClip)">'
      + '    <circle cx="200" cy="200" r="178" fill="#7A0E1C"/>'
      + '    <circle cx="200" cy="200" r="178" fill="url(#f3dPat)"/>'
      + '    <g id="f3dSegs">' + wedges + '</g>'
      + '    <g id="f3dLbls">' + labels + '</g>'
      + '    <circle cx="200" cy="200" r="177" fill="none" stroke="#FFD76A" stroke-width="2" opacity=".7"/>'
      + '  </g>'
      // static hub with BELIEF logo
      + '  <g id="f3dHub">'
      + '    <circle class="f3d-hubring" cx="200" cy="200" r="64" fill="none" stroke="#FFD76A" stroke-width="3"/>'
      + '    <circle cx="200" cy="200" r="60" fill="url(#f3dHubGrad)" stroke="#FFE9A8" stroke-width="3"/>'
      + '    <circle cx="200" cy="200" r="53" fill="#6E0C18" stroke="#B9781A" stroke-width="3"/>'
      + '    <image href="img-1.jpeg" x="154" y="154" width="92" height="92" preserveAspectRatio="xMidYMid slice" clip-path="url(#f3dHubClip)"/>'
      + '    <circle cx="200" cy="200" r="46" fill="none" stroke="#FFD76A" stroke-width="3"/>'
      + '  </g>'
      + '</svg>';
  }
  function miniWheelSvg() {
    var cols = ["#A8122A", "#FFE6D8"], paths = "";
    for (var i = 0; i < 8; i++) {
      var a0 = (-90 - 22.5 + i * 45) * Math.PI / 180, a1 = (-90 + 22.5 + i * 45) * Math.PI / 180;
      var x0 = 60 + Math.cos(a0) * 46, y0 = 60 + Math.sin(a0) * 46;
      var x1 = 60 + Math.cos(a1) * 46, y1 = 60 + Math.sin(a1) * 46;
      paths += '<path d="M60 60 L' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ' A46 46 0 0 1 ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' Z" fill="' + cols[i % 2] + '" stroke="#FFD76A" stroke-width="1.5"/>';
    }
    return '<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" fill="#FFD257" stroke="#FFF1B8" stroke-width="2"/>' + paths
      + '<circle cx="60" cy="60" r="15" fill="#7A0E1C" stroke="#FFD76A" stroke-width="3"/><image href="img-1.jpeg" x="48" y="48" width="24" height="24" preserveAspectRatio="xMidYMid slice"/></svg>';
  }
  function renderRotor() {
    var r = $("f3dRotor");
    if (r) r.setAttribute("transform", "rotate(" + (S.angle || 0) + " 200 200)");
  }

  /* ---------------- helpers ---------------- */
  function walletConnected() {
    try {
      var a = window.BeliefWallet && window.BeliefWallet.getAccount && window.BeliefWallet.getAccount();
      if (a) return true;
      var pill = document.getElementById("flWalletPill");
      if (pill && !pill.hidden && (pill.textContent || "").trim().length > 0) return true;
      var nb = document.getElementById("navWalletBtn");
      if (nb && /0x[0-9a-fA-F]{2,}/.test(nb.textContent || "")) return true;
    } catch (e) {}
    return false;
  }
  function gateNote(show) {
    ["f3dGate", "f3dGateW"].forEach(function (id) {
      var el = $(id);
      if (el) el.style.display = show ? "flex" : "none";
    });
  }
  function msg(t, c) {
    var m = $("f3dMsg");
    if (m) { m.className = "f3d-msg" + (c ? " " + c : ""); m.textContent = t || ""; }
  }
  function busy(b) {
    S.busy = !!b;
    var g = $("f3dGo");
    if (g) { g.disabled = !!b; g.classList.toggle("busy", !!b); }
    document.querySelectorAll(".f3d-mbtn, .f3d-step").forEach(function (x) { x.disabled = !!b; });
  }
  function paintBal() {
    var balTxt = snap("flAvailable");
    if (!balTxt || balTxt === "—" || balTxt === "-") balTxt = snap("flNet");
    var n = parseInt(String(balTxt || "0").replace(/[^\d.-]/g, ""), 10);
    if (!isFinite(n) || n < 0) n = 0;
    var balEl = $("f3dBal");
    if (balEl) balEl.textContent = n.toLocaleString("en-US");
    var ml = $("f3dModeLabel");
    if (ml) ml.textContent = S.mode === "nft" ? "NFT mode" : "Points mode";
  }
  function tickCountdown() {
    var el = $("f3dEnds"); if (!el) return;
    var now = new Date();
    var end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
    var s = Math.max(0, Math.floor((end - now) / 1000));
    var h = String(Math.floor(s / 3600)).padStart(2, "0");
    var m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    var sec = String(s % 60).padStart(2, "0");
    el.textContent = h + ":" + m + ":" + sec;
  }

  /* ---------------- mode ---------------- */
  function setMode(mode, silent) {
    if (S.busy) return;
    S.mode = mode === "nft" ? "nft" : "points";
    document.querySelectorAll(".f3d-mbtn").forEach(function (b) {
      var on = b.getAttribute("data-mode") === S.mode;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    var inner = $("f3dWheelInner");
    if (inner) inner.innerHTML = wheelSvg();
    S.segments = segmentsFor(S.mode);
    renderRotor();
    var pts = $("f3dPtsWrap"), nft = $("f3dNftWrap");
    if (pts) pts.style.display = S.mode === "points" ? "flex" : "none";
    if (nft) nft.classList.toggle("on", S.mode === "nft");
    paintBal();
    if (!silent) {
      if (S.mode === "points") msg("Set your wager and press SPIN — points only on the wheel.", "ok");
      else msg("Pick a BELIEF NFT and press SPIN — NFT artwork and points are on the wheel.", "ok");
      vibrate(6);
    }
  }

  /* ---------------- result reading (existing handlers) ---------------- */
  var PROGRESS_RE = /confirm|waiting|approving|pending|sending|processing|checking|loading|…|\.\.\./i;
  function readPoints() {
    var rEl = $("flResult");
    var rt = rEl ? (rEl.textContent || "").trim() : "";
    if (rt && rt !== S.prevPtsResult && !PROGRESS_RE.test(rt)) {
      S.prevPtsResult = rt;
      if (/won/i.test(rt)) return { outcome: "win", text: rt };
      if (/lost/i.test(rt)) return { outcome: "lose", text: rt };
      if (/didn.t go through/i.test(rt)) return { outcome: "error", text: rt };
    }
    var m = $("flPointsMsg"); if (!m) return null;
    var t = (m.textContent || "").trim();
    if (!t || t === S.prevPtsMsg) return null;
    S.prevPtsMsg = t;
    if (PROGRESS_RE.test(t) && !/won|lost/i.test(t)) return null;
    if (/won|win|doubled|\+\s*\d+\s*points?/i.test(t)) return { outcome: "win", text: t };
    if (/lost|lose|treasury/i.test(t)) return { outcome: "lose", text: t };
    return { outcome: "error", text: t };
  }
  function readNft() {
    var e = $("flNftResult"); if (!e) return null;
    var t = (e.textContent || "").trim();
    if (t && t !== S.prevNft && !/ready when you are|pick|choose/i.test(t) && !PROGRESS_RE.test(t)) {
      S.prevNft = t;
      var pm = /\+\s*(\d+)\s*points?/i.exec(t);
      if (pm) return { outcome: "+" + pm[1], text: t };
      if (e.classList.contains("lose") || /lost/i.test(t)) return { outcome: "lose", text: t };
      if (e.classList.contains("win") || /won/i.test(t)) return { outcome: "nft", text: t };
    }
    return null;
  }
  function nearestPts(v) {
    var best = PTS_VALUES[0], bestD = 1e9;
    for (var i = 0; i < PTS_VALUES.length; i++) {
      var d = Math.abs(PTS_VALUES[i] - v);
      if (d < bestD) { bestD = d; best = PTS_VALUES[i]; }
    }
    return best;
  }
  function classify(res) {
    var out = res.outcome, text = res.text || "";
    if (out === "lose") {
      var nftLoss = S.mode === "nft" || /NFT|#\d+/.test(text);
      return {
        kind: "lose",
        note: nftLoss ? "Your NFT went to the treasury. Better luck next spin." : "Your wager went to the treasury. Better luck next spin.",
        text: text
      };
    }
    if (out === "nft") {
      var m = /#(\d+)/.exec(text);
      var id = m ? m[1] : "";
      var art = id ? ((((parseInt(id, 10) - 1) % 8) + 8) % 8 + 1) : (1 + Math.floor(Math.random() * 8));
      var sent = /sent to your wallet/i.test(text);
      return {
        kind: "nft",
        art: art,
        tokenId: id,
        note: sent ? "Your Belief NFT was sent to your wallet in the same transaction." : "Payout pending — the team will send your Belief NFT from the treasury shortly.",
        text: text
      };
    }
    var amt = 0;
    if (/^\+\d+$/.test(out)) amt = parseInt(out.slice(1), 10);
    else {
      var m2 = /won\s*\+?\s*(\d+)\s*points?/i.exec(text) || /\+\s*(\d+)\s*points?/i.exec(text);
      amt = m2 ? parseInt(m2[1], 10) : 0;
    }
    if (!amt) {
      var av = $("flAmount");
      amt = Math.floor(Number(av && av.value) || 0) || 3;
    }
    return {
      kind: "pts",
      amt: amt,
      note: S.mode === "nft" ? "Points added to your balance — your NFT stayed in your wallet." : "Your wager was doubled and added to your points balance.",
      text: text
    };
  }
  function pickSegment(result) {
    var segs = S.segments || [];
    var cand = [], i;
    if (result.kind === "lose") {
      for (i = 0; i < segs.length; i++) if (segs[i].t === "lose") cand.push(i);
    } else if (result.kind === "nft") {
      for (i = 0; i < segs.length; i++) if (segs[i].t === "nft" && segs[i].art === result.art) cand.push(i);
      if (!cand.length) for (i = 0; i < segs.length; i++) if (segs[i].t === "nft") cand.push(i);
    } else {
      var want = nearestPts(result.amt);
      for (i = 0; i < segs.length; i++) if (segs[i].t === "pts" && segs[i].v === want) cand.push(i);
      if (!cand.length) for (i = 0; i < segs.length; i++) if (segs[i].t === "pts") cand.push(i);
    }
    if (!cand.length) { for (i = 0; i < segs.length; i++) if (segs[i].t === "pts") cand.push(i); }
    if (!cand.length) cand = [0];
    return cand[Math.floor(Math.random() * cand.length)];
  }

  /* ---------------- popup ---------------- */
  function hidePop() {
    var p = $("f3dPop");
    if (p) p.classList.remove("on");
    if (S.popTimer) { clearTimeout(S.popTimer); S.popTimer = 0; }
  }
  function hideHelp() { var p = $("f3dHelpPop"); if (p) p.classList.remove("on"); }
  function showPop(result) {
    var pop = $("f3dPop"), body = $("f3dPopBody");
    if (!pop || !body) return;
    var html = "";
    if (result.kind === "nft") {
      var art = result.art || 1;
      var name = result.tokenId ? "BELIEF #" + result.tokenId : "Belief NFT";
      html = '<div class="f3d-pop-badge">BELIEF COLLECTION</div>'
        + '<h3 class="f3d-pop-title">You won a Belief NFT!</h3>'
        + '<div class="f3d-pop-art"><img src="' + ART[art - 1] + '" alt="' + esc(name) + '"><span class="f3d-pop-artname">' + esc(name) + '</span></div>'
        + '<p class="f3d-pop-sub">' + esc(result.note || "") + '</p>';
    } else if (result.kind === "pts") {
      html = '<div class="f3d-pop-badge">POINTS WON</div>'
        + '<h3 class="f3d-pop-title">You won +' + result.amt + ' point' + (result.amt === 1 ? "" : "s") + '!</h3>'
        + '<div class="f3d-pop-pts"><span class="f3d-coinbig">B</span><b>+' + result.amt + '</b></div>'
        + '<p class="f3d-pop-sub">' + esc(result.note || "") + '</p>';
    } else {
      html = '<div class="f3d-pop-badge lose">NO LUCK</div>'
        + '<h3 class="f3d-pop-title">The wheel says… not this time</h3>'
        + '<div class="f3d-pop-lose">✕</div>'
        + '<p class="f3d-pop-sub">' + esc(result.note || "") + '</p>';
    }
    html += '<div class="f3d-pop-btns"><button type="button" class="f3d-pop-btn" id="f3dPopClose">Continue</button><button type="button" class="f3d-pop-btn ghost" id="f3dPopAgain">Spin again</button></div>';
    body.innerHTML = html;
    pop.classList.add("on");
    var close = $("f3dPopClose"), again = $("f3dPopAgain");
    if (close) close.addEventListener("click", hidePop);
    if (again) again.addEventListener("click", function () { hidePop(); start(); });
    if (result.kind === "lose") { sfx("lose"); vibrate(30); }
    else {
      sfx("win");
      if (result.kind === "nft") sfx("claim");
      vibrate([18, 35, 25]);
    }
  }

  /* ---------------- spin + landing ---------------- */
  function cancelAsync() {
    S.runToken++;
    if (S.spinRaf) { try { cancelAnimationFrame(S.spinRaf); } catch (e) {} S.spinRaf = 0; }
    if (S.poll) { clearInterval(S.poll); S.poll = 0; }
    if (S.landTimer) { clearTimeout(S.landTimer); S.landTimer = 0; }
    if (S.popTimer) { clearTimeout(S.popTimer); S.popTimer = 0; }
    if (S.hardTimer) { clearTimeout(S.hardTimer); S.hardTimer = 0; }
    S.landing = false;
    S.resolving = false;
  }
  function stopAll() {
    cancelAsync();
    busy(false);
    hidePop();
    hideHelp();
    S.result = null;
    S.resolving = false;
    S.landed = false;
  }
  function spinLoop(tok) {
    var last = performance.now();
    function tick() {
      if (tok !== S.runToken) return;
      if (S.landing) return;
      var now = performance.now();
      var dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      S.angle = (S.angle + S.speed * dt) % 360;
      renderRotor();
      if (now - (S.lastTick || 0) > 95) {
        S.lastTick = now;
        sfxTick();
      }
      S.spinRaf = requestAnimationFrame(tick);
    }
    S.spinRaf = requestAnimationFrame(tick);
  }
  function landOn(result, tok) {
    var segs = S.segments || [];
    var idx = pickSegment(result);
    var segMid = idx * SEG_DEG;
    var jitter = (Math.random() * 2 - 1) * (SEG_DEG * 0.26);
    var targetMod = ((-segMid + jitter) % 360 + 360) % 360;
    var cur = ((S.angle % 360) + 360) % 360;
    var delta = ((targetMod - cur) % 360 + 360) % 360;
    var turns = 4;
    var from = S.angle;
    var final = S.angle + turns * 360 + delta;
    var dur = S.landMs || DEFAULT_LAND_MS;
    var t0 = performance.now();
    S.landing = true;
    function step() {
      if (tok !== S.runToken) return;
      var p = Math.min(1, (performance.now() - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3.2);
      S.angle = from + (final - from) * e;
      renderRotor();
      if (p < 1) {
        S.spinRaf = requestAnimationFrame(step);
        return;
      }
      S.angle = ((final % 360) + 360) % 360;
      renderRotor();
      if (S.hardTimer) { clearTimeout(S.hardTimer); S.hardTimer = 0; }
      S.landing = false;
      S.resolving = false;
      S.landed = true;
      S.result = result;
      S.lastResult = result;
      S.landedSeg = idx;
      sfx("click"); sfxLand();
      vibrate(result.kind === "lose" ? 28 : [14, 26, 16]);
      busy(false);
      var amtEl = $("flAmount");
      if (amtEl && !amtEl.value) amtEl.value = "1";
      paintBal();
      S.popTimer = setTimeout(function () {
        S.popTimer = 0;
        if (tok !== S.runToken) return;
        showPop(result);
      }, 260);
    }
    S.spinRaf = requestAnimationFrame(step);
  }
  function beginLanding(res, tok) {
    if (tok !== S.runToken) return;
    if (S.resolving && S.landTimer) return;
    S.resolving = true;
    var result = classify(res);
    if (S.poll) { clearInterval(S.poll); S.poll = 0; }
    var wait = Math.max(0, (S.minSpinMs || DEFAULT_MIN_SPIN_MS) - (performance.now() - S.t0));
    if (S.landTimer) { clearTimeout(S.landTimer); S.landTimer = 0; }
    S.landTimer = setTimeout(function () {
      S.landTimer = 0;
      if (tok !== S.runToken) return;
      S.landing = true;
      landOn(result, tok);
    }, wait);
  }
  function failRun(text) {
    if (S.poll) { clearInterval(S.poll); S.poll = 0; }
    if (S.landTimer) { clearTimeout(S.landTimer); S.landTimer = 0; }
    if (S.hardTimer) { clearTimeout(S.hardTimer); S.hardTimer = 0; }
    if (S.popTimer) { clearTimeout(S.popTimer); S.popTimer = 0; }
    S.resolving = false;
    S.result = null;
    S.landing = false;
    msg(text || "Something went wrong — please try again.", "err");
    busy(false);
    var tok = S.runToken;
    var from = S.angle, final = S.angle + 360 + 140, t0 = performance.now(), dur = 1000;
    S.landing = true;
    function step() {
      if (tok !== S.runToken) return;
      var p = Math.min(1, (performance.now() - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      S.angle = from + (final - from) * e;
      renderRotor();
      if (p < 1) { S.spinRaf = requestAnimationFrame(step); }
      else { S.angle = ((final % 360) + 360) % 360; renderRotor(); S.landing = false; }
    }
    S.spinRaf = requestAnimationFrame(step);
  }
  function poll(tok) {
    if (tok !== S.runToken) { if (S.poll) { clearInterval(S.poll); S.poll = 0; } return; }
    if (S.result) return;
    var r = S.mode === "points" ? readPoints() : readNft();
    if (r) {
      if (r.outcome === "error") { failRun(r.text); return; }
      S.result = r;
      beginLanding(r, tok);
      return;
    }
    var errTxt = "";
    if (S.mode === "points") {
      var pm = snap("flPointsMsg");
      if (pm && /couldn|can't|cannot|error|failed|not enough|only have|available to flip|need|invalid|connect|enter|reject|must|first|minimum|maximum|hold on/i.test(pm)) errTxt = pm;
    } else {
      var nm = snap("flNftMsg");
      if (nm && nm !== S.prevNftMsg && !PROGRESS_RE.test(nm)) {
        S.prevNftMsg = nm;
        if (/pick|select|connect|wallet|approve|reject|denied|fail|error|not |can't|couldn|insufficient|no browser|disabled|hold on/i.test(nm)) errTxt = nm;
      }
    }
    if (errTxt) { failRun(errTxt); return; }
    if (!S.retried && S.mode === "points" && performance.now() - S.clickAt > 2200) {
      var pmNow = snap("flPointsMsg");
      if (!pmNow) {
        S.retried = true;
        try { var b2 = $("flPointsBtn"); if (b2) { if (b2.disabled) b2.disabled = false; b2.click(); } } catch (eR) {}
      }
    }
    if (performance.now() - S.t0 > (S.mode === "points" ? 25000 : 120000)) {
      failRun(S.mode === "points" ? "No response from the server — please try again." : "Still waiting for the transaction — check your wallet.");
    }
  }
  async function start() {
    if (S.busy) return;
    if (!walletConnected()) { msg("Connect your wallet to spin the wheel.", "err"); gateNote(true); return; }
    if (S.mode === "points") {
      var a = $("flAmount"), v = a ? parseInt(a.value, 10) : 0;
      if (!v || v < 1) { msg("Enter the points you want to wager.", "err"); return; }
      var avTxt = snap("flAvailable");
      if (avTxt && /^\d+(\.\d+)?$/.test(avTxt) && parseFloat(avTxt) <= 0) {
        msg("You have 0 points available to spin. Stake BELIEF NFTs to earn points.", "err");
        return;
      }
    }
    hidePop(); hideHelp();
    cancelAsync();
    S.result = null; S.lastResult = null; S.resolving = false; S.landed = false; S.landing = false;
    var tok = S.runToken;
    busy(true);
    try {
      var _pm = $("flPointsMsg"); if (_pm) _pm.textContent = "";
      var _nm = $("flNftMsg"); if (_nm) _nm.textContent = "";
      var _nr = $("flNftResult"); if (_nr) { _nr.textContent = ""; _nr.className = "flip-result"; }
      var _pr = $("flResult"); if (_pr) { _pr.textContent = "Flipping…"; _pr.className = "flip-result"; }
      var _ps = $("flResultSub"); if (_ps) _ps.textContent = "";
    } catch (e) {}
    S.prevNft = ""; S.prevNftMsg = ""; S.prevPtsMsg = ""; S.prevPtsResult = "";
    msg(S.mode === "points" ? "Rolling the wheel…" : "Rolling the wheel — confirm in your wallet…");
    vibrate(14);
    sfxSpinStart();
    S.lastTick = 0;
    S.retried = false;
    S.clickAt = performance.now();
    S.t0 = S.clickAt;
    // Hard safety watchdog: no spin can ever roll forever, even if the result
    // handler is ignored, slow, or returns the exact same text as the last spin.
    // Never cut off the result handler's own minimum spin window (2.6s in app.js).
    var hardMs = Math.max((S.minSpinMs || DEFAULT_MIN_SPIN_MS) + 1500, 4000);
    S.hardTimer = setTimeout(function () {
      S.hardTimer = 0;
      if (tok !== S.runToken) return;
      if (S.result) {
        if (S.landing || S.landed) return;
        if (S.landTimer) { clearTimeout(S.landTimer); S.landTimer = 0; }
        S.landing = true;
        landOn(S.result, tok);
        return;
      }
      failRun(S.mode === "points"
        ? "The spin took too long — no result came back. Please try again."
        : "Still waiting for the transaction — check your wallet or explorer, then try again.");
    }, hardMs);
    spinLoop(tok);
    var _amtEl = $("flAmount"), _amtVal = _amtEl ? _amtEl.value : "";
    try {
      if (typeof window.__flipOnShow === "function") {
        await Promise.race([window.__flipOnShow(), new Promise(function (r) { setTimeout(r, 350); })]);
      }
    } catch (e0) {}
    if (tok !== S.runToken) return;
    if (_amtEl && _amtEl.value !== _amtVal) _amtEl.value = _amtVal;
    var btn = S.mode === "points" ? $("flPointsBtn") : $("flNftBtn");
    if (!btn) { failRun("Connect your wallet to use NFT mode, or switch to Points."); return; }
    var accepted = false;
    try {
      if (btn.disabled) btn.disabled = false;
      btn.click();
      accepted = !!btn.disabled; // app.js sets busy + disables the button synchronously when it accepts
    } catch (e1) {}
    S.poll = setInterval(function () { poll(tok); }, 100);
    // If the existing handler ignored the click (e.g. previous flip still busy)
    // stop quickly with a clear message instead of rolling forever.
    setTimeout(function () {
      if (tok !== S.runToken || S.result || accepted) return;
      if (btn.disabled) return;
      var mNow = S.mode === "points" ? snap("flPointsMsg") : snap("flNftMsg");
      if (mNow) return;
      var rNow = S.mode === "points" ? snap("flResult") : snap("flNftResult");
      if (rNow && !PROGRESS_RE.test(rNow)) return;
      failRun(S.mode === "points"
        ? "Couldn’t start the spin — your previous flip may still be finishing. Try again in a moment."
        : "Couldn’t start the spin — confirm in your wallet and try again.");
    }, 600);
  }

  /* ---------------- wallet sync (disconnect / switch account) ---------------- */
  function initWalletSync() {
    if (window.__f3dWalletSync) return;
    window.__f3dWalletSync = true;
    var eth = window.ethereum;
    S.lastAcct = null;
    function acct() {
      try {
        if (eth && eth.request) return eth.request({ method: "eth_accounts" }).then(function (l) { return (l && l[0]) ? String(l[0]).toLowerCase() : ""; }).catch(function () { return ""; });
      } catch (e) {}
      return Promise.resolve("");
    }
    acct().then(function (a0) {
      S.lastAcct = a0;
      if (a0) { var pill = $("flWalletPill"); if (!pill || pill.hidden) { var c = $("flConnectBtn"); if (c && !c.hidden) { try { c.click(); } catch (e) {} } } }
    });
    function onAccounts(list) {
      var a1 = (list && list[0]) ? String(list[0]).toLowerCase() : "";
      if (S.lastAcct === null) { S.lastAcct = a1; return; }
      if (a1 === S.lastAcct) return;
      S.lastAcct = a1;
      if (S.busy) return;
      try { location.reload(); } catch (e) {}
    }
    try {
      if (eth && eth.on) { eth.on("accountsChanged", onAccounts); eth.on("disconnect", function () { onAccounts([]); }); }
      else if (eth && eth.addListener) { eth.addListener("accountsChanged", onAccounts); }
    } catch (e) {}
    window.addEventListener("focus", function () { acct().then(function (a1) { onAccounts(a1 ? [a1] : []); }); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) acct().then(function (a1) { onAccounts(a1 ? [a1] : []); }); });
  }

  function openDrawer() {
    try {
      var d = document.getElementById("navDrawer");
      if (!d) return;
      d.classList.add("open"); d.setAttribute("aria-hidden", "false");
      document.body.classList.add("drawer-open");
      var b = document.getElementById("navBurgerBtn");
      if (b) b.setAttribute("aria-expanded", "true");
    } catch (e) {}
  }

  /* ---------------- open / close / routing ---------------- */
  function onFlipRoute() {
    try {
      var seg = String(location.pathname || "/").replace(/^\/+|\/+$/g, "").toLowerCase();
      if (seg === "flip" || seg.indexOf("flip/") === 0) return true;
      if (/^flip(\/|$)/.test(String(location.hash || "").replace(/^#/, "").toLowerCase())) return true;
    } catch (e) {}
    return false;
  }
  function openGame(g, opts) {
    opts = opts || {};
    if (g && g !== "wheel") g = "wheel";
    if (!$("f3dGame")) build();
    var pick = $("f3dPick"), game = $("f3dGame");
    if (!pick || !game) return;
    if (S.game === "wheel" && game.classList.contains("on") && opts.fromRoute) return;
    S.game = "wheel";
    if (game.parentNode !== document.body) document.body.appendChild(game);
    pick.classList.add("f3d-hide");
    game.classList.add("on");
    document.body.classList.add("f3d-open");
    try { var w = $("f3d"); if (w) w.style.display = ""; } catch (e) {}
    if (!S.wasOpen) { hidePop(); hideHelp(); msg(""); }
    S.wasOpen = true;
    updateGate();
    setMode(S.mode, true);
    paintBal();
    refreshSoundBtn();
    try { if (typeof window.__flipOnShow === "function") window.__flipOnShow(); } catch (e) {}
    if (!opts.fromRoute && !opts.fromPop) {
      S.openedFromHub = true;
      try { if (typeof window.__flipSetUrl === "function") window.__flipSetUrl("wheel", false); } catch (e) {}
    } else {
      S.openedFromHub = false;
    }
  }
  function closeGame(noUrl) {
    stopAll();
    S.game = null;
    S.wasOpen = false;
    var game = $("f3dGame"), pick = $("f3dPick"), wrap = $("f3d");
    if (game) {
      game.classList.remove("on");
      if (wrap && game.parentNode !== wrap) wrap.appendChild(game);
    }
    if (pick) pick.classList.remove("f3d-hide");
    document.body.classList.remove("f3d-open");
    try { window.scrollTo(0, 0); } catch (e) {}
    msg("");
  }
  function backToHub() {
    if (S.busy) { msg("Hold on — your spin is resolving…", "ok"); return; }
    closeGame(true);
    try { if (typeof window.__flipSetUrl === "function") window.__flipSetUrl("", true); } catch (e) {}
  }
  function updateGate() {
    var ok = walletConnected();
    gateNote(!ok);
    if (ok) refreshSoundBtn();
  }

  /* ---------------- build ---------------- */
  function build() {
    var view = document.getElementById("view-flip");
    if (!view || document.getElementById("f3d")) return;
    injectCSS();
    var wrap = document.createElement("div");
    wrap.id = "f3d";
    wrap.innerHTML = ''
      + '<div class="f3d-panel" id="f3dPick">'
      + '  <div class="f3d-head"><div class="f3d-brand"><i><img src="img-1.jpeg" alt="BELIEF"></i><span>BELIEF <em>NFT</em></span></div><a class="f3d-x" href="/" aria-label="Close games">✕</a></div>'
      + '  <div class="f3d-title"><h3>BELIEF <em>Fortune Spin</em></h3><p>One wheel, two ways to play. <b>Points</b> mode spins for points only. <b>NFT</b> mode adds Belief NFT artwork to the wheel.</p></div>'
      + '  <div class="f3d-gate" id="f3dGate"><span>Connect your wallet to spin the wheel</span><button type="button" id="f3dGateBtn">Connect Wallet</button></div>'
      + '  <div class="f3d-wallet" id="f3dWalletSlot"></div>'
      + '  <div class="f3d-cards f3d-cards-single">'
      + '    <button class="f3d-card" type="button" data-game="wheel">'
      + '      <span class="f3d-tag">FORTUNE SPIN</span>'
      + '      <div class="f3d-ico">' + miniWheelSvg() + '</div>'
      + '      <div class="f3d-cbody"><h4>Fortune Spin Wheel</h4><p>Spin the BELIEF wheel for +3 to +15 points, a Belief NFT from the vault, or lose to the treasury. Switch between Points and NFT mode inside.</p><span class="f3d-play">Play <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span></div>'
      + '    </button>'
      + '  </div>'
      + '  <div class="f3d-prizes"><span class="f3d-prizes-t">What you can win</span>'
      + '    <span class="f3d-pz nft">Belief NFT <small>NFT mode — from the vault</small></span>'
      + '    <span class="f3d-pz">+3 pts</span><span class="f3d-pz">+6 pts</span><span class="f3d-pz">+9 pts</span><span class="f3d-pz">+12 pts</span><span class="f3d-pz">+15 pts</span>'
      + '    <span class="f3d-pz lose">Lose <small>to the treasury</small></span>'
      + '  </div>'
      + '  <div class="f3d-history" id="f3dHistorySlot"><h5>Recent spins</h5></div>'
      + '</div>'
      + '<div class="f3d-game" id="f3dGame">'
      + '  <div class="f3d-deco" aria-hidden="true"><div class="f3d-marks"></div><div class="f3d-rays"></div><div class="f3d-sparks" id="f3dSparks"></div></div>'
      + '  <div class="f3d-shell">'
      + '    <div class="f3d-top">'
      + '      <button class="f3d-round" type="button" id="f3dBack" aria-label="Back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button>'
      + '      <div class="f3d-brandmid"><div class="f3d-script"><img src="img-1.jpeg" alt=""><span>BELIEF</span></div><div class="f3d-h1">Fortune Spin</div><div class="f3d-ends">Ends in <b id="f3dEnds">23:59:59</b></div></div>'
      + '      <div class="f3d-topbtns"><button class="f3d-round" type="button" id="f3dSound" aria-label="Sound" title="Sound on">♪</button><button class="f3d-round" type="button" id="f3dHelp" aria-label="Help" title="How it works">?</button></div>'
      + '    </div>'
      + '    <div class="f3d-balstrip">'
      + '      <div class="f3d-balleft"><span class="f3d-coin"><b>B</b></span><b class="f3d-balnum" id="f3dBal">0</b><span class="f3d-balunit">pts</span></div>'
      + '      <div class="f3d-balright"><span class="f3d-modechip" id="f3dModeLabel">Points mode</span><span>Spins left: <b>∞</b></span></div>'
      + '    </div>'
      + '    <div class="f3d-modes" role="tablist" aria-label="Prize mode">'
      + '      <button class="f3d-mbtn on" type="button" role="tab" data-mode="points"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/></svg>Points</button>'
      + '      <button class="f3d-mbtn" type="button" role="tab" data-mode="nft"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 15l4-4 4 4 3-3 5 5"/></svg>NFT</button>'
      + '    </div>'
      + '    <div class="f3d-gate f3d-gate-w" id="f3dGateW"><span>Connect your wallet to spin</span><button type="button" id="f3dGateBtnW">Connect Wallet</button></div>'
      + '    <div class="f3d-wheelwrap">'
      + '      <div class="f3d-wheel" id="f3dWheel">'
      + '        <div class="f3d-wheel-glow" aria-hidden="true"></div>'
      + '        <div class="f3d-wheel-inner" id="f3dWheelInner"></div>'
      + '        <div class="f3d-pointer" aria-hidden="true"><svg viewBox="0 0 60 84"><defs><linearGradient id="f3dPtr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE9A8"/><stop offset=".5" stop-color="#F0B63A"/><stop offset="1" stop-color="#8A4E0A"/></linearGradient></defs><path d="M30 81 C15 60 6 45 6 29 A24 24 0 1 1 54 29 C54 45 45 60 30 81Z" fill="#A8122A" stroke="url(#f3dPtr)" stroke-width="5"/><circle cx="30" cy="29" r="10" fill="url(#f3dPtr)" stroke="#FFF3C4" stroke-width="2.5"/></svg></div>'
      + '      </div>'
      + '    </div>'
      + '    <div class="f3d-actions">'
      + '      <div class="f3d-wagerrow" id="f3dPtsWrap"><span class="f3d-wagerlbl">Wager</span><button class="f3d-step" type="button" id="f3dMinus" aria-label="Decrease wager">−</button><span id="f3dAmountSlot"></span><button class="f3d-step" type="button" id="f3dPlus" aria-label="Increase wager">+</button><span class="f3d-ptsunit">pts</span></div>'
      + '      <div class="f3d-nftrow" id="f3dNftWrap"></div>'
      + '      <button class="f3d-spinbtn" type="button" id="f3dGo"><span>SPIN</span></button>'
      + '    </div>'
      + '    <div class="f3d-msg" id="f3dMsg"></div>'
      + '    <div class="f3d-foot"><span>Spins left: <b>∞</b></span><span>Spins are free — results are final.</span></div>'
      + '  </div>'
      + '  <div class="f3d-pop" id="f3dPop" role="dialog" aria-modal="true"><div class="f3d-pop-card" id="f3dPopCard"><div id="f3dPopBody"></div></div></div>'
      + '  <div class="f3d-pop" id="f3dHelpPop" role="dialog" aria-modal="true"><div class="f3d-pop-card f3d-help-card">'
      + '    <div class="f3d-pop-badge">HOW IT WORKS</div><h3 class="f3d-pop-title">Fortune Spin</h3>'
      + '    <ul class="f3d-helplist">'
      + '      <li><b>Points mode</b> — the wheel shows only points (+3, +6, +9, +12, +15) and Lose. Set your wager and press SPIN.</li>'
      + '      <li><b>NFT mode</b> — the wheel adds Belief NFT artwork from the collection. Pick a BELIEF NFT to wager; the vault can pay points, an NFT, or take it to the treasury.</li>'
      + '      <li><b>Same vault, same odds.</b> Every spin goes through the existing BELIEF points / FlipVault flow — nothing changes the on-chain odds.</li>'
      + '      <li><b>10-second roll</b> — the wheel rolls for at least 10 seconds and keeps rolling until the result is confirmed, then slows down and lands on the matching (or nearest) prize.</li>'
      + '    </ul>'
      + '    <div class="f3d-pop-btns"><button type="button" class="f3d-pop-btn" id="f3dHelpClose">Got it</button></div>'
      + '  </div></div>'
      + '</div>';

    var host = document.getElementById("flipGamesHost");
    if (host) { host.innerHTML = ""; host.appendChild(wrap); } else view.appendChild(wrap);
    var sparkHost = $("f3dSparks");
    if (sparkHost) {
      var sp = "";
      for (var si = 0; si < 18; si++) {
        var sx = (si * 37 + 11) % 100, sy = (si * 53 + 7) % 100, sd = ((si * 7) % 34) / 10, ss = 2 + ((si * 13) % 4);
        sp += '<i class="f3d-spark" style="left:' + sx + '%;top:' + sy + '%;width:' + ss + 'px;height:' + ss + 'px;animation-delay:' + sd + 's;animation-duration:' + (2.8 + ((si * 5) % 18) / 10) + 's"></i>';
      }
      sparkHost.innerHTML = sp;
    }

    // Move the live reward-flow nodes into the new layout (listeners stay attached).
    var wslot = $("f3dWalletSlot");
    if (wslot) {
      var wbox = document.createElement("div");
      wbox.className = "fl-wallet";
      [".wallet-row", "#flWalletMsg", "#flWalletWarn", ".stat-strip"].forEach(function (sel) {
        var el = view.querySelector(sel);
        if (el) { el.removeAttribute("style"); wbox.appendChild(el); }
      });
      wslot.appendChild(wbox);
    }
    var hist = $("flHistory");
    var hslot = $("f3dHistorySlot");
    if (hist && hslot) { hist.removeAttribute("style"); hslot.appendChild(hist); }
    var owned = $("flOwnedList"), ownedCount = $("flOwnedCount"), nftWrap = $("f3dNftWrap");
    if (owned && nftWrap) { owned.removeAttribute("style"); nftWrap.appendChild(owned); }
    if (ownedCount && nftWrap) { ownedCount.removeAttribute("style"); nftWrap.appendChild(ownedCount); }
    var realAmt = $("flAmount"), amtSlot = $("f3dAmountSlot");
    if (realAmt && amtSlot) {
      realAmt.type = "number"; realAmt.min = "1"; realAmt.step = "1"; realAmt.inputMode = "numeric";
      realAmt.className = ""; realAmt.removeAttribute("style");
      realAmt.setAttribute("aria-label", "Wager");
      if (!realAmt.value || parseInt(realAmt.value, 10) > 1) realAmt.value = "1";
      amtSlot.replaceWith(realAmt);
      realAmt.addEventListener("blur", function () {
        var n = parseInt(realAmt.value, 10);
        if (!isFinite(n) || n < 1) realAmt.value = "1";
      });
    }

    // Hide the legacy flip UI + page header; only the single wheel hub stays visible.
    Array.prototype.slice.call(view.children).forEach(function (c) {
      if (c !== wrap && !c.contains(wrap)) c.style.display = "none";
    });
    var legacy = $("flipLegacy"); if (legacy) legacy.hidden = true;
    ["flCoinWrap", "flNftCoinWrap", "flPtsOdds", "flPointsBtn", "flNftBtn", "flResult", "flResultSub", "flNftResult", "flNftResultSub", "flNftMsg", "flPointsMsg", "flTreasuryHint", "flNftHeading", "flCollections"].forEach(function (id) {
      var e = $(id); if (e) e.classList.add("f3d-hide");
    });

    // Events
    $("f3dBack").addEventListener("click", backToHub);
    $("f3dSound").addEventListener("click", function () {
      if (window.BeliefSound && typeof window.BeliefSound.toggle === "function") {
        try { window.BeliefSound.toggle(); } catch (e) {}
      } else {
        S.sound = !S.sound;
      }
      refreshSoundBtn();
    });
    $("f3dHelp").addEventListener("click", function () { var p = $("f3dHelpPop"); if (p) p.classList.toggle("on"); });
    $("f3dHelpClose").addEventListener("click", hideHelp);
    $("f3dHelpPop").addEventListener("click", function (e) { if (e.target === this) hideHelp(); });
    $("f3dPop").addEventListener("click", function (e) { if (e.target === this) hidePop(); });
    document.querySelectorAll(".f3d-mbtn").forEach(function (b) {
      b.addEventListener("click", function () { if (S.busy) return; setMode(b.getAttribute("data-mode")); });
    });
    $("f3dGo").addEventListener("click", start);
    ["f3dGateBtn", "f3dGateBtnW"].forEach(function (id) {
      var b = $(id);
      if (b) b.addEventListener("click", function () { var c = $("flConnectBtn"); if (c) c.click(); });
    });
    $("f3dMinus").addEventListener("click", function () {
      var a = $("flAmount"); if (!a) return;
      var cur = parseInt(a.value, 10); if (!isFinite(cur)) cur = 1;
      a.value = String(Math.max(1, cur - 1));
      a.dispatchEvent(new Event("input", { bubbles: true }));
    });
    $("f3dPlus").addEventListener("click", function () {
      var a = $("flAmount"); if (!a) return;
      var cur = parseInt(a.value, 10); if (!isFinite(cur) || cur < 0) cur = 0;
      var next = cur + 1;
      var av = snap("flAvailable");
      if (/^\d+(\.\d+)?$/.test(av)) {
        var max = Math.floor(parseFloat(av));
        if (max > 0 && next > max) next = max;
      }
      a.value = String(next);
      a.dispatchEvent(new Event("input", { bubbles: true }));
    });
    wrap.querySelectorAll("[data-game]").forEach(function (b) {
      b.addEventListener("click", function () { openGame("wheel"); });
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !S.game) return;
      var hp = $("f3dHelpPop");
      if (hp && hp.classList.contains("on")) { hideHelp(); return; }
      var pp = $("f3dPop");
      if (pp && pp.classList.contains("on")) { hidePop(); return; }
      backToHub();
    });

    buildCountdown();
    initWalletSync();

    // Balance / gate / sound sync
    try {
      ["flAvailable", "flEarned", "flNet"].forEach(function (id) {
        var el = $(id);
        if (el) new MutationObserver(paintBal).observe(el, { childList: true, characterData: true, subtree: true });
      });
      var _pill = $("flWalletPill");
      if (_pill) new MutationObserver(updateGate).observe(_pill, { attributes: true, attributeFilter: ["hidden"], childList: true, characterData: true, subtree: true });
      var _btn = $("flConnectBtn");
      if (_btn) new MutationObserver(updateGate).observe(_btn, { attributes: true, attributeFilter: ["hidden", "style", "disabled"], childList: true, subtree: true });
    } catch (e) {}
    setInterval(function () { paintBal(); updateGate(); }, 1200);

    // Suppress the site-wide result popup while the wheel overlay is open:
    // the wheel shows its own BELIEF result card instead.
    try {
      if (window.BeliefPopup && !window.__f3dPopupWrapped) {
        window.__f3dPopupWrapped = true;
        var origShow = window.BeliefPopup.show;
        window.BeliefPopup.show = function (opts) {
          if (document.body.classList.contains("f3d-open")) {
            try { if (window.BeliefPopup.hide) window.BeliefPopup.hide(); } catch (e) {}
            return;
          }
          return origShow ? origShow.call(window.BeliefPopup, opts) : undefined;
        };
      }
    } catch (e) {}

    setMode(S.mode, true);
    paintBal();
    updateGate();
    refreshSoundBtn();

    window.__beliefFlip3D = {
      open: openGame,
      back: backToHub,
      close: backToHub,
      spin: start,
      setMode: setMode,
      setTiming: function (minMs, landMs) {
        if (minMs != null) S.minSpinMs = Math.max(0, Number(minMs) || 0);
        if (landMs != null) S.landMs = Math.max(0, Number(landMs) || 0);
      },
      state: function () {
        return {
          game: S.game, mode: S.mode, busy: S.busy, angle: S.angle, landed: S.landed,
          resolving: S.resolving, landing: S.landing, result: S.lastResult,
          minSpinMs: S.minSpinMs, landMs: S.landMs,
          segments: S.segments.map(function (s) { return { t: s.t, v: s.v, art: s.art }; }),
          popupOpen: !!($("f3dPop") && $("f3dPop").classList.contains("on"))
        };
      }
    };
    window.__flipSetUrl = function (game, replace) {
      try { if (typeof window.__flipSetGameUrl === "function") window.__flipSetGameUrl(game, replace); } catch (e) {}
    };
    window.__flipOpenFromRoute = function () {
      try {
        if (!onFlipRoute()) { if (S.game) closeGame(true); return false; }
        var g = (typeof window.__flipGameFromLocation === "function") ? window.__flipGameFromLocation() : "";
        if (g) { openGame("wheel", { fromRoute: true }); return true; }
        if (S.game) closeGame(true);
      } catch (e) {}
      return false;
    };
    window.__flipSyncRoute = function () {
      try {
        if (!onFlipRoute()) { if (S.game) closeGame(true); return; }
        var g = (typeof window.__flipGameFromLocation === "function") ? window.__flipGameFromLocation() : "";
        if (g) openGame("wheel", { fromRoute: true, fromPop: true });
        else if (S.game) closeGame(true);
      } catch (e) {}
    };
  }

  function buildCountdown() {
    tickCountdown();
    if (!S.countdownIv) S.countdownIv = setInterval(tickCountdown, 1000);
  }
  function initRouteOpen() {
    try {
      if (onFlipRoute() || (typeof window.__flipGameFromLocation === "function" && window.__flipGameFromLocation())) {
        if (window.__flipOpenFromRoute) window.__flipOpenFromRoute();
      }
    } catch (e) {}
  }

  document.addEventListener("DOMContentLoaded", function () { build(); initRouteOpen(); });
  if (document.readyState !== "loading") { build(); initRouteOpen(); }
})();
