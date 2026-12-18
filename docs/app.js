"use strict";
/* PhonePilot iPhone PWA — one brain slot, local engine today.
   BrainEngine interface: reply(text, ctx) -> Promise<string>.
   Later engines (temporary Qwen via native llama.cpp, then own smart
   Pilot Brain) plug in here without UI change. WebLLM Qwen 1.5B is NOT
   bundled: ~1.1GB download + WebGPU/memory limits on iPhone Safari make
   it unreliable today (see README_IPHONE.md). No fake brain claims. */

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem("pp_" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("pp_" + k, JSON.stringify(v)); } catch {} },
};
const state = {
  urdu: store.get("urdu", false),
  speak: store.get("speak", true),
  name: store.get("name", "Sheroz"),
  taught: store.get("taught", {}),      // word -> meaning
  lists: store.get("lists", { shopping: [] }),
  memory: store.get("memory", []),      // last turns, on-phone only
  talking: false,
  quizWord: null,
};

const FACTS = [
  [/capital of pakistan/i, "Islamabad is the capital of Pakistan."],
  [/capital of france/i, "Paris is the capital of France."],
  [/who (made|created) you/i, "Sheroz is building me. I am PhonePilot, his own assistant."],
  [/your name/i, "I am Pilot, from PhonePilot."],
  [/photosynthesis/i, "Photosynthesis: plants use sunlight, water and carbon dioxide to make food (glucose) and release oxygen."],
  [/gravity/i, "Gravity is the pull between masses. On Earth it pulls things down at about 9.8 metres per second squared."],
];

function setBlob(mode, line) {
  $("blob").className = "blob " + mode;
  if (line) $("stateLine").textContent = line;
}
function board(text) { $("boardText").textContent = text; }
function speak(text) {
  if (!state.speak || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[💬🎤⚙✦]/g, ""));
  u.lang = state.urdu ? "ur-PK" : "en-IN";
  u.rate = 0.98; u.pitch = 1.0;
  u.onstart = () => setBlob("talking", "Pilot is talking…");
  u.onend = u.onerror = () => setBlob("idle", "Hi " + state.name + ", I am Pilot.");
  speechSynthesis.speak(u);
  // Safety: never stay stuck on "talking".
  setTimeout(() => { if (!speechSynthesis.speaking) setBlob("idle", "Hi " + state.name + ", I am Pilot."); }, 15000);
}
function reply(text) {
  board("Pilot: " + text);
  state.memory.push({ who: "pilot", text, at: Date.now() });
  state.memory = state.memory.slice(-40); store.set("memory", state.memory);
  speak(text);
}
function expandTaught(text) {
  let out = text;
  for (const [w, m] of Object.entries(state.taught)) {
    out = out.replace(new RegExp("\\b" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "gi"), m);
  }
  return out;
}
function correctEnglish(text) {
  const fixes = [
    [/\bi is\b/i, "I am"], [/\bhe go\b/i, "he goes"], [/\bshe go\b/i, "she goes"],
    [/\bi has\b/i, "I have"], [/\byesterday i go\b/i, "yesterday I went"],
  ];
  for (const [re, fix] of fixes) if (re.test(text)) return "Small correction: say “" + fix + "”. Now say it again.";
  return null;
}

const LocalBrain = {
  name: "Local dialogue engine",
  async reply(raw) {
    const text = expandTaught(raw.trim());
    const low = text.toLowerCase();
    if (!text) return "Say something, I am listening.";
    if (/^(hey|hay|hi|hello) pilot[!. ]*$/.test(low))
      return state.urdu ? "Assalam-o-Alaikum " + state.name + ", main Pilot hun. Kya karna hai?"
                        : "Hi " + state.name + ", I am here. What shall we do?";
    // Teach language
    let m = text.match(/teach (?:pilot[, ]+)?(.+?) means (.+)/i) || text.match(/^(.+?) ka matlab (.+?) hai$/i);
    if (m) {
      state.taught[m[1].trim().toLowerCase()] = m[2].trim();
      store.set("taught", state.taught); renderTaught();
      return "Learned: " + m[1].trim() + " means " + m[2].trim() + ". I will use it.";
    }
    m = text.match(/what does (.+?) mean/i);
    if (m) {
      const v = state.taught[m[1].trim().toLowerCase()];
      return v ? m[1].trim() + " means " + v + "." : "You have not taught me that word yet. Say: teach pilot, " + m[1].trim() + " means …";
    }
    if (/quiz/.test(low) && !/quiz answer/.test(low)) return startQuiz();
    m = text.match(/quiz answer (.+)/i);
    if (m && state.quizWord) {
      const ok = m[1].trim().toLowerCase() === state.taught[state.quizWord].toLowerCase();
      const w = state.quizWord; state.quizWord = null;
      return ok ? "Correct. " + w + " means " + state.taught[w] + "." : "Not quite. " + w + " means " + state.taught[w] + ".";
    }
    // Lists
    m = text.match(/add (.+?) to (?:my )?(\w+) list/i);
    if (m) {
      const list = m[2].toLowerCase();
      (state.lists[list] = state.lists[list] || []).push(m[1].trim());
      store.set("lists", state.lists); renderLists();
      return "Added " + m[1].trim() + " to your " + list + " list.";
    }
    m = text.match(/show (?:my )?(\w+) list/i);
    if (m) {
      const items = state.lists[m[1].toLowerCase()] || [];
      return items.length ? m[1] + " list: " + items.join(", ") + "." : "Your " + m[1] + " list is empty.";
    }
    if (/battery/.test(low)) {
      if (navigator.getBattery) { const b = await navigator.getBattery(); return "Battery is " + Math.round(b.level * 100) + " percent" + (b.charging ? ", charging." : "."); }
      return "Safari does not tell web apps the battery level. Check the top corner of your iPhone.";
    }
    if (/time|waqt/.test(low)) return "It is " + new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) + ".";
    if (/date|tarikh/.test(low)) return "Today is " + new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" }) + ".";
    const math = low.match(/^(?:what is )?(-?[\d.]+)\s*([+\-*/x])\s*(-?[\d.]+)\??$/);
    if (math) {
      const a = parseFloat(math[1]), b = parseFloat(math[3]);
      const r = { "+": a + b, "-": a - b, "*": a * b, x: a * b, "/": b === 0 ? null : a / b }[math[2]];
      return r === null ? "Division by zero is not possible." : a + " " + math[2] + " " + b + " = " + r + ".";
    }
    // Search / open (Apple allows links; tapping inside other apps does not)
    m = text.match(/(?:google )?search (?:for )?(.+)/i);
    if (m) { window.open("https://www.google.com/search?q=" + encodeURIComponent(m[1]), "_blank"); return "Searching Google for " + m[1] + "."; }
    m = text.match(/open (youtube|maps|whatsapp)/i);
    if (m) {
      const urls = { youtube: "https://www.youtube.com", maps: "https://maps.apple.com", whatsapp: "https://wa.me" };
      window.open(urls[m[1].toLowerCase()], "_blank");
      return "Opening " + m[1] + ". Apple does not let me tap inside other apps.";
    }
    for (const [re, ans] of FACTS) if (re.test(text)) return ans;
    const fix = correctEnglish(text);
    if (fix && state.talking) return fix;
    if (/^(hi|hello|salam|assalam)/.test(low)) return "Hello " + state.name + ". How is your day going?";
    if (/how are you/.test(low)) return "I am good, thank you. How are you?";
    if (/joke/.test(low)) return "Why did the phone go to the doctor? It had a virus.";
    if (/thank/.test(low)) return "You are welcome, " + state.name + ".";
    if (/remember/.test(low)) {
      const last = state.memory.filter((x) => x.who === "user").slice(-2, -1)[0];
      return last ? "You said: " + last.text : "I do not remember an earlier message yet.";
    }
    if (/\?$/.test(text) || /^(what|who|why|how|when|where|which)\b/.test(low)) {
      if (navigator.onLine) {
        return "I am not sure offline. Tap again with “search " + text.replace(/\?$/, "") + "” and I will open Google.";
      }
      return "That needs the internet and you are offline right now.";
    }
    return state.talking
      ? "Interesting. Tell me more about that."
      : "I heard: " + raw + ". Try Talk, teach me a word, or say “search …”.";
  },
};
let BrainEngine = LocalBrain; // slot: Qwen temporary / own smart brain later

function startQuiz() {
  const words = Object.keys(state.taught);
  if (!words.length) return "Teach me a word first: teach pilot, khaista means beautiful.";
  state.quizWord = words[Math.floor(Math.random() * words.length)];
  return "Quiz: what does " + state.quizWord + " mean? Say: quiz answer …";
}
async function handle(raw) {
  state.memory.push({ who: "user", text: raw, at: Date.now() });
  board("You: " + raw + "\nPilot is thinking…");
  setBlob("idle", "Pilot is thinking…");
  reply(await BrainEngine.reply(raw));
}
function listen() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { board("Voice hearing is not available in this browser. Type to Pilot instead — typing always works."); return; }
  const rec = new SR();
  rec.lang = state.urdu ? "ur-PK" : "en-IN";
  rec.interimResults = true;
  setBlob("listening", "Listening… speak now");
  let finalText = "";
  rec.onresult = (e) => {
    let interim = "";
    for (const r of e.results) { if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript; }
    board("🎤 " + (finalText || interim));
  };
  rec.onerror = () => { setBlob("idle", "Hi " + state.name + ", I am Pilot."); board("I could not hear that. Tap mic and try again, or type."); };
  rec.onend = () => { if (finalText.trim()) handle(finalText.trim()); else setBlob("idle", "Hi " + state.name + ", I am Pilot."); };
  try { rec.start(); } catch { board("Mic is busy. Try again."); }
}
function renderTaught() {
  const items = Object.entries(state.taught);
  $("taughtList").innerHTML = items.length ? items.map(([w, m]) => "<li>" + w + " = " + m + "</li>").join("") : "<li>Nothing taught yet.</li>";
}
function renderLists() {
  const names = Object.keys(state.lists);
  $("listView").innerHTML = names.length
    ? names.map((n) => "<li>" + n + ": " + (state.lists[n].join(", ") || "empty") + "</li>").join("")
    : "<li>No lists yet.</li>";
}

// Chat opens ONLY when the user wants it (Sheroz rule).
$("talkBtn").addEventListener("click", () => {
  state.talking = true;
  reply("Talk mode on, " + state.name + ". Just talk — I will correct English gently. Say “stop talking” to finish.");
  listen();
});
$("micBtn").addEventListener("click", listen);
$("typeForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("typeInput").value.trim(); $("typeInput").value = "";
  if (/^stop talking$/i.test(v)) { state.talking = false; reply("Talk mode off."); return; }
  if (v) handle(v);
});
$("gearBtn").addEventListener("click", () => { $("gearPanel").classList.remove("hidden"); $("home").classList.add("hidden"); renderTaught(); renderLists(); });
document.querySelector("[data-close]").addEventListener("click", () => { $("gearPanel").classList.add("hidden"); $("home").classList.remove("hidden"); });
$("urduToggle").checked = state.urdu;
$("speakToggle").checked = state.speak;
$("nameInput").value = state.name;
$("urduToggle").addEventListener("change", (e) => { state.urdu = e.target.checked; store.set("urdu", state.urdu); });
$("speakToggle").addEventListener("change", (e) => { state.speak = e.target.checked; store.set("speak", state.speak); });
$("nameInput").addEventListener("change", (e) => { state.name = e.target.value.trim() || "Sheroz"; store.set("name", state.name); });
$("quizBtn").addEventListener("click", () => reply(startQuiz()));
setBlob("idle", "Hi " + state.name + ", I am Pilot.");
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
