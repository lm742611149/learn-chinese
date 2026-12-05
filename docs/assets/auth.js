/* Multi-provider sign-in (Google / Facebook / email) + cloud sync of
 * wordbook & progress via Firebase. Loaded only when site.json has "firebase".
 * users/{uid} = { words:[{z,p,e,x?,xe?,s?,k?}], done:{slug:"YYYY-MM-DD"}, rv:{day:[n,r,p]}, plan, updated }
 *   x/xe/s/k = the sentence a word was starred from (zh, en, reading slug, sentence index); rv = word-review log.
 * srs/{uid}   = { c: {word: card}, upd } — word-review cards (assets/srs.js). Local copy: localStorage rcd-srs
 *   = {uid, c, dirty}; dirty = graded while signed out (or a cloud write failed) → merged into the account on sign-in. */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, FacebookAuthProvider,
  signInWithPopup, signInWithRedirect, onAuthStateChanged, signOut,
  signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendPasswordResetEmail, connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, onSnapshot, connectFirestoreEmulator
} from "./fsd1.js?v=b306d9abb4";   // 数据存 Cloudflare D1(2026-12 从 Firestore 搬过来),接口同名

const cfg = window.RCD_FB;
const PROVIDERS = window.RCD_PROVIDERS || ["google"];

if (cfg && cfg.apiKey) {
  const app = initializeApp(cfg);
  const auth = getAuth(app);
  const db = getFirestore(app);
  // 本地测试: localhost 上设 localStorage rcd-emu=1 就连 Firebase 模拟器
  let emu = false;
  try { emu = location.hostname === "localhost" && localStorage.getItem("rcd-emu") === "1"; } catch (e) {}
  if (emu) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8085);
  }
  const btn = document.getElementById("t-auth");
  let user = null;
  let pushTimer = null;

  /* ---------- local stores ---------- */
  const localWords = () => { try { return JSON.parse(localStorage.getItem("rcd-words")) || []; } catch (e) { return []; } };
  const localProg = () => { try { return JSON.parse(localStorage.getItem("rcd-progress")) || { done: {} }; } catch (e) { return { done: {} }; } };
  const localSrs = () => { try { return JSON.parse(localStorage.getItem("rcd-srs")) || {}; } catch (e) { return {}; } };
  const SRS = window.RCD_SRS;

  /* ---------- sync ---------- */
  function mergedState(cloud) {
    const words = localWords();
    const seen = new Set(words.map((w) => w.z));
    (cloud.words || []).forEach((w) => { if (!seen.has(w.z)) { words.push(w); seen.add(w.z); } });
    const done = Object.assign({}, cloud.done || {}, localProg().done || {});
    const rv = SRS ? SRS.mergeLog(cloud.rv, localProg().rv) : Object.assign({}, cloud.rv || {}, localProg().rv || {});
    return { words, done, rv };
  }
  async function pushState() {
    if (!user) return;
    try {
      await setDoc(doc(db, "users", user.uid),
        { words: localWords(), done: localProg().done || {}, rv: localProg().rv || {},
          updated: new Date().toISOString() }, { merge: true });
    } catch (e) { console.warn("sync push failed", e); }
  }
  document.addEventListener("rcd-changed", () => {
    if (!user) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(pushState, 2000);
  });
  async function pullAndMerge() {
    try {
      const snap = await getDoc(doc(db, "users", user.uid));
      const cloud = snap.exists() ? snap.data() : {};
      const m = mergedState(cloud);
      localStorage.setItem("rcd-words", JSON.stringify(m.words));
      localStorage.setItem("rcd-progress", JSON.stringify({ done: m.done, rv: m.rv }));
      await setDoc(doc(db, "users", user.uid),
        { words: m.words, done: m.done, rv: m.rv, plan: cloud.plan || "free",
          updated: new Date().toISOString() }, { merge: true });
    } catch (e) { console.warn("sync pull failed", e); }
  }

  /* ---------- word-review cards: one read of srs/{uid}, merged card by card with the local copy ----------
   * force = the page shows review counts (/review, /progress, /wordbook, /homework); otherwise only when the local
   * copy has work the cloud hasn't seen (dirty), so ordinary pages cost no extra read. */
  async function syncSrs(force) {
    if (!user || !SRS) return;
    const loc = localSrs();
    if (!force && !loc.dirty) return;
    const ref = doc(db, "srs", user.uid);
    const snap = await getDoc(ref);
    const cloud = (snap.exists() && snap.data().c) || {};
    // a cached copy of another account's cards isn't merged in; work done signed out (dirty) goes to whoever signs in
    const mine = loc.dirty || !loc.uid || loc.uid === user.uid ? (loc.c || {}) : {};
    const c = SRS.merge(cloud, mine);
    if (Object.keys(c).some((k) => c[k] !== cloud[k])) await setDoc(ref, { c, upd: new Date().toISOString() });
    localStorage.setItem("rcd-srs", JSON.stringify({ uid: user.uid, c }));
    document.dispatchEvent(new CustomEvent("rcd-srs-synced"));
  }
  // resolves once the signed-in user's wordbook / progress / cards are merged into localStorage
  let syncP = Promise.resolve();

  /* ---------- sign-in modal ---------- */
  const FB_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M13.4 21v-8.2h2.8l.4-3.2h-3.2V7.5c0-.9.3-1.6 1.7-1.6h1.7V3.1c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.3H7.3v3.2h2.8V21h3.3z"/></svg>';
  const G_ICON = '<svg viewBox="0 0 24 24" width="16" height="16"><path fill="#4285F4" d="M22.6 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h5.9a5 5 0 0 1-2.2 3.3v2.8h3.6c2.1-2 3.3-4.9 3.3-8.2z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.3 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.6H2.1v2.9A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.8 14a6.6 6.6 0 0 1 0-4.2V6.9H2.1a11 11 0 0 0 0 10l3.7-2.9z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7L19.4 4A11 11 0 0 0 2.1 6.9L5.8 9.8c.9-2.7 3.3-4.4 6.2-4.4z"/></svg>';

  function errText(e) {
    const m = {
      "auth/account-exists-with-different-credential":
        "This email is already registered with another sign-in method. Try that method instead.",
      "auth/invalid-credential": "Wrong email or password.",
      "auth/wrong-password": "Wrong email or password.",
      "auth/user-not-found": "No account with this email — tap “Create account”.",
      "auth/email-already-in-use": "This email is already registered — sign in instead.",
      "auth/weak-password": "Password needs at least 6 characters.",
      "auth/invalid-email": "That doesn't look like a valid email.",
    };
    return (e && m[e.code]) || (e && e.message) || String(e);
  }

  function buildModal() {
    const wrap = document.createElement("div");
    wrap.id = "auth-modal";
    let inner = '<div class="am-box"><button class="am-close" id="am-close">✕</button>' +
      '<h3>Sign in to <span>' + document.title.split("—")[0].split("|")[0].trim() + "</span></h3>" +
      '<p class="am-sub">Keep your wordbook & streak on every device.</p>';
    if (PROVIDERS.includes("google"))
      inner += '<button class="am-btn am-g" id="am-google">' + G_ICON + " Continue with Google</button>";
    if (PROVIDERS.includes("facebook"))
      inner += '<button class="am-btn am-f" id="am-fb">' + FB_ICON + " Continue with Facebook</button>";
    if (PROVIDERS.includes("email")) {
      inner += '<div class="am-div"><span>or with email</span></div>' +
        '<input class="am-in" id="am-email" type="email" placeholder="Email" autocomplete="email">' +
        '<input class="am-in" id="am-pass" type="password" placeholder="Password (6+ characters)" autocomplete="current-password">' +
        '<button class="am-btn am-e" id="am-signin">Sign in</button>' +
        '<div class="am-links"><button id="am-create">Create account</button>' +
        '<button id="am-forgot">Forgot password?</button></div>';
    }
    inner += '<div class="am-err" id="am-err" hidden></div></div>';
    wrap.innerHTML = inner;
    document.body.appendChild(wrap);

    const close = () => wrap.classList.remove("show");
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    document.getElementById("am-close").addEventListener("click", close);

    async function oauth(provider) {
      try { await signInWithPopup(auth, provider); close(); }
      catch (e) {
        if (e.code === "auth/popup-blocked" ||
            e.code === "auth/operation-not-supported-in-this-environment") {
          signInWithRedirect(auth, provider);
        } else if (e.code !== "auth/popup-closed-by-user" &&
                   e.code !== "auth/cancelled-popup-request") {
          showErr(e);
        }
      }
    }
    const g = document.getElementById("am-google");
    if (g) g.addEventListener("click", () => oauth(new GoogleAuthProvider()));
    const f = document.getElementById("am-fb");
    if (f) f.addEventListener("click", () => oauth(new FacebookAuthProvider()));

    function showErr(e) {
      const el = document.getElementById("am-err");
      if (el) { el.hidden = false; el.textContent = errText(e); }
    }
    const em = () => (document.getElementById("am-email") || {}).value || "";
    const pw = () => (document.getElementById("am-pass") || {}).value || "";
    const si = document.getElementById("am-signin");
    if (si) si.addEventListener("click", async () => {
      try { await signInWithEmailAndPassword(auth, em().trim(), pw()); close(); }
      catch (e) { showErr(e); }
    });
    const cr = document.getElementById("am-create");
    if (cr) cr.addEventListener("click", async () => {
      try { await createUserWithEmailAndPassword(auth, em().trim(), pw()); close(); }
      catch (e) { showErr(e); }
    });
    const fg = document.getElementById("am-forgot");
    if (fg) fg.addEventListener("click", async () => {
      if (!em().trim()) { showErr({ message: "Enter your email above first." }); return; }
      try {
        await sendPasswordResetEmail(auth, em().trim());
        showErr({ message: "Reset link sent — check your inbox." });
      } catch (e) { showErr(e); }
    });
    return wrap;
  }
  let modal = null;

  function openSignin() {
    if (!modal) modal = buildModal();
    modal.classList.add("show");
  }

  /* ---------- header button ---------- */
  // Google / Facebook profile photo; falls back to the name's first letter
  // full display name; accounts without one show the part of the email before "@"
  function nameOf(u) {
    const n = ((u && u.displayName) || "").trim();
    return n || ((u && u.email) || "?").split("@")[0];
  }
  function photoOf(u) {
    let p = (u && u.photoURL) || "";
    if (/^https:\/\/graph\.facebook\.com\/[^?]+\/picture$/.test(p)) p += "?height=96&width=96";
    return /^https:\/\//.test(p) ? p : "";
  }
  function paintAva(ava, photo, letter) {
    if (!ava) return;
    ava.textContent = letter;
    ava.classList.remove("has-photo");
    ava.dataset.photo = photo || "";   // a photo that finishes loading later is dropped if this changed
    if (!photo) return;
    const img = new Image();
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.onload = () => {
      if (ava.dataset.photo !== photo) return;
      ava.textContent = ""; ava.appendChild(img); ava.classList.add("has-photo");
    };
    img.onerror = () => { try { localStorage.removeItem("rcd-auth-photo"); } catch (e) {} };
    img.src = photo;
  }
  function renderBtn() {
    const lbl = document.getElementById("acct-lbl");
    const ava = document.querySelector(".acct-ava");
    if (user) {
      const label = (user.displayName || user.email || "?").trim();
      const name = nameOf(user);
      if (lbl) lbl.textContent = name;
      paintAva(ava, photoOf(user), name.charAt(0).toUpperCase() || "👤");
      const an = document.getElementById("acct-name");
      const ap = document.getElementById("acct");
      if (an) an.textContent = label;
      if (ap) ap.hidden = false;
    } else {
      if (lbl) lbl.textContent = "Sign in";
      paintAva(ava, "", "👤");
    }
    const so = document.getElementById("t-signout");
    if (so) so.hidden = !user;
    if (!btn) return;
    // the "Sign in" item only makes sense when signed out; signed in, the menu holds the learner's pages
    btn.hidden = !!user;
    btn.classList.toggle("signed", !!user);
  }

  /* ---------- teachers: the menu's Homework item becomes their dashboard ---------- */
  function setTeacherNav(isTeacher) {
    const hw = document.getElementById("nav-hw");
    if (!hw) return;
    const href = hw.getAttribute("href");
    const set = (sel, t) => { const el = hw.querySelector(sel); if (el) el.textContent = t; };
    if (isTeacher) {
      hw.setAttribute("href", href.replace(/homework(\.html)?$/, "teacher$1"));
      set("b", "Teacher dashboard"); set("i", "Assign and review homework"); set(".nd-i", "🍎");
    } else {
      hw.setAttribute("href", href.replace(/teacher(\.html)?$/, "homework$1"));
      set("b", "Homework"); set("i", "From your teacher"); set(".nd-i", "📝");
    }
  }
  async function checkTeacher(u) {
    if (!u) { try { localStorage.removeItem("rcd-teacher"); } catch (e) {} setTeacherNav(false); return; }
    try {
      const t = (await getDoc(doc(db, "teachers", u.uid))).exists();
      localStorage.setItem("rcd-teacher", t ? "1" : "0");
      setTeacherNav(t);
    } catch (e) { /* not a teacher, or offline: keep what the cache painted */ }
  }

  if (btn) {
    btn.addEventListener("click", async () => {
      if (user) {
        // 已登录 -> 进个人中心(退出按钮在那个页面上),而不是直接问要不要退出
        const link = document.querySelector('.nav-link[href$="progress"]');
        if (link) location.href = link.getAttribute("href");
        return;
      }
      openSignin();
    });
  }

  /* ---------- the account's copy in this browser ----------
   * Signed in, localStorage holds a working copy of the account (wordbook, progress, review cards, imported lesson
   * words) plus the last badge count and name, so pages paint at once. rcd-uid says whose copy it is. Signing out
   * (here, in another tab, or the session ending) drops all of it: a signed-out page shows no counts, and whoever
   * signs in next on this browser starts from their own account instead of inheriting the last one's. */
  const ACCOUNT_KEYS = ["rcd-words", "rcd-progress", "rcd-srs", "rcd-ln", "rcd-inbox", "rcd-teacher", "rcd-auth", "rcd-auth-photo", "rcd-uid"];
  function forgetAccount() {
    try { ACCOUNT_KEYS.forEach((k) => localStorage.removeItem(k)); } catch (e) {}
    try { sessionStorage.removeItem("rcd-rv-sess"); } catch (e) {}
    paintInbox(0);
    document.documentElement.removeAttribute("data-auth");
    // the menu's review count and any "N due" on the page repaint from the (now empty) local stores
    document.dispatchEvent(new CustomEvent("rcd-changed"));
    document.dispatchEvent(new CustomEvent("rcd-srs-synced"));
  }
  /** Is what's in localStorage some account's copy (not work done signed out)? Older pages didn't write rcd-uid:
   *  then a review-card copy stamped with a uid and nothing graded since, or a cached name, gives it away. */
  function cachedOwner() {
    try {
      const id = localStorage.getItem("rcd-uid");
      if (id) return id;
      const s = localSrs();
      if (s.uid && !s.dirty) return s.uid;
      return localStorage.getItem("rcd-auth") ? "?" : "";   // "?" = someone's, can't tell whose
    } catch (e) { return ""; }
  }
  /** Sign out: send what's still waiting to be saved, then sign out and drop the local copy right away. */
  async function signOutNow() {
    clearTimeout(pushTimer);
    try { await Promise.race([Promise.all([pushState(), syncSrs(false)]), new Promise((r) => setTimeout(r, 3000))]); } catch (e) {}
    await signOut(auth);
    forgetAccount();
  }

  /* ---------- "Sign out?" ----------
   * classroom / games pages set RCD_CONFIRM to their own in-page dialog; elsewhere a small one built here
   * (same look as the sign-in box) — never the browser's confirm(). */
  function confirmBox(o) {
    return new Promise((resolve) => {
      const m = document.createElement("div");
      m.className = "am-ov";
      m.innerHTML = '<div class="am-box am-ask" role="dialog" aria-modal="true" aria-labelledby="am-ask-t"><h3 id="am-ask-t"></h3>' +
        '<p class="am-sub"></p><div class="am-ask-f"><button class="am-btn" type="button" data-v="0">Cancel</button>' +
        '<button class="am-btn am-e" type="button" data-v="1"></button></div></div>';
      m.querySelector("h3").textContent = o.title;
      m.querySelector(".am-sub").textContent = o.body;
      m.querySelector(".am-e").textContent = o.ok;
      const done = (v) => { m.remove(); document.removeEventListener("keydown", key); resolve(v); };
      const key = (e) => { if (e.key === "Escape") done(false); };
      m.addEventListener("click", (e) => {
        if (e.target === m) return done(false);
        const b = e.target.closest("[data-v]");
        if (b) done(b.getAttribute("data-v") === "1");
      });
      document.addEventListener("keydown", key);
      document.body.appendChild(m);
      m.querySelector(".am-e").focus();
    });
  }
  const askSignOut = () => {
    const o = { title: "Sign out?", body: "Your data stays saved in the cloud.", ok: "Sign out" };
    return window.RCD_CONFIRM ? window.RCD_CONFIRM(o) : confirmBox(o);
  };
  const navOut = document.getElementById("t-signout");
  if (navOut) {
    navOut.addEventListener("click", async () => {
      if (!(await askSignOut())) return;
      await signOutNow();
      location.reload();
    });
  }

  /* ---------- account strip on the progress page ---------- */
  const acctOut = document.getElementById("acct-signout");
  if (acctOut) {
    acctOut.addEventListener("click", async () => {
      if (await askSignOut()) await signOutNow();
    });
  }

  /* ---------- inbox badge: unread notifications + messages ----------
   * One listener on one small doc (inbox/{uid} = {n, m}) on every page; the last value is cached so the next
   * page paints the badge at once (the inline script in <head> reads rcd-inbox). */
  let inboxOff = null;
  function paintInbox(n) {
    n = Math.max(0, n | 0);
    const h = document.documentElement, txt = n > 99 ? "99+" : String(n);
    try { if (n) localStorage.setItem("rcd-inbox", String(n)); else localStorage.removeItem("rcd-inbox"); } catch (e) {}
    if (n) { h.setAttribute("data-inbox", "1"); h.style.setProperty("--inbox-n", '"' + txt + '"'); }
    else { h.removeAttribute("data-inbox"); h.style.removeProperty("--inbox-n"); }
    const ab = document.getElementById("acct-btn");
    if (ab) { if (n) ab.setAttribute("aria-label", "Account, " + txt + " unread in your inbox"); else ab.removeAttribute("aria-label"); }
  }
  function watchInbox(u) {
    if (inboxOff) { inboxOff(); inboxOff = null; }
    if (!u) { paintInbox(0); return; }
    inboxOff = onSnapshot(doc(db, "inbox", u.uid), (s) => {
      const d = s.exists() ? s.data() : {};
      paintInbox(Math.max(0, d.n || 0) + Math.max(0, d.m || 0));
    }, () => { /* offline or not allowed: keep the cached badge */ });
  }
  try { paintInbox(+localStorage.getItem("rcd-inbox") || 0); } catch (e) {}

  /* ---------- members-only gate (progress / wordbook pages) ---------- */
  const gateBtn = document.getElementById("gate-signin");
  if (gateBtn) gateBtn.addEventListener("click", openSignin);
  function applyGate() {
    const panel = document.getElementById("gate-panel");
    const content = document.getElementById("gated");
    if (!panel || !content) return;
    panel.hidden = !!user;
    content.hidden = !user;
  }

  /* ---------- classroom (homework / teacher pages, or ?hw= on a reading) ---------- */
  let classroom = null;
  if (window.RCD_CLASSROOM || /[?&]hw=/.test(location.search)) {
    classroom = import((window.RCD_CL_SRC || "./classroom.js"))
      .then((m) => m.start({ app, auth, db, openSignin, synced: () => syncP, syncSrs }))
      .catch((e) => console.warn("classroom failed", e));
  }

  // speak.js 调 /api/ise(讯飞评分)要带登录凭证;没登录给 null
  window.RCD_TOKEN = async () => {
    try { await auth.authStateReady(); } catch (e) {}
    return auth.currentUser ? auth.currentUser.getIdToken() : null;
  };
  window.RCD_SIGNIN = () => openSignin();

  let firstAuth = true;
  onAuthStateChanged(auth, async (u) => {
    user = u;
    // signed out (or someone else signed in): the copy in localStorage belongs to another session — drop it
    // before anything paints from it or merges it into this account
    const owner = cachedOwner();
    if (owner && (!u || (owner !== "?" && owner !== u.uid))) forgetAccount();
    // cache last-known auth state so the next page paints signed-in
    // immediately instead of flashing the logged-out UI
    try {
      if (u) {
        localStorage.setItem("rcd-uid", u.uid);
        localStorage.setItem("rcd-auth", nameOf(u));
        if (photoOf(u)) localStorage.setItem("rcd-auth-photo", photoOf(u));
        else localStorage.removeItem("rcd-auth-photo");
        document.documentElement.setAttribute("data-auth", "1");
      } else {
        localStorage.removeItem("rcd-auth");
        localStorage.removeItem("rcd-auth-photo");
        document.documentElement.removeAttribute("data-auth");
      }
    } catch (e) {}
    renderBtn();
    applyGate();
    checkTeacher(u);
    watchInbox(u);
    if (u) {
      // pages that show review counts pull the cards; others only push work done signed out
      const force = !!document.querySelector("[data-srs-sync]");
      syncP = pullAndMerge().then(() => syncSrs(force)).catch((e) => console.warn("review sync failed", e));
      await syncP;
      if (firstAuth && sessionStorage.getItem("rcd-just-signed") !== u.uid) {
        sessionStorage.setItem("rcd-just-signed", u.uid);
        location.reload();
      }
    }
    firstAuth = false;
  });
}
