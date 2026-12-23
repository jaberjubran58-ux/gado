// Gado — دردشة خاصة بدعوة فقط
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function toast(m) { const t = $("#toast"); t.textContent = m; t.style.display = "block"; setTimeout(() => t.style.display = "none", 3200); }
const state = { me: JSON.parse(localStorage.getItem("gado-me") || "null"), users: [], chatWith: null, messages: [], replyTo: null, editing: null, reactions: [], reactFor: null, summary: {} };
const msgSnippet = (m) => !m ? "رسالة" : m.kind === "image" ? "📷 صورة" : m.kind === "audio" ? "🎤 رسالة صوتية" : (m.body || "رسالة");
const inviteParam = new URLSearchParams(location.search).get("invite");

async function render() {
  $("#composer").innerHTML = "";
  if (!state.me) return viewLogin();
  if (state.chatWith) return viewChat();
  return viewContacts();
}
async function viewLogin() {
  const { count } = await sb.from("chat_users").select("*", { count: "exact", head: true });
  const first = !count;
  $("#app").innerHTML = `<div class="card"><h2>أهلاً بك في Gado ⭐</h2>
    <p class="muted">${first ? "أنت أول مستخدم، ستكون صاحب التطبيق." : "الدخول بالاسم والإيميل، والانضمام الجديد بدعوة فقط."}</p>
    <label>الاسم</label><input id="name" placeholder="اسمك">
    <label>الإيميل</label><input id="email" type="email" placeholder="name@email.com">
    ${first ? "" : `<label>رمز الدعوة (للانضمام أول مرة)</label><input id="code" value="${esc(inviteParam || "")}" placeholder="رمز الدعوة">`}
    <button class="btn" id="enter">دخول</button></div>`;
  $("#enter").onclick = async () => {
    const name = $("#name").value.trim(), email = $("#email").value.trim().toLowerCase();
    if (!name || !email.includes("@")) return toast("اكتب الاسم والإيميل");
    let key = localStorage.getItem("gado-device");
    if (!key) { key = Math.random().toString(36).slice(2) + Date.now(); localStorage.setItem("gado-device", key); }
    const { data: existing } = await sb.from("chat_users").select("*").eq("email", email).maybeSingle();
    if (existing) {
      await sb.from("chat_users").update({ name, device_key: key }).eq("id", existing.id);
      state.me = { ...existing, name };
    } else {
      if (!first) {
        const code = $("#code").value.trim().toUpperCase();
        const { data: inv } = await sb.from("chat_invites").select("*").eq("code", code).is("used_by", null).maybeSingle();
        if (!inv) return toast("رمز الدعوة غير صحيح أو مستعمل");
        const { data, error } = await sb.from("chat_users").insert({ name, email, device_key: key }).select().single();
        if (error) return toast("خطأ: " + error.message);
        await sb.from("chat_invites").update({ used_by: data.id }).eq("code", code);
        state.me = data;
      } else {
        const { data, error } = await sb.from("chat_users").insert({ name, email, device_key: key, is_admin: true }).select().single();
        if (error) return toast("خطأ: " + error.message);
        state.me = data;
      }
    }
    localStorage.setItem("gado-me", JSON.stringify(state.me));
    history.replaceState({}, "", location.pathname);
    subscribe(); listenCalls(); render();
  };
}
async function loadUsers() {
  const { data } = await sb.from("chat_users").select("*").order("created_at");
  state.users = (data || []).filter(u => u.id !== state.me.id);
}
// ملخص كل محادثة: عدد غير المقروء الوارد فقط + آخر رسالة (للمعاينة والترتيب)
async function loadSummary() {
  if (!state.me) return;
  if (!state.users.length) await loadUsers();
  const entries = await Promise.all(state.users.map(async (u) => {
    const [{ count }, { data: last }] = await Promise.all([
      sb.from("chat_messages").select("*", { count: "exact", head: true })
        .eq("recipient_id", state.me.id).eq("sender_id", u.id).is("read_at", null),
      sb.from("chat_messages").select("sender_id,recipient_id,kind,body,created_at,read_at")
        .or(`and(sender_id.eq.${state.me.id},recipient_id.eq.${u.id}),and(sender_id.eq.${u.id},recipient_id.eq.${state.me.id})`)
        .order("created_at", { ascending: false }).limit(1),
    ]);
    const viewing = state.chatWith && state.chatWith.id === u.id;
    return [u.id, { unread: viewing ? 0 : (count || 0), last: (last && last[0]) || null }];
  }));
  state.summary = Object.fromEntries(entries);
  updateAppBadge();
}
function totalUnread() {
  return Object.values(state.summary).reduce((n, s) => n + (s.unread || 0), 0);
}
function updateAppBadge() {
  const n = totalUnread();
  document.title = n ? `(${n > 99 ? "99+" : n}) Gado` : "Gado";
  try {
    if (n && navigator.setAppBadge) navigator.setAppBadge(n);
    else if (!n && navigator.clearAppBadge) navigator.clearAppBadge();
  } catch {}
}
function convTime(m) {
  if (!m) return "";
  const d = new Date(m.created_at), today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("ar", { day: "numeric", month: "numeric" });
}
function convRowHtml(u) {
  const s = state.summary[u.id] || { unread: 0, last: null };
  const preview = s.last
    ? `${s.last.sender_id === state.me.id ? "أنت: " : ""}${msgSnippet(s.last)}`
    : "ابدأ المحادثة 👋";
  return `<div class="row${s.unread ? " has-unread" : ""}" data-user="${u.id}">
      <span class="avatar">${esc(u.name[0] || "؟")}</span>
      <span class="conv-main"><span class="conv-name">${esc(u.name)}</span>
      <div class="conv-preview">${esc(preview)}</div></span>
      <span class="conv-side"><span class="conv-time">${esc(convTime(s.last))}</span>
      ${s.unread ? `<span class="unread-badge" title="${s.unread} رسالة غير مقروءة">${s.unread > 99 ? "99+" : s.unread}</span>` : ""}</span></div>`;
}
// تحديث العلامات في مكانها دون إعادة رسم الشاشة كلها
async function refreshUnreadUI() {
  if (!state.me) return;
  await loadSummary();
  document.querySelectorAll("[data-user]").forEach(row => {
    const u = state.users.find(x => x.id === row.dataset.user);
    if (!u) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = convRowHtml(u);
    const fresh = tmp.firstElementChild;
    fresh.onclick = () => { state.chatWith = u; render(); };
    row.replaceWith(fresh);
  });
}
async function viewContacts() {
  markDelivered();
  await loadUsers();
  await loadSummary();
  state.users.sort((a, b) =>
    String(state.summary[b.id]?.last?.created_at || "").localeCompare(String(state.summary[a.id]?.last?.created_at || "")));
  $("#app").innerHTML = `<div class="card"><h2>مرحباً ${esc(state.me.name)} 👋</h2>
    <button class="btn ghost" id="push">🔔 تفعيل إشعارات الهاتف</button>
    ${state.me.is_admin ? `<button class="btn" id="invite">✉️ إنشاء دعوة جديدة</button><div id="inv"></div>` : ""}
    </div>
    <div class="card"><h3>المحادثات</h3>
    ${state.users.length ? state.users.map(u => convRowHtml(u)).join("")
      : `<p class="muted">لا أحد بعد. ${state.me.is_admin ? "أنشئ دعوة وابعتها لمن تريد." : "بانتظار انضمام الآخرين."}</p>`}
    </div>`;
  $("#push").onclick = enablePush;
  const inv = $("#invite");
  if (inv) inv.onclick = async () => {
    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    const { error } = await sb.from("chat_invites").insert({ code, created_by: state.me.id });
    if (error) return toast("خطأ: " + error.message);
    const link = `${location.origin}${location.pathname}?invite=${code}`;
    $("#inv").innerHTML = `<p class="muted">ابعت هالرابط للشخص، بيفتحه وبيدخل باسمه وإيميله:</p>
      <input readonly value="${link}" onclick="this.select()">
      <button class="btn ghost" id="copy">نسخ رابط الدعوة</button>`;
    $("#copy").onclick = async () => { try { await navigator.clipboard.writeText(link); toast("نُسخ الرابط"); } catch { toast("انسخه يدوياً"); } };
  };
  document.querySelectorAll("[data-user]").forEach(r => r.onclick = () => {
    state.chatWith = state.users.find(u => u.id === r.dataset.user); render();
  });
}
async function loadMessages() {
  const { data } = await sb.from("chat_messages").select("*")
    .or(`and(sender_id.eq.${state.me.id},recipient_id.eq.${state.chatWith.id}),and(sender_id.eq.${state.chatWith.id},recipient_id.eq.${state.me.id})`)
    .order("created_at").limit(300);
  state.messages = data || [];
  const ids = state.messages.map(m => m.id);
  if (ids.length) {
    const { data: rx } = await sb.from("chat_reactions").select("*").in("message_id", ids);
    state.reactions = rx || [];
  } else state.reactions = [];
}
function messagesHtml() {
  return state.messages.map(m => {
      const mine = m.sender_id === state.me.id;
      const time = new Date(m.created_at).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" });
      let inner = "";
      if (m.kind === "image") inner = `<img src="${m.media}" onclick="openViewer(this.src)" style="cursor:pointer">`;
      else if (m.kind === "audio") inner = `<audio controls src="${m.media}"></audio>`;
      else inner = esc(m.body);
      const ticks = mine ? (m.read_at
        ? ` <span style="color:#35b6f2;font-weight:bold" title="انقرأت">✓✓</span>`
        : m.delivered_at
        ? ` <span style="opacity:.65" title="وصلت">✓✓</span>`
        : ` <span style="opacity:.65" title="أُرسلت">✓</span>`) : "";
      const orig = m.reply_to ? state.messages.find(x => x.id === m.reply_to) : null;
      const quote = m.reply_to ? `<div style="background:rgba(0,0,0,.08);border-right:3px solid #2e7d32;border-radius:8px;padding:4px 8px;margin-bottom:4px;font-size:.85em;opacity:.85">${esc(msgSnippet(orig))}</div>` : "";
      const edited = m.edited_at ? ` <span style="opacity:.65">معدّلة</span>` : "";
      const actions = `<span style="font-size:.8em;opacity:.75"> <a href="#" data-reply="${m.id}" style="color:inherit">↩ رد</a> · <a href="#" data-react="${m.id}" style="color:inherit">😊</a>${mine && m.kind === "text" ? ` · <a href="#" data-edit="${m.id}" style="color:inherit">✏️ تعديل</a>` : ""}</span>`;
      const rx = state.reactions.filter(r => r.message_id === m.id);
      const rxHtml = rx.length ? `<div style="margin-top:2px">${[...new Set(rx.map(r => r.emoji))].map(e =>
        `<span style="background:rgba(0,0,0,.08);border-radius:12px;padding:1px 7px;font-size:.9em">${e}${rx.filter(r => r.emoji === e).length > 1 ? " " + rx.filter(r => r.emoji === e).length : ""}</span>`).join(" ")}</div>` : "";
      const picker = state.reactFor === m.id
        ? `<div style="margin-top:4px;font-size:22px">${["👍", "❤️", "😂", "😮", "😢", "🙏"].map(e =>
            `<a href="#" data-emoji="${e}" data-msg="${m.id}" style="text-decoration:none;padding:2px">${e}</a>`).join("")}</div>` : "";
      return `<div class="msg ${mine ? "me" : "them"}">${quote}${inner}${rxHtml}${picker}<div class="time">${time}${edited}${ticks}${actions}</div></div>`;
    }).join("") || `<p class="muted" style="text-align:center">ابدأ المحادثة 👋</p>`;
}
function markDelivered() {
  if (!state.me) return;
  sb.from("chat_messages").update({ delivered_at: new Date().toISOString() })
    .eq("recipient_id", state.me.id).is("delivered_at", null)
    .then(() => {}, () => {});
}
function markRead() {
  if (state.chatWith) {
    state.summary[state.chatWith.id] = { ...(state.summary[state.chatWith.id] || {}), unread: 0 };
    updateAppBadge();
  }
  const unread = state.messages.filter(m => m.recipient_id === state.me.id && !m.read_at);
  if (unread.length) {
    const now = new Date().toISOString();
    unread.forEach(m => { m.read_at = now; m.delivered_at = m.delivered_at || now; });
    sb.from("chat_messages").update({ read_at: now, delivered_at: now })
      .eq("recipient_id", state.me.id).eq("sender_id", state.chatWith.id).is("read_at", null)
      .then(() => {}, () => {});
  }
}
async function refreshChat() {
  if (!state.chatWith) return;
  await loadMessages();
  markRead();
  const box = document.querySelector("#msgs");
  if (!box) return render();
  box.innerHTML = messagesHtml();
  wireMsgActions();
  requestAnimationFrame(() => scrollTo(0, document.body.scrollHeight));
}
function wireMsgActions() {
document.querySelectorAll("[data-reply]").forEach(a => a.onclick = (e) => {
  e.preventDefault();
  state.replyTo = state.messages.find(m => m.id === a.dataset.reply) || null;
  state.editing = null; render();
});
document.querySelectorAll("[data-react]").forEach(a => a.onclick = (e) => {
  e.preventDefault();
  state.reactFor = state.reactFor === a.dataset.react ? null : a.dataset.react;
  refreshChat();
});
document.querySelectorAll("[data-emoji]").forEach(a => a.onclick = async (e) => {
  e.preventDefault();
  const mine = state.reactions.find(r => r.message_id === a.dataset.msg && r.user_id === state.me.id);
  if (mine && mine.emoji === a.dataset.emoji)
    await sb.from("chat_reactions").delete().eq("id", mine.id);
  else
    await sb.from("chat_reactions").upsert(
      { message_id: a.dataset.msg, user_id: state.me.id, emoji: a.dataset.emoji },
      { onConflict: "message_id,user_id" });
  state.reactFor = null; refreshChat();
});
document.querySelectorAll("[data-edit]").forEach(a => a.onclick = (e) => {
  e.preventDefault();
  state.editing = state.messages.find(m => m.id === a.dataset.edit) || null;
  state.replyTo = null; render();
});
}
async function viewChat() {
  await loadMessages();
  markRead();
  $("#app").innerHTML = `<div class="card">
    <div class="row" style="cursor:default"><span style="display:flex;align-items:center">
      <span class="avatar">${esc(state.chatWith.name[0] || "؟")}</span><b>${esc(state.chatWith.name)}</b></span>
      <span><button class="btn ghost" id="call" style="width:auto;margin:0">📞</button> <button class="btn ghost" id="vcall" style="width:auto;margin:0">🎥</button> <button class="btn ghost" id="back" style="width:auto;margin:0">رجوع</button></span></div>
    <div id="msgs">${messagesHtml()}</div></div>`;
  $("#back").onclick = () => { state.chatWith = null; state.replyTo = null; state.editing = null; render(); };
  $("#call").onclick = () => startCall(state.chatWith,false);
  $("#vcall").onclick = () => startCall(state.chatWith,true);
  const bar = state.editing
    ? `<div style="background:#fff8e1;padding:6px 12px;font-size:.9em;display:flex;justify-content:space-between"><span>✏️ عم تعدّل رسالتك</span><a href="#" id="cancelbar">إلغاء</a></div>`
    : state.replyTo
    ? `<div style="background:#e8f5e9;padding:6px 12px;font-size:.9em;display:flex;justify-content:space-between"><span>↩ رد على: ${esc(msgSnippet(state.replyTo))}</span><a href="#" id="cancelbar">إلغاء</a></div>`
    : "";
  $("#composer").innerHTML = `${bar}<div class="composer">
    <button class="iconbtn" id="photo" title="صورة">📷</button>
    <button class="iconbtn" id="voice" title="رسالة صوتية">🎤</button>
    <input id="text" placeholder="اكتب رسالة…" value="${state.editing ? esc(state.editing.body || "") : esc(state.draft || "")}">
    <button class="iconbtn" id="send" title="إرسال">➤</button>
    <input type="file" id="file" accept="image/*" hidden></div>`;
  const cancel = $("#cancelbar");
  if (cancel) cancel.onclick = (e) => { e.preventDefault(); state.replyTo = null; state.editing = null; render(); };
  wireMsgActions();
  $("#text").oninput = () => { if (!state.editing) state.draft = $("#text").value; };
  requestAnimationFrame(() => {
    const last = document.querySelector("#msgs .msg:last-of-type");
    if (last) last.scrollIntoView({ block: "end" });
    scrollTo(0, document.body.scrollHeight);
  });
  const sendMsg = async (kind, body, media) => {
    const row = { sender_id: state.me.id, recipient_id: state.chatWith.id, kind, body, media };
    if (state.replyTo) row.reply_to = state.replyTo.id;
    const { error } = await sb.from("chat_messages").insert(row);
    if (error) return toast("خطأ: " + error.message);
    state.replyTo = null; state.draft = "";
    notifyPush(state.chatWith.id, kind);
    render();
  };
  $("#send").onclick = async () => {
    const t = $("#text").value.trim(); if (!t) return;
    if (state.editing) {
      const { error } = await sb.from("chat_messages")
        .update({ body: t, edited_at: new Date().toISOString() })
        .eq("id", state.editing.id).eq("sender_id", state.me.id);
      if (error) return toast("خطأ: " + error.message);
      state.editing = null; toast("تعدّلت الرسالة ✏️"); render(); return;
    }
    sendMsg("text", t, null);
  };
  $("#text").onkeydown = e => { if (e.key === "Enter") $("#send").onclick(); };
  $("#photo").onclick = () => $("#file").click();
  $("#file").onchange = async () => {
    const f = $("#file").files[0]; if (!f) return;
    const img = new Image(); img.src = URL.createObjectURL(f);
    await img.decode();
    const scale = Math.min(1, 1000 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = img.width * scale; c.height = img.height * scale;
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    sendMsg("image", null, c.toDataURL("image/jpeg", 0.75));
  };
  let recorder = null, chunks = [];
  $("#voice").onclick = async () => {
    if (recorder && recorder.state === "recording") { recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorder = new MediaRecorder(stream); chunks = [];
      recorder.ondataavailable = e => chunks.push(e.data);
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        $("#voice").classList.remove("rec"); $("#voice").textContent = "🎤";
        const reader = new FileReader();
        reader.onload = () => sendMsg("audio", null, reader.result);
        reader.readAsDataURL(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.start();
      $("#voice").classList.add("rec"); $("#voice").textContent = "⏹";
      toast("عم تسجّل… اضغط مرة تانية للإرسال");
    } catch { toast("ما قدرت أوصل للميكروفون"); }
  };
}
function subscribe() {
  sb.channel("gado")
    .on("postgres_changes", { event: "*", schema: "public", table: "chat_messages" }, () => { markDelivered(); if (state.chatWith) refreshChat(); refreshUnreadUI(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "chat_reactions" }, () => { if (state.chatWith) refreshChat(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "chat_users" }, () => { if (!state.chatWith) render(); })
    .subscribe();
}
const urlB64ToUint8 = (s) => {
  const pad = "=".repeat((4 - s.length % 4) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
};
async function enablePush() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return toast("هذا المتصفح لا يدعم إشعارات الهاتف — افتح الرابط في Chrome");
    const reg = await navigator.serviceWorker.register("sw.js");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return toast("لم يُسمح بالإشعارات");
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub) { try { await sub.unsubscribe(); } catch {} }
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(VAPID_PUBLIC_KEY) });
    const { error } = await sb.from("chat_push").upsert(
      { user_id: state.me.id, endpoint: sub.endpoint, subscription: sub.toJSON() }, { onConflict: "endpoint" });
    if (error) return toast("خطأ: " + error.message);
    toast("تفعّلت إشعارات الهاتف 🔔");
    await notifyPush(state.me.id, "text");
  } catch (e) { toast("خطأ: " + e.message); }
}
async function notifyPush(recipientId, kind) {
  try {
    await sb.functions.invoke("send-chat-push", { body: {
      recipient_id: recipientId, title: state.me.name,
      body: kind === "image" ? "📷 صورة" : kind === "audio" ? "🎤 رسالة صوتية" : kind === "call" ? "📞 مكالمة واردة — افتح Gado للرد" : kind === "vcall" ? "🎥 مكالمة فيديو واردة — افتح Gado للرد" : "رسالة جديدة" } });
  } catch {}
}
if (state.me) subscribe();
render();

window.openViewer = function(src){
  const v=document.createElement('div');
  v.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.95);z-index:200;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px';
  v.innerHTML=`<img src="${src}" style="max-width:96%;max-height:78%;border-radius:10px">
  <div style="display:flex;gap:10px">
    <a href="${src}" download="gado-photo.jpg" style="background:#fff;color:#111;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:bold">⬇ تنزيل الصورة</a>
    <button id="vshare" style="background:#2e7d32;color:#fff;padding:10px 18px;border-radius:10px;border:0;font-weight:bold">مشاركة</button>
    <button id="vclose" style="background:#444;color:#fff;padding:10px 18px;border-radius:10px;border:0;font-weight:bold">إغلاق</button>
  </div>`;
  document.body.appendChild(v);
  v.querySelector('#vclose').onclick=()=>v.remove();
  v.onclick=e=>{ if(e.target===v) v.remove(); };
  v.querySelector('#vshare').onclick=async()=>{
    try{
      const blob=await (await fetch(src)).blob();
      const file=new File([blob],'gado-photo.jpg',{type:blob.type});
      if(navigator.canShare && navigator.canShare({files:[file]})) await navigator.share({files:[file]});
      else if(navigator.share) await navigator.share({title:'Gado'});
      else toast('المشاركة غير متاحة على هذا الجهاز');
    }catch{}
  };
};

// ===== مكالمة صوتية WebRTC =====
let pc=null, localStream=null, callWith=null, callChan=null, callChanReady=null, pendingIce=[];
let callId=null, callRole=null, ringing=false, offerTimer=null, ringTimeout=null, disconnectTimer=null;
let localIce=[], lastOffer=null, iceRestarted=false;
const rtcConfig={iceServers:[
  {urls:'stun:stun.l.google.com:19302'},
  {urls:'stun:stun1.l.google.com:19302'},
  {urls:'stun:openrelay.metered.ca:80'},
  // TURN عام مجاني: يمرّر الصوت/الفيديو مشفّراً (DTLS) حين يمنع NAT الشبكة الاتصال المباشر
  {urls:'turn:openrelay.metered.ca:80',username:'openrelayproject',credential:'openrelayproject'},
  {urls:'turn:openrelay.metered.ca:443',username:'openrelayproject',credential:'openrelayproject'},
  {urls:'turn:openrelay.metered.ca:443?transport=tcp',username:'openrelayproject',credential:'openrelayproject'},
  {urls:'turns:openrelay.metered.ca:443?transport=tcp',username:'openrelayproject',credential:'openrelayproject'},
  {urls:'turn:turn.anyfirewall.com:443?transport=tcp',username:'webrtc',credential:'webrtc'}
],iceCandidatePoolSize:4};
function callErrorText(e){
  const n=e&&e.name||'';
  if(n==='NotAllowedError'||n==='SecurityError')return 'رفض الهاتف إذن الميكروفون/الكاميرا. فعّل الإذن من إعدادات المتصفح لهذا الموقع ثم حاول مجدداً.';
  if(n==='NotFoundError'||n==='OverconstrainedError')return 'ما وجد الهاتف ميكروفوناً أو كاميرا متاحة للمكالمة.';
  if(n==='NotReadableError'||n==='AbortError')return 'الميكروفون أو الكاميرا مشغولان بتطبيق آخر. سكّره وحاول مجدداً.';
  return 'تعذّر بدء المكالمة: '+((e&&e.message)||'سبب غير معروف')+'. تأكد من الاتصال وحاول مجدداً.';
}
function clearCallTimers(){
  if(offerTimer){clearInterval(offerTimer);offerTimer=null;}
  if(ringTimeout){clearTimeout(ringTimeout);ringTimeout=null;}
  if(disconnectTimer){clearTimeout(disconnectTimer);disconnectTimer=null;}
}
function callUI(text,buttons){
  let v=document.getElementById('callui');
  if(!v){v=document.createElement('div');v.id='callui';document.body.appendChild(v);}
  // في مكالمة الفيديو تبقى الواجهة شفافة أسفل الشاشة حتى لا تغطي صورة الطرف الآخر
  v.style.cssText=wantVideo
    ? 'position:fixed;left:0;right:0;bottom:0;background:rgba(10,16,40,.55);color:#fff;z-index:300;display:flex;flex-direction:column;align-items:center;gap:12px;font-size:19px;text-align:center;padding:14px'
    : 'position:fixed;inset:0;background:#122048;color:#fff;z-index:300;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;font-size:22px;text-align:center;padding:20px';
  v.innerHTML=`${wantVideo?'':'<div style="font-size:64px">📞</div>'}<div id="callstatus">${text}</div><div style="display:flex;gap:14px;flex-wrap:wrap;justify-content:center">${buttons}</div>`;
  return v;
}
function closeCallUI(){const v=document.getElementById('callui');if(v)v.remove();}
function callControls(){
  return `<button id="mute" style="background:#37474f;color:#fff;padding:12px 20px;border-radius:14px;border:0;font-size:18px">🔇 كتم</button>
  <button id="tovideo" style="background:#37474f;color:#fff;padding:12px 20px;border-radius:14px;border:0;font-size:18px">🎥 فيديو</button>
  <button id="speaker" style="background:#37474f;color:#fff;padding:12px 20px;border-radius:14px;border:0;font-size:18px">🔊 مكبر</button>
  <button id="hang" style="background:#c62828;color:#fff;padding:12px 20px;border-radius:14px;border:0;font-size:18px">إنهاء</button>`;
}
function wireCallControls(){
  const hang=document.getElementById('hang'); if(hang)hang.onclick=()=>endCall(true);
  const mute=document.getElementById('mute');
  if(mute)mute.onclick=()=>{
    if(!localStream)return;
    const t=localStream.getAudioTracks()[0]; if(!t)return;
    t.enabled=!t.enabled;
    mute.textContent=t.enabled?'🔇 كتم':'🎤 إلغاء الكتم';
    mute.style.background=t.enabled?'#37474f':'#c62828';
  };
  const tv=document.getElementById('tovideo');
  if(tv)tv.onclick=async()=>{
    if(wantVideo){toast('المكالمة فيديو أصلاً');return;}
    try{
      const vs=await navigator.mediaDevices.getUserMedia({video:true});
      const vt=vs.getVideoTracks()[0];
      localStream.addTrack(vt);
      if(pc)pc.addTrack(vt,localStream);
      wantVideo=true;
      const lv=document.createElement('video');lv.autoplay=true;lv.muted=true;lv.playsInline=true;lv.id='localVideo';lv.srcObject=localStream;
      lv.style.cssText='position:fixed;bottom:110px;left:14px;width:110px;height:150px;object-fit:cover;border-radius:12px;z-index:295;border:2px solid #fff';
      document.body.appendChild(lv);
      if(callWith)signal(callWith.id,{type:'video-on'});
      toast('تحولت المكالمة لفيديو 🎥');
    }catch{toast('ما قدرت شغّل الكاميرا');}
  };
  const sp=document.getElementById('speaker');
  if(sp)sp.onclick=async()=>{
    const a=document.getElementById('remoteAudio');
    try{
      if(a&&a.setSinkId){
        const devs=await navigator.mediaDevices.enumerateDevices();
        const outs=devs.filter(d=>d.kind==='audiooutput');
        const bt=outs.find(d=>/bluetooth|headset|سماعة/i.test(d.label));
        const target=bt||outs[0];
        if(target){await a.setSinkId(target.deviceId);toast('الصوت على: '+(target.label||'الجهاز الافتراضي'));return;}
      }
      toast('اختيار مخرج الصوت من إعدادات الهاتف/البلوتوث');
    }catch{toast('اختيار مخرج الصوت من إعدادات الهاتف/البلوتوث');}
  };
}
let wantVideo=false;
async function setupPC(peerId){
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)
    throw Object.assign(new Error('المتصفح لا يدعم المكالمات — افتح Gado في Chrome'),{name:'NotSupportedError'});
  // إذن الميكروفون/الكاميرا أولاً، حتى تظهر رسالة واضحة قبل أي إشارة للطرف الآخر
  localStream=await navigator.mediaDevices.getUserMedia({
    audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},
    video:wantVideo?{facingMode:'user'}:false});
  pc=new RTCPeerConnection(rtcConfig);
  // لا نمسح pendingIce: مرشحات الطرف الآخر قد تصل أثناء الرنين قبل الرد
  localStream.getTracks().forEach(t=>pc.addTrack(t,localStream));
  const audio=document.createElement(wantVideo?'video':'audio');audio.autoplay=true;audio.playsInline=true;audio.id='remoteAudio';
  if(wantVideo)audio.style.cssText='position:fixed;inset:0;width:100%;height:100%;object-fit:cover;z-index:290;background:#000';
  document.body.appendChild(audio);
  if(wantVideo){const lv=document.createElement('video');lv.autoplay=true;lv.muted=true;lv.playsInline=true;lv.id='localVideo';lv.srcObject=localStream;
  lv.style.cssText='position:fixed;bottom:150px;left:14px;width:110px;height:150px;object-fit:cover;border-radius:12px;z-index:295;border:2px solid #fff';
  document.body.appendChild(lv);}
  pc.ontrack=e=>{
    if(e.streams&&e.streams[0])audio.srcObject=e.streams[0];
    else{ if(!audio.srcObject)audio.srcObject=new MediaStream(); audio.srcObject.addTrack(e.track); }
    audio.play&&audio.play().catch(()=>{});
  };
  pc.onicecandidate=e=>{
    if(e.candidate){localIce.push(e.candidate);signal(peerId,{type:'ice',candidate:e.candidate});}
  };
  pc.onconnectionstatechange=()=>{
    if(!pc)return;
    const st=pc.connectionState, status=document.getElementById('callstatus');
    if(st==='connected'){
      clearCallTimers();
      if(status&&callWith)status.textContent='مكالمة مع '+callWith.name+' ✓';
    }else if(st==='disconnected'){
      // انقطاع مؤقت شائع على شبكات الهاتف: ننتظر ولا ننهي فوراً
      if(status)status.textContent='ضعف الاتصال… عم نحاول نرجع';
      if(disconnectTimer)clearTimeout(disconnectTimer);
      disconnectTimer=setTimeout(()=>{ if(pc&&pc.connectionState==='disconnected')restartIce(peerId); },6000);
    }else if(st==='failed'){
      restartIce(peerId);
    }else if(st==='closed'){
      endCall(false);
    }
  };
}
async function restartIce(peerId){
  if(!pc)return;
  if(iceRestarted||callRole!=='caller'){
    toast('فشل الاتصال بين الهاتفين، غالباً بسبب شبكة أحد الطرفين. جرّب على Wi-Fi أو أعد الاتصال.');
    endCall(true);return;
  }
  iceRestarted=true;
  const status=document.getElementById('callstatus');
  if(status)status.textContent='عم نعيد محاولة الربط…';
  try{
    const offer=await pc.createOffer({iceRestart:true});
    await pc.setLocalDescription(offer);
    signal(peerId,{type:'reoffer',sdp:offer});
    disconnectTimer=setTimeout(()=>{
      if(pc&&pc.connectionState!=='connected'){
        toast('فشل الاتصال بين الهاتفين، غالباً بسبب شبكة أحد الطرفين. جرّب على Wi-Fi أو أعد الاتصال.');
        endCall(true);
      }
    },15000);
  }catch{ toast('فشل الاتصال بين الهاتفين. أعد الاتصال.'); endCall(true); }
}
function signal(to,payload){
  if(!callChan)listenCalls();
  const send=()=>callChan.send({type:'broadcast',event:'call',
    payload:{from:state.me.id,fromName:state.me.name,to,callId,...payload}});
  // لا نرسل قبل اكتمال اشتراك القناة حتى لا تضيع الإشارة
  if(callChanReady)callChanReady.then(send).catch(()=>{});
  else send();
}
async function startCall(user,video=false){
  if(pc||ringing)return toast('في مكالمة قائمة أصلاً');
  wantVideo=video; callWith=user; callRole='caller'; ringing=true;
  callId=Math.random().toString(36).slice(2)+Date.now();
  pendingIce=[]; localIce=[]; iceRestarted=false;
  try{
    listenCalls();
    await setupPC(user.id);
    const offer=await pc.createOffer();await pc.setLocalDescription(offer);
    lastOffer=offer;
    const sendOffer=()=>{
      signal(user.id,{type:'offer',sdp:lastOffer,video:wantVideo});
      // إعادة إرسال المرشحات لمن فتح التطبيق متأخراً من الإشعار
      localIce.forEach(c=>signal(user.id,{type:'ice',candidate:c}));
    };
    sendOffer();
    notifyPush(user.id,wantVideo?'vcall':'call');
    // البث لحظي: نكرر العرض أثناء الرنين حتى يصل لمن يفتح التطبيق من الإشعار
    offerTimer=setInterval(()=>{ if(ringing&&callRole==='caller')sendOffer(); },4000);
    ringTimeout=setTimeout(()=>{
      toast('ما ردّ الطرف الآخر. يمكن التطبيق مسكّر عنده أو الإشعارات غير مفعّلة.');
      endCall(true);
    },45000);
    callUI(`عم تتصل بـ ${esc(user.name)}…`,`<button id="hang" style="background:#c62828;color:#fff;padding:14px 28px;border-radius:14px;border:0;font-size:20px">إنهاء</button>`);
    document.getElementById('hang').onclick=()=>endCall(true);
  }catch(e){toast(callErrorText(e));endCall(false);}
}
async function acceptCall(from,fromName,sdp,video=false){
  if(pc)return;
  wantVideo=video; callWith={id:from,name:fromName}; callRole='callee'; ringing=false;
  clearCallTimers(); iceRestarted=false;
  try{
    await setupPC(from);
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    for(const c of pendingIce)await pc.addIceCandidate(c).catch(()=>{});
    pendingIce=[];
    const ans=await pc.createAnswer();await pc.setLocalDescription(ans);
    signal(from,{type:'answer',sdp:ans});
    // مرشحاتنا التي تولّدت قبل إرسال الجواب تصل تباعاً عبر onicecandidate
    ringTimeout=setTimeout(()=>{
      if(pc&&pc.connectionState!=='connected'){
        toast('ما اكتمل الربط بين الهاتفين، غالباً بسبب الشبكة. جرّبا على Wi-Fi أو أعيدا الاتصال.');
        endCall(true);
      }
    },30000);
    callUI(`مكالمة مع ${esc(fromName)}`,callControls());
    wireCallControls();
  }catch(e){toast(callErrorText(e));signal(from,{type:'reject'});endCall(false);}
}
function endCall(notify){
  clearCallTimers();
  if(notify&&callWith)signal(callWith.id,{type:'hangup'});
  if(pc){pc.onconnectionstatechange=null;pc.close();pc=null;}
  if(localStream){localStream.getTracks().forEach(t=>t.stop());localStream=null;}
  const a=document.getElementById('remoteAudio');if(a)a.remove();const lv=document.getElementById('localVideo');if(lv)lv.remove();
  callWith=null;callId=null;callRole=null;ringing=false;pendingIce=[];localIce=[];lastOffer=null;wantVideo=false;
  closeCallUI();
}
function listenCalls(){
  if(callChan)return;
  callChan=sb.channel('gado-calls',{config:{broadcast:{self:false}}});
  callChanReady=new Promise(resolve=>{
    callChan.subscribe(status=>{ if(status==='SUBSCRIBED')resolve(); });
  });
  callChan.on('broadcast',{event:'call'},async({payload:p})=>{
    if(!state.me||p.to!==state.me.id)return;
    if(p.type==='offer'){
      if(ringing&&callId&&p.callId===callId)return; // عرض مكرر أثناء الرنين
      if(pc||ringing){signal(p.from,{type:'busy',callId:p.callId});return;}
      callId=p.callId||null; callRole='callee'; ringing=true;
      callWith={id:p.from,name:p.fromName}; wantVideo=!!p.video; pendingIce=[];
      callUI(`${p.video?'🎥':'📞'} ${esc(p.fromName)} عم يتصل فيك`,
        `<button id="ans" style="background:#2e7d32;color:#fff;padding:14px 28px;border-radius:14px;border:0;font-size:20px">رد</button>
         <button id="rej" style="background:#c62828;color:#fff;padding:14px 28px;border-radius:14px;border:0;font-size:20px">رفض</button>`);
      document.getElementById('ans').onclick=()=>acceptCall(p.from,p.fromName,p.sdp,p.video);
      document.getElementById('rej').onclick=()=>{signal(p.from,{type:'reject'});endCall(false);};
      if(ringTimeout)clearTimeout(ringTimeout);
      ringTimeout=setTimeout(()=>{ toast('فاتتك مكالمة من '+p.fromName); endCall(false); },45000);
      return;
    }
    // إشارات مكالمة أخرى/قديمة لا تخص المكالمة الحالية
    if(callId&&p.callId&&p.callId!==callId)return;
    if(p.type==='answer'&&pc&&callRole==='caller'){
      ringing=false; clearCallTimers();
      try{await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));}catch{return;}
      for(const c of pendingIce)await pc.addIceCandidate(c).catch(()=>{});
      pendingIce=[];
      localIce.forEach(c=>signal(p.from,{type:'ice',candidate:c}));
      ringTimeout=setTimeout(()=>{
        if(pc&&pc.connectionState!=='connected'){
          toast('ما اكتمل الربط بين الهاتفين، غالباً بسبب الشبكة. جرّبا على Wi-Fi أو أعيدا الاتصال.');
          endCall(true);
        }
      },30000);
      if(callWith){callUI(`مكالمة مع ${esc(callWith.name)}`,callControls());wireCallControls();}
    }else if(p.type==='ice'){
      if(pc&&pc.remoteDescription)await pc.addIceCandidate(p.candidate).catch(()=>{});
      else if(ringing||pc)pendingIce.push(p.candidate);
    }else if(p.type==='video-on'&&pc){
      toast('حوّل الطرف المكالمة لفيديو 🎥');
      if(!wantVideo){
        wantVideo=true;
        const old=document.getElementById('remoteAudio');
        const v=document.createElement('video');v.autoplay=true;v.playsInline=true;v.id='remoteAudio';
        v.style.cssText='position:fixed;inset:0;width:100%;height:100%;object-fit:cover;z-index:290;background:#000';
        if(old){v.srcObject=old.srcObject;old.replaceWith(v);}else document.body.appendChild(v);
        if(callWith){callUI(`مكالمة مع ${esc(callWith.name)}`,callControls());wireCallControls();}
      }
      const offer=await pc.createOffer();await pc.setLocalDescription(offer);signal(p.from,{type:'reoffer',sdp:offer});
    }else if(p.type==='reoffer'&&pc){
      try{
        await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
        const ans=await pc.createAnswer();await pc.setLocalDescription(ans);
        signal(p.from,{type:'reanswer',sdp:ans});
      }catch{}
    }else if(p.type==='reanswer'&&pc){
      try{await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));}catch{}
    }else if(p.type==='hangup'||p.type==='reject'||p.type==='busy'){
      const wasRinging=ringing&&!pc;
      toast(p.type==='busy'?'الطرف مشغول بمكالمة أخرى'
        :p.type==='reject'?'رفض الطرف المكالمة'
        :wasRinging?'أنهى الطرف الاتصال قبل الرد':'انتهت المكالمة');
      endCall(false);
    }
  });
}
if(state.me)listenCalls();
