import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ---------------------------------------------------------
// State
// ---------------------------------------------------------
const state = {
  code: null,
  role: null,          // 'host' | 'guest'
  peerId: crypto.randomUUID().slice(0, 8),
  peerOnline: false,
  layout: "strip",
  filter: "none",
  channel: null,
  stream: null,
  myShots: [],          // dataURLs (mirrored), length 4
  peerShots: [],         // dataURLs received from partner
  peerName: "Pasangan",
};

const FILTER_CSS = {
  none: "none",
  pastel: "saturate(1.35) brightness(1.08) contrast(0.95) hue-rotate(-6deg)",
  vintage: "sepia(0.45) saturate(1.2) contrast(1.05) brightness(0.95)",
  bw: "grayscale(1) contrast(1.12)",
  glow: "brightness(1.18) saturate(1.1) contrast(0.92)",
  pop: "saturate(1.7) contrast(1.18) brightness(1.05)",
};

// ---------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------
const $ = (id) => document.getElementById(id);
const screens = ["home", "room", "booth", "result"];
function showScreen(name) {
  screens.forEach((s) => $(`screen-${s}`).classList.toggle("hidden", s !== name));
}
function showError(msg) {
  const el = $("error-banner");
  el.textContent = msg;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 4500);
}
function genCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no confusing chars
  let c = "";
  for (let i = 0; i < 5; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

// ---------------------------------------------------------
// HOME: create / join
// ---------------------------------------------------------
$("btn-create").addEventListener("click", async () => {
  const code = genCode();
  const { error } = await supabase.from("sessions").insert({
    code, layout: "strip", filter: "none", status: "waiting",
  });
  if (error) {
    showError("Gagal membuat sesi. Cek koneksi Supabase kamu.");
    console.error(error);
    return;
  }
  state.role = "host";
  enterRoom(code);
});

$("btn-join").addEventListener("click", async () => {
  const raw = $("input-join-code").value.trim().toUpperCase();
  if (raw.length < 4) { showError("Masukkan kode sesi yang valid ya."); return; }
  const { data, error } = await supabase.from("sessions").select("*").eq("code", raw).single();
  if (error || !data) { showError("Kode sesi tidak ditemukan."); return; }
  state.role = "guest";
  state.layout = data.layout;
  state.filter = data.filter;
  enterRoom(raw);
});

$("input-join-code").addEventListener("input", (e) => {
  e.target.value = e.target.value.toUpperCase();
});

// ---------------------------------------------------------
// ROOM: presence + waiting + setup
// ---------------------------------------------------------
function enterRoom(code) {
  state.code = code;
  $("room-code-display").textContent = code;
  showScreen("room");
  setupChannel(code);
}

function setupChannel(code) {
  const channel = supabase.channel(`room-${code}`, {
    config: { presence: { key: state.peerId } },
  });
  state.channel = channel;

  channel.on("presence", { event: "sync" }, () => {
    const presState = channel.presenceState();
    const ids = Object.keys(presState);
    const otherOnline = ids.some((id) => id !== state.peerId);
    setPeerOnline(otherOnline);
  });

  channel.on("broadcast", { event: "go" }, ({ payload }) => {
    if (payload.peerId === state.peerId) return;
    beginCountdownSequence();
  });

  channel.on("broadcast", { event: "photo" }, ({ payload }) => {
    if (payload.peerId === state.peerId) return;
    state.peerShots[payload.index] = payload.dataUrl;
    updatePeerPip();
    maybeFinish();
  });

  channel.on("postgres_changes",
    { event: "UPDATE", schema: "public", table: "sessions", filter: `code=eq.${code}` },
    (payload) => {
      const row = payload.new;
      state.layout = row.layout;
      state.filter = row.filter;
      syncChipSelection();
      if (row.status === "ready" && state.role === "guest") {
        revealSetupBlock(false);
      }
    }
  );

  channel.subscribe(async (status) => {
    if (status === "SUBSCRIBED") {
      await channel.track({ peerId: state.peerId, role: state.role, online_at: Date.now() });
    }
  });
}

function setPeerOnline(online) {
  state.peerOnline = online;
  const dot = document.querySelector("#peer-status .dot");
  $("peer-status").classList.toggle("online", online);
  dot.textContent = online ? "🙂" : "⏳";
  $("waiting-text").classList.toggle("hidden", online);
  revealSetupBlock(online);
}

function revealSetupBlock(online) {
  const block = $("setup-block");
  if (online) {
    block.classList.remove("hidden");
    syncChipSelection();
  } else {
    block.classList.add("hidden");
  }
}

function syncChipSelection() {
  document.querySelectorAll("#layout-chips .chip").forEach((c) =>
    c.classList.toggle("selected", c.dataset.layout === state.layout));
  document.querySelectorAll("#filter-chips .chip").forEach((c) =>
    c.classList.toggle("selected", c.dataset.filter === state.filter));
}

document.querySelectorAll("#layout-chips .chip").forEach((chip) => {
  chip.addEventListener("click", async () => {
    if (state.role !== "host") return;
    state.layout = chip.dataset.layout;
    syncChipSelection();
    await supabase.from("sessions").update({ layout: state.layout }).eq("code", state.code);
  });
});
document.querySelectorAll("#filter-chips .chip").forEach((chip) => {
  chip.addEventListener("click", async () => {
    if (state.role !== "host") return;
    state.filter = chip.dataset.filter;
    syncChipSelection();
    await supabase.from("sessions").update({ filter: state.filter }).eq("code", state.code);
  });
});

$("btn-leave-room").addEventListener("click", () => {
  cleanupChannel();
  showScreen("home");
});

$("btn-start-session").addEventListener("click", async () => {
  if (!state.peerOnline) { showError("Tunggu pasanganmu gabung dulu ya."); return; }
  await supabase.from("sessions").update({ status: "countdown" }).eq("code", state.code);
  state.channel.send({ type: "broadcast", event: "go", payload: { peerId: state.peerId } });
  beginCountdownSequence();
});

// ---------------------------------------------------------
// BOOTH: camera + synced capture
// ---------------------------------------------------------
async function beginCountdownSequence() {
  showScreen("booth");
  $("peer-pip").textContent = "Menunggu foto pasangan…";
  state.myShots = [];
  state.peerShots = [];
  updateShotPips();

  try {
    state.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
  } catch (err) {
    showError("Tidak bisa mengakses kamera. Izinkan akses kamera di browser.");
    return;
  }
  const video = $("video");
  video.srcObject = state.stream;
  video.style.filter = FILTER_CSS[state.filter];

  for (let i = 0; i < 4; i++) {
    $("booth-status").textContent = i === 0 ? "Bersiap-siap ya~" : `Pose ke-${i + 1} dari 4 😊`;
    await runCountdown(3);
    await capture(i);
    if (i < 3) await sleep(900);
  }

  $("booth-status").textContent = "Selesai! Menunggu foto pasangan…";
  stopCamera();
  maybeFinish();
}

function runCountdown(n) {
  return new Promise((resolve) => {
    const overlay = $("countdown-overlay");
    const numEl = $("countdown-number");
    overlay.classList.remove("hidden");
    let cur = n;
    numEl.textContent = cur;
    numEl.style.animation = "none";
    void numEl.offsetWidth;
    numEl.style.animation = "";
    const iv = setInterval(() => {
      cur -= 1;
      if (cur <= 0) {
        clearInterval(iv);
        overlay.classList.add("hidden");
        resolve();
      } else {
        numEl.textContent = cur;
        numEl.style.animation = "none";
        void numEl.offsetWidth;
        numEl.style.animation = "";
      }
    }, 800);
  });
}

async function capture(index) {
  const video = $("video");
  const canvas = $("canvas");
  const w = 480, h = 360;
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.translate(w, 0);
  ctx.scale(-1, 1); // mirror to match preview
  ctx.drawImage(video, 0, 0, w, h);
  ctx.restore();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);

  state.myShots[index] = dataUrl;
  updateShotPips(index);

  const flash = $("flash");
  flash.classList.remove("go");
  void flash.offsetWidth;
  flash.classList.add("go");

  state.channel.send({
    type: "broadcast", event: "photo",
    payload: { peerId: state.peerId, index, dataUrl },
  });
}

function updateShotPips(activeIndex) {
  document.querySelectorAll("#shot-indicator .pip").forEach((pip, i) => {
    pip.classList.toggle("done", !!state.myShots[i]);
    pip.classList.toggle("active", i === activeIndex);
  });
}

function updatePeerPip() {
  const count = state.peerShots.filter(Boolean).length;
  $("peer-pip").textContent = count >= 4 ? "Foto pasangan diterima ✓" : `Pasangan: ${count}/4 foto`;
}

function stopCamera() {
  if (state.stream) {
    state.stream.getTracks().forEach((t) => t.stop());
    state.stream = null;
  }
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function maybeFinish() {
  const mine = state.myShots.filter(Boolean).length;
  const theirs = state.peerShots.filter(Boolean).length;
  if (mine >= 4 && theirs >= 4) {
    await composeResult();
    if (state.role === "host") {
      await supabase.from("sessions").update({ status: "done" }).eq("code", state.code);
    }
    showScreen("result");
  }
}

// ---------------------------------------------------------
// RESULT: compose final image
// ---------------------------------------------------------
function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.src = src;
  });
}

async function buildDuoFrame(myUrl, peerUrl, size) {
  const [leftUrl, rightUrl] = state.role === "host" ? [myUrl, peerUrl] : [peerUrl, myUrl];
  const [leftImg, rightImg] = await Promise.all([loadImage(leftUrl), loadImage(rightUrl)]);

  const c = document.createElement("canvas");
  c.width = size.w; c.height = size.h;
  const ctx = c.getContext("2d");
  ctx.filter = FILTER_CSS[state.filter];

  const half = size.w / 2;
  drawCover(ctx, leftImg, 0, 0, half, size.h);
  drawCover(ctx, rightImg, half, 0, half, size.h);

  ctx.filter = "none";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(half - 2, 0, 4, size.h);

  return c;
}

function drawCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height, tr = w / h;
  let sw = img.width, sh = img.height, sx = 0, sy = 0;
  if (ir > tr) { sw = img.height * tr; sx = (img.width - sw) / 2; }
  else { sh = img.width / tr; sy = (img.height - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

async function composeResult() {
  const duoSize = { w: 480, h: 240 };
  const frames = [];
  for (let i = 0; i < 4; i++) {
    frames.push(await buildDuoFrame(state.myShots[i], state.peerShots[i], duoSize));
  }

  const out = $("result-canvas");
  const ctx = out.getContext("2d");
  const pad = 24, gap = 16, frameW = duoSize.w * 0.62, frameH = duoSize.h * 0.62;

  if (state.layout === "strip") {
    out.width = frameW + pad * 2;
    out.height = pad + (frameH + gap) * 4 + 70;
    ctx.fillStyle = "#FFF3EC"; ctx.fillRect(0, 0, out.width, out.height);
    frames.forEach((f, i) => {
      const y = pad + i * (frameH + gap);
      roundRectPath(ctx, pad, y, frameW, frameH, 10);
      ctx.save(); ctx.clip();
      ctx.drawImage(f, pad, y, frameW, frameH);
      ctx.restore();
      ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 4; roundRectPath(ctx, pad, y, frameW, frameH, 10); ctx.stroke();
    });
    drawFooter(ctx, out.width, out.height - 46);
  } else if (state.layout === "grid") {
    out.width = (frameW + gap) * 2 + pad * 2 - gap;
    out.height = (frameH + gap) * 2 + pad * 2 - gap + 50;
    ctx.fillStyle = "#FFF3EC"; ctx.fillRect(0, 0, out.width, out.height);
    frames.forEach((f, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const x = pad + col * (frameW + gap);
      const y = pad + row * (frameH + gap);
      roundRectPath(ctx, x, y, frameW, frameH, 10);
      ctx.save(); ctx.clip();
      ctx.drawImage(f, x, y, frameW, frameH);
      ctx.restore();
      ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 4; roundRectPath(ctx, x, y, frameW, frameH, 10); ctx.stroke();
    });
    drawFooter(ctx, out.width, out.height - 34);
  } else {
    const bigW = duoSize.w, bigH = duoSize.h;
    out.width = bigW + pad * 2;
    out.height = bigH + pad * 2 + 50;
    ctx.fillStyle = "#FFF3EC"; ctx.fillRect(0, 0, out.width, out.height);
    roundRectPath(ctx, pad, pad, bigW, bigH, 14);
    ctx.save(); ctx.clip();
    ctx.drawImage(frames[0], pad, pad, bigW, bigH);
    ctx.restore();
    ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 5; roundRectPath(ctx, pad, pad, bigW, bigH, 14); ctx.stroke();
    drawFooter(ctx, out.width, out.height - 30);
  }
}

function drawFooter(ctx, fullWidth, y) {
  ctx.fillStyle = "#FF6B9D";
  ctx.font = "700 18px 'Baloo 2', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("✨ Luminae Photobooth ✨", fullWidth / 2, y);
  ctx.fillStyle = "#7A5C76";
  ctx.font = "500 11px 'Quicksand', sans-serif";
  ctx.fillText(new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }), fullWidth / 2, y + 18);
}

$("btn-download").addEventListener("click", () => {
  const out = $("result-canvas");
  const link = document.createElement("a");
  link.download = `luminae-photobooth-${state.code}.png`;
  link.href = out.toDataURL("image/png");
  link.click();
});

$("btn-restart").addEventListener("click", () => {
  cleanupChannel();
  state.myShots = []; state.peerShots = [];
  $("input-join-code").value = "";
  showScreen("home");
});

function cleanupChannel() {
  if (state.channel) {
    supabase.removeChannel(state.channel);
    state.channel = null;
  }
  stopCamera();
}

window.addEventListener("beforeunload", () => { stopCamera(); });
