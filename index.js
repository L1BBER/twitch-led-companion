// index.js (CommonJS)
const path = require("path");
const fs = require("fs");
const http = require("http");

const express = require("express");
const { WebSocketServer } = require("ws");
const tmi = require("tmi.js");

// ✅ керування Arduino LED з цього ж Node.js процесу
// Постав залежність: npm i serialport
const { SerialPort } = require("serialport");

const fetch = global.fetch || require("node-fetch");

// ================= LED (Arduino) =================
// Public release: integrations are opt-in; demo never opens hardware or networks.
const DEMO_MODE = process.env.DEMO_MODE === "1";
const TWITCH_ENABLED = !DEMO_MODE && process.env.TWITCH_ENABLED === "1";
const demoLedHistory = [];
const { isTrustedRequest } = require("./public/safe-ui.js");
// Вкажи COM порт тут або через ENV: LED_PORT=COM5
const LED_ENABLED = DEMO_MODE || process.env.LED_ENABLED === "1";
const LED_PORT = process.env.LED_PORT || "COM5";
const LED_BAUD = Number(process.env.LED_BAUD || 115200);

let lastDonateKey = "";
const startedAt = Date.now();

let ledPort = null;
let ledReady = false;
const ledQueue = [];
let ledLastSent = 0;
const LED_MIN_INTERVAL_MS = 80; // анти-спам у COM

function initLedPort() {
  if (!LED_ENABLED || DEMO_MODE) return;

  try {
    ledPort = new SerialPort({
      path: LED_PORT,
      baudRate: LED_BAUD,
      autoOpen: false,
    });

    ledPort.on("error", (e) => {
      console.log("LED Serial error:", e?.message || e);
      ledReady = false;
    });

    ledPort.open((err) => {
      if (err) {
        console.log("LED Serial open failed:", err?.message || err);
        return;
      }

      // ⚠️ Nano зазвичай ресетиться при відкритті порту
      setTimeout(() => {
        ledReady = true;
        flushLedQueue();
        console.log(`LED Serial connected: ${LED_PORT} @ ${LED_BAUD}`);

        // одразу застосуємо базовий режим (OFF або MOD)
        try {
          applyBaseLedIfFree();
        } catch (e) {}
      }, 2000);
    });
  } catch (e) {
    console.log("LED init error:", e?.message || e);
  }
}

function flushLedQueue() {
  if (!ledPort || !ledReady) return;
  if (ledQueue.length === 0) return;

  const now = Date.now();
  if (now - ledLastSent < LED_MIN_INTERVAL_MS) {
    setTimeout(flushLedQueue, LED_MIN_INTERVAL_MS);
    return;
  }

  const cmd = ledQueue.shift();
  ledLastSent = now;

  try {
    ledPort.write(String(cmd).trim().toUpperCase() + "\n");
  } catch (e) {}

  if (ledQueue.length > 0) setTimeout(flushLedQueue, LED_MIN_INTERVAL_MS);
}

function ledSend(cmd) {
  if (!LED_ENABLED) return;
  if (!cmd) return;
  cmd = String(cmd).trim().toUpperCase();
  if (!["OFF", "CHAT", "MOD", "ALERT", "REJECT"].includes(cmd)) return;
  if (DEMO_MODE) {
    demoLedHistory.push({ command: cmd, at: Date.now() });
    if (demoLedHistory.length > 30) demoLedHistory.shift();
    return;
  }
  // Bound the queue if a serial device is absent or disconnected.
  if (ledQueue.length >= 30) ledQueue.shift();
  ledQueue.push(cmd);
  flushLedQueue();
}

// ================= CONFIG =================
const PORT = Number(process.env.PORT || 3199);




const TWITCH_CHANNEL = process.env.TWITCH_CHANNEL || "";
// логін бота (акаунт бота)
const BOT_USERNAME = process.env.TWITCH_BOT_USERNAME || "";
// ✅ краще тримати токен в ENV (щоб випадково не злити в GitHub)
const OAUTH_TOKEN = process.env.TWITCH_OAUTH_TOKEN || "";
// правила (що вертає !правила)
const RULES_TEXT =
  "Правила челенджів: без образ, без спаму, без лінків. Текст до 50 символів. 1 глядач — максимум 2 заявки одночасно.";

const COMMANDS_TEXT = "Команди: !челендж <текст>, !правила, !my, !команди";

// Ліміт черги на оверлеї (показуємо топ-3, але зберігаємо довгу)
const OVERLAY_TOP_N = 3;

// Кулдаун для !челендж (3 хв індивідуально)
const CHALLENGE_COOLDOWN_MS = 3 * 60 * 1000;
// ================= DONATELLO (donations) =================
// Credentials belong in a local .env file; never commit them.
const DONATELLO_ENABLED = !DEMO_MODE && process.env.DONATELLO_ENABLED === "1";
const DONATELLO_TOKEN = process.env.DONATELLO_TOKEN || "";
const DONATELLO_POLL_MS = 10000; // або 10000

// LED на донати (пріоритет вище за чат)
const DONATE_LED_EFFECT = "ALERT\n";
const DONATE_LED_MS = 9000;


// ================= SMART HINTS =================
// анти-спам: 1 підказка на юзера раз на 2 хв
const HINT_COOLDOWN_MS = 2 * 60 * 1000;
const hintCooldownUntil = new Map(); // user -> ts

// анти-спам: глобально 1 підказка раз на 30 сек
const GLOBAL_HINT_COOLDOWN_MS = 30 * 1000;
let globalHintUntil = 0;

const CHALLENGE_EXAMPLES = [
  "зіграй 1 раунд тільки з пістолетом",
  "1 раунд без прицілу (no crosshair)",
  "наступний раунд тільки хедшоти",
  "вибери рандомну зброю і грай до кінця раунду",
  "зміни сенсу на 1 раунд",
  "1 раунд грай без мапи/радара",
  "вибери найгіршу зброю в інвентарі і грай нею",
  "наступний раунд грай без стрибків",
  "1 раунд тільки гранати/ніж (якщо реально)",
  "наступний раунд — тільки деґл/револьвер",
];

// Макс заявок на користувача сумарно PENDING+QUEUED+CURRENT
const MAX_PER_USER_TOTAL = 2;

// Валідація
const MAX_TEXT_LEN = 50;
const OVERLAY_TRIM_LEN = 38; // в оверлеї обрізаємо
const BLOCK_LINK_RE = /(https?:\/\/|www\.)/i;
const BLACKLIST = [
  // мінімальний список, розшириш як захочеш
  "hitler",
  "anal",
  "anus",
  "arse",
  "ass",
  "ballsack",
  "balls",
  "bastard",
  "bitch",
  "biatch",
  "bloody",
  "blowjob",
  "blow job",
  "bollock",
  "bollok",
  "boner",
  "boob",
  "bugger",
  "bum",
  "butt",
  "buttplug",
  "clitoris",
  "cock",
  "coon",
  "crap",
  "cunt",
  "damn",
  "dick",
  "dildo",
  "dyke",
  "fag",
  "feck",
  "fellate",
  "fellatio",
  "felching",
  "fuck",
  "f u c k",
  "fudgepacker",
  "fudge packer",
  "flange",
  "Goddamn",
  "God damn",
  "hell",
  "homo",
  "jerk",
  "jizz",
  "knobend",
  "knob end",
  "labia",
  "lmao",
  "lmfao",
  "muff",
  "nigger",
  "nigga",
  "omg",
  "penis",
  "piss",
  "poop",
  "prick",
  "pube",
  "pussy",
  "queer",
  "scrotum",
  "sex",
  "shit",
  "s hit",
  "sh1t",
  "slut",
  "smegma",
  "spunk",
  "tit",
  "tosser",
  "turd",
  "twat",
  "vagina",
  "wank",
  "whore",
  "wtf",
  "гітлер",
  "анальний",
  "анал",
  "анус",
  "дупа",
  "срака",
  "зад",
  "яйця",
  "яєчка",
  "ублюдок",
  "сука",
  "сучка",
  "кривавий",
  "мінет",
  "мінетік",
  "болван",
  "болванка",
  "стояк",
  "груди",
  "цицьки",
  "циці",
  "козел",
  "бомж",
  "анальна пробка",
  "клітор",
  "член",
  "хуй",
  "пизда",
  "пиздець",
  "бля",
  "блять",
  "їбати",
  "їбать",
  "негр",
  "лайно",
  "чорт",
  "дильдо",
  "ділдо",
  "лесбіянка",
  "педик",
  "фек",
  "фен",
  "феляція",
  "овуляція",
  "сперма",
  "конча",
  "кончити",
  "фелчінг",
  "трах",
  "трахать",
  "секс",
  "сєкс",
  "фаджпакер",
  "фланг",
  "чорт забирай",
  "пекло",
  "гомик",
  "дрочити",
  "статеві губи",
  "нігер",
  "ніггер",
  "пеніс",
  "сцяти",
  "какашка",
  "лобок",
  "кицька",
  "мошонка",
  "шльондра",
  "цицька",
  "кидало",
  "гівно",
  "піхва",
];

// Якщо true — слова з BLACKLIST одразу відхиляються
const AUTO_REJECT_BLACKLIST = true;

// ================= APP =================
const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  if (!isTrustedRequest(req, server.address()?.port || PORT)) {
    return res.status(403).json({ ok: false, error: "untrusted_origin_or_host" });
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "POST" && !req.is("application/json")) {
    return res.status(415).json({ ok: false, error: "json_required" });
  }
  next();
});
app.use(express.json({ limit: "16kb" }));
app.use(express.static(path.join(__dirname, "public")));

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  verifyClient: ({ req }) => isTrustedRequest(req, server.address()?.port || PORT),
});

// ================= STATE =================
let nextId = 1;

function nowISO() {
  return new Date().toISOString();
}

function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}

function overlayTrim(s) {
  const t = String(s || "");
  if (t.length <= OVERLAY_TRIM_LEN) return t;
  return t.slice(0, OVERLAY_TRIM_LEN) + "…";
}

let state = makeNewSessionState();

// ================= LED STATE (MOD BASE + TEMP OVERRIDE) =================
// Базовий режим: якщо є заявки на модерації -> MOD_LED_EFFECT, інакше OFF.
// Будь-яка дія (чат/донат/клік) може тимчасово перекрити ефект, потім повертаємось до базового.

const MOD_LED_EFFECT = (process.env.MOD_LED_EFFECT || "MOD\n").trim();

const CHAT_LED_ENABLED = (process.env.CHAT_LED_ENABLED || "1") !== "0";
const CHAT_LED_EFFECT = (process.env.CHAT_LED_EFFECT || "CHAT\n").trim();
const CHAT_LED_MS = Number(process.env.CHAT_LED_MS || 5000);

let tempLedTimer = null;
let tempLedActive = false;
let tempLedPriority = 0; // 0=none, 2=chat, 3=donate

function baseLedEffect() {
  return (state.pending && state.pending.length > 0) ? MOD_LED_EFFECT : "OFF";
}

function applyBaseLedIfFree() {
  if (!LED_ENABLED) return;
  if (tempLedActive) return;
  ledSend(baseLedEffect());
}

function tempFlash(effect, ms, priority) {
  if (!LED_ENABLED) return;
  effect = String(effect || "").trim();
  if (!effect) return;

  const pr = Number(priority || 2);

  // якщо зараз активний ефект важливіший — не перебиваємо
  if (tempLedActive && tempLedPriority > pr) return;

  tempLedActive = true;
  tempLedPriority = pr;

  ledSend(effect);

  if (tempLedTimer) clearTimeout(tempLedTimer);
  tempLedTimer = setTimeout(() => {
    tempLedActive = false;
    tempLedPriority = 0;
    ledSend(baseLedEffect());
  }, Number(ms || 1000));
}


function makeNewSessionState() {
  return {
    session: {
      id: 1,
      startedAt: nowISO(),
      endedAt: null,
    },
    pending: [], // {id,user,text,createdAt,status:"PENDING"}
    queue: [], // {id,user,text,createdAt,approvedAt,status:"QUEUED"}
    current: null, // {id,user,text,createdAt,approvedAt,startedAt,status:"CURRENT"}
    logs: [],
    lastFlash: null, // {type:"done"|"skip", ts:number}
  };
}

function logAction(actor, action, detailsObj = {}) {
  const entry = {
    ts: nowISO(),
    actor: actor || "system",
    action,
    details: Object.keys(detailsObj).length ? JSON.stringify(detailsObj) : "",
  };
  state.logs.unshift(entry);
  if (state.logs.length > 200) state.logs.length = 200;
}

function broadcastState() {
  const payload = JSON.stringify({ type: "state", data: getPublicState() });
  wss.clients.forEach((c) => {
    if (c.readyState === 1) c.send(payload);
  });
}

function getPublicState() {
  return {
    session: state.session,
    pending: state.pending,
    queue: state.queue,
    current: state.current,
    logs: state.logs,
    lastFlash: state.lastFlash,

    overlay: {
      topQueue: state.queue.slice(0, OVERLAY_TOP_N).map((x) => ({
        id: x.id,
        user: x.user,
        text: overlayTrim(x.text),
      })),
      current: state.current
        ? { id: state.current.id, user: state.current.user, text: overlayTrim(state.current.text) }
        : null,
    },
  };
}

// ================= USER LIMITS / VALIDATION =================
const userCooldownUntil = new Map(); // user -> ts

function totalForUser(username) {
  const u = username.toLowerCase();
  let n = 0;
  n += state.pending.filter((x) => x.user.toLowerCase() === u).length;
  n += state.queue.filter((x) => x.user.toLowerCase() === u).length;
  if (state.current && state.current.user.toLowerCase() === u) n += 1;
  return n;
}

function normalizeText(text) {
  return String(text || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function userHasDuplicate(username, text) {
  const u = username.toLowerCase();
  const norm = normalizeText(text);
  const inPending = state.pending.some((x) => x.user.toLowerCase() === u && normalizeText(x.text) === norm);
  const inQueue = state.queue.some((x) => x.user.toLowerCase() === u && normalizeText(x.text) === norm);
  const inCurrent =
    state.current && state.current.user.toLowerCase() === u && normalizeText(state.current.text) === norm;
  return inPending || inQueue || inCurrent;
}

function validateChallengeText(text) {
  const t = String(text || "").trim().replace(/\s+/g, " ");
  if (!t) return { ok: false, reason: "Порожній текст." };
  if (t.length > MAX_TEXT_LEN) return { ok: false, reason: `Занадто довго (макс ${MAX_TEXT_LEN} символів).` };
  if (BLOCK_LINK_RE.test(t)) return { ok: false, reason: "Лінки заборонені." };

  const low = t.toLowerCase();
  for (const bad of BLACKLIST) {
    if (bad && low.includes(bad)) {
      return { ok: false, reason: "Заборонене слово." };
    }
  }

  return { ok: true, text: t };
}

function cooldownLeftMs(username) {
  const u = username.toLowerCase();
  const until = userCooldownUntil.get(u) || 0;
  const left = until - Date.now();
  return left > 0 ? left : 0;
}

function setCooldown(username) {
  const u = username.toLowerCase();
  userCooldownUntil.set(u, Date.now() + CHALLENGE_COOLDOWN_MS);
}

// ================= API =================
app.get("/api/state", (req, res) => {
  res.json({ ok: true, state: getPublicState() });
});

app.post("/api/approve", (req, res) => {
  const { id, actor } = req.body || {};
  const idx = state.pending.findIndex((x) => x.id === Number(id));
  if (idx === -1) return res.json({ ok: false, error: "not_found" });

  const item = state.pending.splice(idx, 1)[0];
  item.status = "QUEUED";
  item.approvedAt = nowISO();
  state.queue.push(item);

  logAction(actor || "panel", "APPROVE", { challenge_id: item.id });

  // LED: короткий ефект підтвердження
  tempFlash("CHAT", 1500);

  broadcastState();
  res.json({ ok: true });

  // повернути базовий (ALERT якщо ще є pending, інакше OFF)
  applyBaseLedIfFree();
});

app.post("/api/reject", (req, res) => {
  const { id, actor, reason } = req.body || {};
  const idx = state.pending.findIndex((x) => x.id === Number(id));
  if (idx === -1) return res.json({ ok: false, error: "not_found" });

  const item = state.pending.splice(idx, 1)[0];

  // ❌ якщо відхилили — кулдаун прибираємо
  userCooldownUntil.delete(String(item.user || "").toLowerCase());
  logAction(actor || "panel", "REJECT", { challenge_id: item.id, reason: reason || "manual" });

  safeSay(`@${item.user} Відхилено: ${humanRejectReason(reason || "manual")}`);

  // LED: короткий ефект відхилення
  tempFlash("REJECT\n", 1500);

  broadcastState();
  res.json({ ok: true });

  applyBaseLedIfFree();
});

app.post("/api/approveNextPending", (req, res) => {
  const { actor } = req.body || {};

  if (state.pending.length === 0) {
    return res.json({ ok: false, error: "pending_empty" });
  }

  // беремо ПЕРШИЙ pending (найстаріший)
  const item = state.pending.shift();

  item.status = "QUEUED";
  item.approvedAt = nowISO();
  state.queue.push(item);

  logAction(actor || "deck", "APPROVE_NEXT_PENDING", { challenge_id: item.id });

  // LED: короткий ефект підтвердження
  tempFlash("CHAT", 1500);

  broadcastState();

  applyBaseLedIfFree();
  return res.json({ ok: true, id: item.id });
});

app.post("/api/rejectNextPending", (req, res) => {
  const { actor, reason } = req.body || {};

  if (state.pending.length === 0) {
    return res.json({ ok: false, error: "pending_empty" });
  }

  // беремо ПЕРШИЙ pending (найстаріший)
  const item = state.pending.shift();

  // ❌ якщо відхилили — кулдаун прибираємо
  userCooldownUntil.delete(String(item.user || "").toLowerCase());

  logAction(actor || "deck", "REJECT_NEXT_PENDING", {
    challenge_id: item.id,
    reason: reason || "manual",
  });

  safeSay(`@${item.user} Відхилено: ${humanRejectReason(reason || "manual")}`);

  // LED: короткий ефект відхилення
  tempFlash("REJECT\n", 1500);

  broadcastState();

  applyBaseLedIfFree();
  return res.json({ ok: true, id: item.id });
});

app.post("/api/removeFromQueue", (req, res) => {
  const { id, actor } = req.body || {};
  const idx = state.queue.findIndex((x) => x.id === Number(id));
  if (idx === -1) return res.json({ ok: false, error: "not_found" });

  const item = state.queue.splice(idx, 1)[0];
  logAction(actor || "panel", "REMOVE_FROM_QUEUE", { challenge_id: item.id });
  broadcastState();
  res.json({ ok: true });
});

app.post("/api/startNext", (req, res) => {
  const { actor } = req.body || {};
  if (state.current) return res.json({ ok: false, error: "current_active" });
  if (state.queue.length === 0) return res.json({ ok: false, error: "queue_empty" });

  const item = state.queue.shift();
  state.current = {
    ...item,
    status: "CURRENT",
    startedAt: nowISO(),
  };

  logAction(actor || "panel", "START_NEXT", { challenge_id: state.current.id });
  broadcastState();
  res.json({ ok: true });
});

app.post("/api/clearQueue", (req, res) => {
  const { actor } = req.body || {};
  state.queue = [];
  logAction(actor || "panel", "CLEAR_QUEUE");
  broadcastState();
  res.json({ ok: true });
});

app.post("/api/done", (req, res) => {
  const { actor } = req.body || {};
  if (!state.current) return res.json({ ok: false, error: "no_current" });

  const finished = state.current;
  state.current = null;

  state.lastFlash = { type: "done", ts: Date.now() };
  logAction(actor || "panel", "DONE", { challenge_id: finished.id });

  broadcastState();
  res.json({ ok: true });
});

app.post("/api/skip", (req, res) => {
  const { actor } = req.body || {};
  if (!state.current) return res.json({ ok: false, error: "no_current" });

  const skipped = state.current;
  state.current = null;

  state.lastFlash = { type: "skip", ts: Date.now() };
  logAction(actor || "panel", "SKIP", { challenge_id: skipped.id });

  broadcastState();
  res.json({ ok: true });
});

app.post("/api/endSession", (req, res) => {
  const { actor } = req.body || {};
  const endedAt = nowISO();
  state.session.endedAt = endedAt;

  try {
    ensureDir(path.join(__dirname, "archive"));
    const file = path.join(__dirname, "archive", `session-${state.session.id}.json`);
    fs.writeFileSync(file, JSON.stringify(state, null, 2), "utf-8");
  } catch (e) {}

  logAction(actor || "panel", "END_SESSION", { session_id: state.session.id });

  const newId = state.session.id + 1;
  state = makeNewSessionState();
  state.session.id = newId;

  broadcastState();
  res.json({ ok: true });
});

// ================= WEBSOCKETS =================
wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "state", data: getPublicState() }));
});

// ================= TWITCH BOT =================
let twitchClient = null;

function humanRejectReason(code) {
  if (!code) return "manual";
  if (code === "manual") return "manual";
  if (code === "link") return "Лінки заборонені.";
  if (code === "len") return `Занадто довго (макс ${MAX_TEXT_LEN}).`;
  if (code === "blacklist") return "Заборонене слово.";
  if (code === "duplicate") return "Дубль.";
  if (code === "limit") return `Ліміт: максимум ${MAX_PER_USER_TOTAL}.`;
  return String(code);
}

function safeSay(msg) {
  if (!twitchClient) return;
  if (!msg) return;
  twitchClient.say(TWITCH_CHANNEL, msg).catch(() => {});
}

function minutesApprox(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return m;
}

function parseCommand(message) {
  let s = String(message || "").trim();

  // ✅ допускаємо "! челендж" (один або багато пробілів після "!")
  s = s.replace(/^!\s+/, "!");

  if (!s.startsWith("!")) return null;

  const parts = s.split(" ");
  const cmd = parts[0].toLowerCase();
  const rest = s.slice(parts[0].length).trim();
  return { cmd, rest };
}

// ===== smart hints helpers =====
function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function hintLeftMs(username) {
  const u = username.toLowerCase();
  const until = hintCooldownUntil.get(u) || 0;
  const left = until - Date.now();
  return left > 0 ? left : 0;
}

function setHintCooldown(username) {
  const u = username.toLowerCase();
  hintCooldownUntil.set(u, Date.now() + HINT_COOLDOWN_MS);
}

function globalHintAllowed() {
  return Date.now() >= globalHintUntil;
}

function setGlobalHintCooldown() {
  globalHintUntil = Date.now() + GLOBAL_HINT_COOLDOWN_MS;
}

function isPrivileged(tags) {
  const badges = tags?.badges || {};
  return Boolean(tags?.mod) || Boolean(badges?.broadcaster) || Boolean(badges?.vip) || Boolean(tags?.subscriber);
}

function buildHintText() {
  const ex = pickRandom(CHALLENGE_EXAMPLES);
  return `Щоб замовити челендж, напиши в чат: !челендж <текст>. Напр: !челендж ${ex}`;
}

function buildHintForMessage(message) {
  const s = String(message || "").toLowerCase();

  if (
    s.includes("чи є") ||
    s.includes("в тебе є") ||
    s.includes("у тебе є") ||
    s.includes("маєш") ||
    s.includes("є челендж")
  ) {
    return `Так 🙂 ${buildHintText()}`;
  }

  return buildHintText();
}

function buildHintForUser(tags, message) {
  if (isPrivileged(tags)) {
    return "Щоб додати челендж: !челендж <текст>";
  }
  return buildHintForMessage(message);
}

function looksLikeChallengeQuestion(message) {
  const s = String(message || "").trim().toLowerCase();

  // якщо це команда — не чіпаємо
  if (s.startsWith("!")) return false;

  const mentions = s.includes("челендж") || s.includes("челлендж") || s.includes("challenge");
  if (!mentions) return false;

  const questionish =
    s.includes("?") ||
    s.includes("як ") ||
    s.includes("де ") ||
    s.includes("можна") ||
    s.includes("є ") ||
    s.includes("чи ") ||
    s.includes("шо") ||
    s.includes("що") ||
    s.includes("замов") ||
    s.includes("пода") ||
    s.includes("зроб") ||
    s.includes("хочу");

  const looksLikePaste =
    s.startsWith("челендж:") ||
    s.startsWith("челендж -") ||
    s.startsWith("challenge:") ||
    s.startsWith("challenge -");

  return questionish || looksLikePaste;
}

function handleChallengeCommand(username, text) {
  const left = cooldownLeftMs(username);
  if (left > 0) {
    const m = minutesApprox(left);
    safeSay(`@${username} Кулдаун. Спробуй через ~${m} хв.`);
    return;
  }

  const v = validateChallengeText(text);
  if (!v.ok) {
    safeSay(`@${username} Відхилено: ${v.reason}`);
    return;
  }

  if (AUTO_REJECT_BLACKLIST) {
    const low = v.text.toLowerCase();
    for (const bad of BLACKLIST) {
      if (bad && low.includes(bad)) {
        safeSay(`@${username} Відхилено: Заборонене слово.`);
        return;
      }
    }
  }

  const total = totalForUser(username);
  if (total >= MAX_PER_USER_TOTAL) {
    safeSay(`@${username} Відхилено: Ліміт. Максимум ${MAX_PER_USER_TOTAL} заявки одночасно.`);
    return;
  }

  if (userHasDuplicate(username, v.text)) {
    safeSay(`@${username} Відхилено: Дубль.`);
    return;
  }

  const item = {
    id: nextId++,
    user: username,
    text: v.text,
    status: "PENDING",
    createdAt: nowISO(),
  };
  state.pending.push(item);

  // ✅ кулдаун ставимо тільки якщо реально створили PENDING
  setCooldown(username);

  logAction("bot", "NEW_PENDING", { id: item.id, user: `@${username}` });
  broadcastState();

  applyBaseLedIfFree();

  safeSay(`@${username} Прийнято. Статус: на модерації.`);
}

function handleMyCommand(username) {
  const total = totalForUser(username);
  safeSay(`@${username} твої заявки: ${total}`);
}

function handleChatMessage(channel, tags, message, self) {
    if (self) return;

    // LED: будь-яке повідомлення в чаті -> тимчасовий ефект, потім назад до MOD/OFF
    if (CHAT_LED_ENABLED) tempFlash(CHAT_LED_EFFECT, CHAT_LED_MS);

    const username = (tags["display-name"] || tags.username || "").toString();

    const parsed = parseCommand(message);

    // ✅ якщо це НЕ команда — можемо дати підказку, але без спаму
    if (!parsed) {
      if (looksLikeChallengeQuestion(message) && hintLeftMs(username) === 0 && globalHintAllowed()) {
        safeSay(`@${username} ${buildHintForUser(tags, message)}`);
        setHintCooldown(username);
        setGlobalHintCooldown();
      }
      return;
    }

    const { cmd, rest } = parsed;

    if (cmd === "!правила") {
      safeSay(`@${username} ${RULES_TEXT}`);
      return;
    }

    if (cmd === "!команди") {
      safeSay(`@${username} ${COMMANDS_TEXT}`);
      return;
    }

    if (cmd === "!my") {
      handleMyCommand(username);
      return;
    }

    // ✅ приймаємо кілька варіантів
    if (cmd === "!челендж" || cmd === "!челенж" || cmd === "!челлендж" || cmd === "!challenge") {
      // ALERT на команду челендж
      tempFlash("MOD\n", 5000, 2);

      if (!rest || !rest.trim()) {
        const ex = pickRandom(CHALLENGE_EXAMPLES);
        safeSay(`@${username} Як правильно: !челендж <текст>. Напр: !челендж ${ex}`);
        return;
      }
      handleChallengeCommand(username, rest);
      return;
    }
  }

function startTwitchBot() {
  if (!TWITCH_ENABLED) return;
  if (!TWITCH_CHANNEL || !BOT_USERNAME || !OAUTH_TOKEN) {
    console.log("Twitch disabled: set channel, bot username and OAuth token in .env.");
    return;
  }
  twitchClient = new tmi.Client({
    options: { debug: false },
    identity: {
      username: BOT_USERNAME,
      password: OAUTH_TOKEN,
    },
    channels: [TWITCH_CHANNEL],
    connection: {
      reconnect: true,
      secure: true,
    },
  });

  twitchClient.on("message", handleChatMessage);

  twitchClient
    .connect()
    .then(() => {
      console.log("Twitch bot connected.");
      logAction("system", "BOT_CONNECTED", { user: BOT_USERNAME, channel: TWITCH_CHANNEL });
      broadcastState();
    })
    .catch((err) => {
      console.log("Twitch connection failed; check local credentials and connectivity.");
    });
}

// ================= DONATELLO POLL =================
let lastDonatePubId = null;
let donatelloTimer = null;

async function pollDonatelloOnce() {
  if (!DONATELLO_ENABLED) return;
  if (!DONATELLO_TOKEN || DONATELLO_TOKEN.trim().length < 10) return;

  try {
    const url = "https://donatello.to/api/v1/donates?page=0&size=1";
    const r = await fetch(url, {
      headers: { "X-Token": DONATELLO_TOKEN.trim() },
    });

    if (!r.ok) {
      console.log("Donatello API request failed:", r.status);
      return;
    }

    const data = await r.json();
    const list = Array.isArray(data?.content) ? data.content : [];
    if (list.length === 0) return;

    const newest = list[0];

    // У Donatello часто pubId == "" → робимо стабільний ключ з доступних полів
    const donateKey =
      String(newest.pubId || "") ||
      String(newest.id || "") ||
      String(newest.donateId || "") ||
      String(newest.uuid || "") ||
      `${newest.createdAt || ""}|${newest.amount || ""}|${newest.clientName || ""}`;

    // Перше спрацьовування: ставимо baseline, але НЕ пропускаємо донат,
    // якщо він прийшов уже після запуску бота (вікно 15с)
    if (!lastDonateKey) {
      lastDonateKey = donateKey;
      console.log("Donatello baseline established.");

      const donateTime = Date.parse(newest.createdAt || "");
      if (donateTime && donateTime >= startedAt - 15000) {
        const who = newest.clientName || "Anon";
        const amount = newest.amount || "?";
        const cur = newest.currency || "";
        console.log("Donation notification received.");
        tempFlash(DONATE_LED_EFFECT, DONATE_LED_MS, 3);
      }
      return;
    }

    // Новий донат
    if (donateKey !== lastDonateKey) {
      lastDonateKey = donateKey;

      const who = newest.clientName || "Anon";
      const amount = newest.amount || "?";
      const cur = newest.currency || "";
      console.log("Donation notification received.");

      // Донати завжди найвищий пріоритет
      tempFlash(DONATE_LED_EFFECT, DONATE_LED_MS, 3);
    }
  } catch (e) {
    console.log("Donatello polling failed; check local configuration and connectivity.");
  }
}

function startDonatelloPoller() {
  if (!DONATELLO_ENABLED) return;
  if (!DONATELLO_TOKEN || DONATELLO_TOKEN.trim().length < 10) {
    console.log("Donatello: token empty -> polling disabled");
    return;
  }

  if (donatelloTimer) clearInterval(donatelloTimer);
  pollDonatelloOnce();
  donatelloTimer = setInterval(pollDonatelloOnce, DONATELLO_POLL_MS);
  console.log("Donatello polling ON");
}

// ================= START =================
// Demo routes are unavailable in ordinary mode.
app.get("/api/demo", (req, res) => {
  if (!DEMO_MODE) return res.status(404).json({ ok: false });
  res.json({ ok: true, mode: "offline", led: demoLedHistory });
});
app.post("/api/demo/message", (req, res) => {
  if (!DEMO_MODE) return res.status(404).json({ ok: false });
  const { user, message } = req.body || {};
  if (typeof user !== "string" || !/^[a-z0-9_]{1,25}$/i.test(user) ||
      typeof message !== "string" || message.length > 500) {
    return res.status(400).json({ ok: false, error: "invalid_demo_input" });
  }
  handleChatMessage("demo", { username: user }, message, false);
  res.json({ ok: true, state: getPublicState() });
});
app.post("/api/demo/donation", (req, res) => {
  if (!DEMO_MODE) return res.status(404).json({ ok: false });
  tempFlash(DONATE_LED_EFFECT, DONATE_LED_MS, 3);
  res.json({ ok: true });
});
app.use((err, req, res, next) => {
  res.status(err.status === 413 ? 413 : 400).json({ ok: false, error: "invalid_request" });
});
server.listen(PORT, "127.0.0.1", () => {
  initLedPort();
  console.log(`Admin panel:  http://127.0.0.1:${server.address().port}/admin.html`);
  console.log(`Overlay curr: http://127.0.0.1:${server.address().port}/current.html`);
  startTwitchBot();
  startDonatelloPoller();
});
