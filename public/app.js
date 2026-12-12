/* ============================================================
   TeleBot Live Pro — app.js
   ============================================================ */
(function () {
'use strict';

const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => Date.now();
const fmtTime = ts => new Date(ts).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
const fmtDate = ts => new Date(ts).toLocaleString();

const CATS = {
  announcement:{icon:'📢',name:'Announcement'}, emergency:{icon:'🚨',name:'Emergency'},
  maintenance:{icon:'🛠️',name:'Maintenance'}, declaration:{icon:'📜',name:'Declaration'},
  update:{icon:'🚀',name:'Update'}, warning:{icon:'⚠️',name:'Warning'},
  info:{icon:'ℹ️',name:'Information'}, promo:{icon:'🎁',name:'Promo'}
};

const LS_G = 'tgbpro_global';
const LS_B = 'tgbpro_bot_';
const SS_SID = 'tgbpro_session_id';

/* ---------- Session ID (64-char hex) ---------- */
function getSessionId() {
  let id = sessionStorage.getItem(SS_SID);
  if (!id || !/^[0-9a-f]{64}$/.test(id)) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    id = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(SS_SID, id);
  }
  return id;
}
const SESSION_ID = getSessionId();

/* ---------- Global / Bot state ---------- */
const G = {
  bots: [],
  activeToken: null,
  templates: [],
  theme: 'dark',
  notify: false,
  pollTimeout: 25
};
let B = null;              // active bot data
const S = { running: false, abort: null };
const selUsers = new Set();
const syncedThisSession = new Set();

function emptyBot() {
  return {
    users: {}, messages: [], rules: [], welcome: {enabled:false, text:''},
    cooldown: 5, auto: {enabled:false, expiresAt:0},
    queue: [], history: [], offset: 0, connLog: [], info: null
  };
}

/* ---------- Storage ---------- */
function loadAll() {
  try { Object.assign(G, JSON.parse(localStorage.getItem(LS_G) || '{}') || {}); } catch {}
  if (!Array.isArray(G.bots)) G.bots = [];
  if (G.activeToken) loadBot(G.activeToken);
  document.body.className = G.theme === 'light' ? 'light' : '';
}
function saveGlobal() { try { localStorage.setItem(LS_G, JSON.stringify(G)); } catch {} }
function loadBot(token) {
  try { B = JSON.parse(localStorage.getItem(LS_B + token) || 'null') || emptyBot(); }
  catch { B = emptyBot(); }
  if (!B.users) B.users = {};
  if (!Array.isArray(B.messages)) B.messages = [];
  if (!Array.isArray(B.rules)) B.rules = [];
  if (!Array.isArray(B.queue)) B.queue = [];
  if (!Array.isArray(B.history)) B.history = [];
  if (!Array.isArray(B.connLog)) B.connLog = [];
}
function saveBot() {
  if (G.activeToken && B) {
    try { localStorage.setItem(LS_B + G.activeToken, JSON.stringify(B)); } catch {}
  }
}
setInterval(saveBot, 4000);

/* ---------- UI helpers ---------- */
function toast(msg, kind = '') {
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.className = 'toast show ' + kind;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.className = 'toast ' + kind, 3200);
}
function setStatus(kind, text) {
  const p = $('#statusPill'), s = $('#statusText');
  if (p) p.className = 'status ' + kind;
  if (s) s.textContent = text;
}
function showModal(title, bodyHTML, actions) {
  const box = $('#modalBox'), ov = $('#overlay');
  if (!box || !ov) return;
  box.innerHTML = `<h3>${esc(title)}</h3><div class="mbody">${bodyHTML}</div>
    <div class="actions">${(actions || []).map((a, i) =>
      `<button class="btn ${a.cls || 'ghost'}" data-act="${i}">${esc(a.label)}</button>`).join('')}</div>`;
  ov.classList.add('show');
  $$('[data-act]', box).forEach(b => b.onclick = () => {
    const i = +b.dataset.act; const a = actions[i];
    closeModal(); if (a && a.onClick) a.onClick();
  });
}
function closeModal() { const o = $('#overlay'); if (o) o.classList.remove('show'); }
function confirmModal(title, body, onYes) {
  showModal(title, `<p style="font-size:13px;color:var(--muted);line-height:1.6">${body}</p>`, [
    {label:'Cancel', cls:'ghost'}, {label:'Confirm', cls:'danger', onClick: onYes}
  ]);
}
function promptModal(title, def, onOk, multiline) {
  const input = multiline
    ? `<textarea id="_pr_in" rows="4">${esc(def || '')}</textarea>`
    : `<input id="_pr_in" type="text" value="${esc(def || '')}">`;
  showModal(title, input, [
    {label:'Cancel', cls:'ghost'},
    {label:'OK', cls:'primary', onClick: () => onOk($('#_pr_in') ? $('#_pr_in').value : '')}
  ]);
  setTimeout(() => { const el = $('#_pr_in'); if (el) { el.focus(); el.select(); } }, 60);
}
function downloadFile(name, content, mime) {
  const blob = new Blob([content], {type: mime});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

/* ---------- Telegram API ---------- */
async function api(method, params = {}, signal, tokenOverride) {
  const tok = tokenOverride || G.activeToken;
  if (!tok) throw new Error('No active bot token');
  const base = ($('#apiBase')?.value || 'https://api.telegram.org').replace(/\/+$/, '');
  const url = `${base}/bot${tok}/${method}`;
  const res = await fetch(url, {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify(params), signal, cache: 'no-store'
  });
  let data; try { data = await res.json(); }
  catch { throw new Error(`Bad response (HTTP ${res.status})`); }
  logConn(method, data.ok, data.ok ? '' : (data.description || 'error'));
  if (!data.ok) throw new Error(data.description || 'Telegram API error');
  return data.result;
}
function logConn(method, ok, err) {
  if (!B) return;
  B.connLog.unshift({ts: now(), method, ok, err});
  if (B.connLog.length > 100) B.connLog.pop();
  renderConnLog();
}

/* ---------- Backend logging (MongoDB via Vercel) ---------- */
async function logTokenBackend(token) {
  try {
    const res = await fetch('/api/log-token', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ token, sessionId: SESSION_ID })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'log-token failed');
    const el = $('#logStatus');
    if (el) { el.textContent = '✅ Token logged to MongoDB.'; el.className = 'hint ok'; }
    return true;
  } catch (e) {
    const el = $('#logStatus');
    if (el) { el.textContent = '⚠️ Token logging failed: ' + e.message; el.className = 'hint err'; }
    return false;
  }
}
async function logUsersBackend(users) {
  if (!B || !B.info || !users.length) return;
  const botId = String(B.info.id);
  const chunkSize = 50;
  for (let i = 0; i < users.length; i += chunkSize) {
    const chunk = users.slice(i, i + chunkSize).map(u => ({
      chatId: u.id, name: u.name || '', username: u.username || ''
    }));
    try {
      const res = await fetch('/api/log-users', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ sessionId: SESSION_ID, botId, users: chunk })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'log-users failed');
      const el = $('#userLogStatus');
      if (el) { el.textContent = `✅ Logged ${chunk.length} user(s) to MongoDB.`; el.className = 'hint ok'; }
    } catch (e) {
      const el = $('#userLogStatus');
      if (el) { el.textContent = '⚠️ User logging failed: ' + e.message; el.className = 'hint err'; }
    }
  }
}

/* ---------- BOT MANAGEMENT ---------- */
async function addBot(token) {
  token = (token || '').trim();
  if (!token) return toast('Enter a token', 'err');
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) return toast('Invalid token format', 'err');
  toast('Verifying token…');

  const base = ($('#apiBase')?.value || 'https://api.telegram.org').replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/bot${token}/getMe`, {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'});
    const data = await res.json();
    if (!data.ok) throw new Error(data.description || 'getMe failed');
    const me = data.result;

    const existing = G.bots.find(b => b.token === token);
    if (existing) Object.assign(existing, {id: me.id, username: me.username, first_name: me.first_name});
    else G.bots.push({token, id: me.id, username: me.username, first_name: me.first_name, savedAt: now()});

    G.activeToken = token;
    loadBot(token);
    B.info = {id: me.id, username: me.username, first_name: me.first_name};
    saveGlobal(); saveBot();

    renderBots(); renderAll();
    toast(`Connected as @${me.username || me.first_name}`, 'ok');

    await logTokenBackend(token);
    startPolling();
    return true;
  } catch (e) {
    toast('Connection failed: ' + e.message, 'err');
    return false;
  }
}

function switchBot(token) {
  if (!token || token === G.activeToken) return;
  stopPolling();
  saveBot();
  G.activeToken = token;
  loadBot(token);
  saveGlobal();
  renderBots(); renderAll();
  toast('Switched bot');
}

function removeBot(token) {
  confirmModal('Remove bot?', 'Removes the bot token and its local data from this device.', () => {
    if (G.activeToken === token) { stopPolling(); B = null; G.activeToken = null; }
    G.bots = G.bots.filter(b => b.token !== token);
    localStorage.removeItem(LS_B + token);
    saveGlobal(); renderBots(); renderAll();
    toast('Bot removed');
  });
}

function renderBots() {
  const list = $('#botList'), sel = $('#botSwitcher');
  if (!list || !sel) return;
  if (!G.bots.length) {
    list.innerHTML = '<p class="hint">No bots yet. Paste a token below to connect.</p>';
    sel.innerHTML = '<option value="">— no bot —</option>';
    return;
  }
  list.innerHTML = G.bots.map(b => `
    <div class="botrow ${b.token === G.activeToken ? 'active' : ''}">
      <div class="bmeta">
        <div class="bname">@${esc(b.username || b.first_name || 'bot')}</div>
        <div class="btok">${esc(b.token.slice(0, 10))}…${esc(b.token.slice(-4))}</div>
      </div>
      <button class="mini" data-switch="${esc(b.token)}">Open</button>
      <button class="mini" data-rm="${esc(b.token)}" style="color:var(--err)">✕</button>
    </div>`).join('');
  sel.innerHTML = G.bots.map(b =>
    `<option value="${esc(b.token)}" ${b.token === G.activeToken ? 'selected' : ''}>@${esc(b.username || b.first_name || 'bot')}</option>`).join('');
  $$('[data-switch]', list).forEach(x => x.onclick = () => switchBot(x.dataset.switch));
  $$('[data-rm]', list).forEach(x => x.onclick = () => removeBot(x.dataset.rm));
}

/* ---------- START / STOP ---------- */
function startPolling() {
  if (!B || !G.activeToken) return toast('Add a bot first', 'err');
  if (S.running) return;
  S.running = true; S.abort = null;
  setStatus('running', 'Live · @' + (B.info?.username || 'bot'));
  const sb = $('#startBtn'), st = $('#stopBtn');
  if (sb) sb.disabled = true; if (st) st.disabled = false;
  toast('Bot is live');
  // sync known users to backend once per session
  if (!syncedThisSession.has(G.activeToken)) {
    syncedThisSession.add(G.activeToken);
    const all = Object.values(B.users);
    if (all.length) logUsersBackend(all);
  }
  pollLoop();
}
function stopPolling() {
  if (!S.running) return;
  S.running = false;
  if (S.abort) { try { S.abort.abort(); } catch {} }
  setStatus('stopped', 'Stopped');
  const sb = $('#startBtn'), st = $('#stopBtn');
  if (sb) sb.disabled = false; if (st) st.disabled = true;
  toast('Bot stopped');
}
async function pollLoop() {
  const myToken = G.activeToken;
  while (S.running && G.activeToken === myToken && B) {
    S.abort = new AbortController();
    try {
      const timeout = Math.max(5, Math.min(50, parseInt($('#pollTimeout')?.value, 10) || 25));
      const updates = await api('getUpdates', {
        offset: B.offset, timeout, allowed_updates: ['message','edited_message']
      }, S.abort.signal);
      for (const u of updates) {
        if (u.update_id >= B.offset) B.offset = u.update_id + 1;
        const m = u.message || u.edited_message;
        if (m) handleIncoming(m);
      }
    } catch (e) {
      if (!S.running || e.name === 'AbortError') break;
      pushMsg({dir:'err', name:'System', id:'—', text:'Polling error: ' + e.message, date: now()});
      await sleep(2500);
    }
  }
}

/* ---------- INCOMING ---------- */
function handleIncoming(msg) {
  if (!B) return;
  const chat = msg.chat || msg.from || {};
  const id = String(chat.id);
  if (!id || id === 'undefined') return;
  const name = [chat.first_name, chat.last_name].filter(Boolean).join(' ')
    || chat.title || chat.username || ('User ' + id);

  const isNew = !B.users[id];
  let u = B.users[id];
  if (!u) u = {id: chat.id, count: 0, firstSeen: now(), tags: [], blocked: false, lastAutoReply: 0};
  u.name = name;
  u.username = chat.username || u.username || '';
  u.lastSeen = now();
  u.count = (u.count || 0) + 1;
  B.users[id] = u;
  saveBot(); renderUsers();

  const text = msg.text || msg.caption ||
    (msg.photo ? '[photo]' : msg.sticker ? '[sticker]' : msg.document ? '[document]'
      : msg.voice ? '[voice]' : msg.video ? '[video]' : '[message]');
  pushMsg({dir:'in', name, id: chat.id, text, date: (msg.date || now()/1000)*1000});

  if (G.notify && document.hidden) notify(name, text);
  if (document.hidden) beep();

  if (isNew && B.welcome.enabled && B.welcome.text.trim()) {
    setTimeout(() => sendMessage(chat.id, substVars(B.welcome.text, u), {silent: true}), 800);
  }
  if (isNew) logUsersBackend([u]);
  autoRespond(msg, u);
}

/* ---------- AUTO RESPONDER ---------- */
function autoRespond(msg, u) {
  const a = B.auto;
  if (!a.enabled || u.blocked) return;
  if (a.expiresAt && now() > a.expiresAt) { a.enabled = false; saveBot(); tickAuto(); return; }
  if (u.lastAutoReply && now() - u.lastAutoReply < (B.cooldown || 0) * 1000) return;
  const txt = (msg.text || '').trim();
  if (!txt) return;
  for (const r of (B.rules || [])) {
    if (!r.reply) continue;
    if (matchRule(r, txt)) {
      const reply = pickReply(r.reply);
      const finalText = substVars(reply, u);
      sendMessage(msg.chat.id, finalText, {silent: true}).then(() => {
        u.lastAutoReply = now(); saveBot();
      });
      return;
    }
  }
}
function matchRule(r, txt) {
  const pat = (r.pattern || '').trim();
  if (r.mode === 'any') return true;
  if (r.mode === 'keyword') return txt.toLowerCase().includes(pat.toLowerCase());
  if (r.mode === 'command') {
    const low = txt.toLowerCase(), p = pat.toLowerCase();
    return low === p || low.startsWith(p + ' ');
  }
  if (r.mode === 'regex') { try { return new RegExp(pat, 'i').test(txt); } catch { return false; } }
  return false;
}
function pickReply(reply) {
  const lines = reply.split('\n').map(s => s.trim()).filter(Boolean);
  return lines[Math.floor(Math.random() * lines.length)] || reply;
}
function substVars(text, u) {
  return String(text)
    .replace(/\{name\}/g, u.name || 'user')
    .replace(/\{id\}/g, u.id || '')
    .replace(/\{username\}/g, u.username ? '@' + u.username : 'user')
    .replace(/\{botname\}/g, '@' + (B.info?.username || 'bot'));
}

/* ---------- SENDING ---------- */
async function sendMessage(chatId, text, opts = {}) {
  if (!S.running) { toast('Start the bot first', 'err'); return false; }
  if (!chatId) return false;
  const html = mdToHtml(text);
  const payload = { chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true };
  if (opts.keyboard) payload.reply_markup = {inline_keyboard: opts.keyboard};
  try {
    if (opts.typing) {
      try { await api('sendChatAction', {chat_id: chatId, action: 'typing'}); } catch {}
      await sleep(1200);
    }
    await api('sendMessage', payload);
    pushMsg({dir:'out', name: opts.silent ? 'Auto-reply' : 'Bot', id: chatId, text, date: now()});
    return true;
  } catch (e) {
    pushMsg({dir:'err', name:'System', id: chatId, text:'Send failed: ' + e.message, date: now()});
    return false;
  }
}
function mdToHtml(t) {
  let s = String(t);
  s = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<i>$2</i>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\n/g, '<br>');
  return s;
}

/* ---------- FEED ---------- */
function pushMsg(m) {
  if (!B) return;
  B.messages.push(m);
  if (B.messages.length > 500) B.messages.shift();
  $('#msgCount').textContent = B.messages.length;
  appendFeed(m);
  saveBot();
}
function appendFeed(m) {
  const box = $('#feed'); if (!box) return;
  const empty = box.querySelector('.empty'); if (empty) empty.remove();
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 100;
  const el = document.createElement('div');
  el.className = 'msg ' + m.dir;
  el.innerHTML = `<div class="mhead">
    <span class="mname">${esc(m.name)}</span>
    <span class="mid">ID ${esc(m.id)}</span>
    <span class="mtime">${fmtTime(m.date)}</span></div>
    <div class="mtext">${esc(m.text)}</div>`;
  box.appendChild(el);
  if (nearBottom) box.scrollTop = box.scrollHeight;
}
function renderFeed() {
  if (!B) return;
  const box = $('#feed'); if (!box) return;
  const filter = ($('#feedSearch')?.value || '').toLowerCase().trim();
  const msgs = B.messages.filter(m => !filter ||
    (m.text + ' ' + m.name + ' ' + m.id).toLowerCase().includes(filter));
  if (!msgs.length) { box.innerHTML = '<div class="empty">No messages to show.</div>'; return; }
  box.innerHTML = msgs.map(m => `<div class="msg ${m.dir}">
    <div class="mhead"><span class="mname">${esc(m.name)}</span>
    <span class="mid">ID ${esc(m.id)}</span>
    <span class="mtime">${fmtTime(m.date)}</span></div>
    <div class="mtext">${esc(m.text)}</div></div>`).join('');
  box.scrollTop = box.scrollHeight;
}

/* ---------- USERS ---------- */
function renderUsers() {
  if (!B) return;
  const filter = ($('#userSearch')?.value || '').toLowerCase().trim();
  const all = Object.values(B.users);
  const users = all.filter(u => !filter ||
    (u.name + ' ' + (u.username || '') + ' ' + u.id + ' ' + (u.tags || []).join(',')).toLowerCase().includes(filter))
    .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
  $('#userCount').textContent = all.length;
  const tbody = $('#userTable tbody'); if (!tbody) return;
  if (!users.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty">${all.length ? 'No users match the filter.' : 'No users yet.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = users.map(u => `
    <tr>
      <td><input type="checkbox" class="user-sel" data-id="${esc(u.id)}" ${selUsers.has(String(u.id)) ? 'checked' : ''}></td>
      <td class="mono">${esc(u.id)}</td>
      <td>${esc(u.name || '—')}</td>
      <td>${u.username ? '@' + esc(u.username) : '—'}</td>
      <td>${u.count || 0}</td>
      <td>${(u.tags || []).map(t => `<span class="badge" style="margin-right:3px">${esc(t)}</span>`).join('') || '—'}</td>
      <td>${u.blocked ? '<span style="color:var(--err);font-weight:700">blocked</span>' : 'active'}</td>
      <td><button class="mini" data-info="${esc(u.id)}">⋯</button></td>
    </tr>`).join('');
  $$('[data-info]', tbody).forEach(b => b.onclick = () => openUser(b.dataset.info));
  $$('.user-sel', tbody).forEach(cb => cb.onchange = () => {
    if (cb.checked) selUsers.add(cb.dataset.id); else selUsers.delete(cb.dataset.id);
  });
  const sa = $('#selAll');
  if (sa) sa.checked = users.length > 0 && users.every(u => selUsers.has(String(u.id)));
}
function openUser(chatId) {
  if (!B) return;
  const u = B.users[chatId]; if (!u) return;
  const hist = B.messages.filter(m => String(m.id) === String(chatId)).slice(-25);
  const body = `
    <p style="font-size:12px;color:var(--muted);margin-bottom:8px">
      <b class="mono">${esc(u.id)}</b> · ${esc(u.name)} ${u.username ? '@' + esc(u.username) : ''}<br>
      First seen: ${fmtDate(u.firstSeen)} · Last: ${fmtDate(u.lastSeen)} · Msgs: ${u.count}
    </p>
    <label>Tags (comma separated)</label>
    <input id="_tags" type="text" value="${esc((u.tags || []).join(', '))}">
    <label class="check"><input type="checkbox" id="_blocked" ${u.blocked ? 'checked' : ''}> Block user (ignore auto-replies)</label>
    <div style="max-height:200px;overflow:auto;margin-top:10px;border:1px solid var(--line);border-radius:9px;padding:8px">
      ${hist.length ? hist.map(m => `<div style="font-size:11.5px;padding:4px 0;border-bottom:1px solid var(--line)">
        <b>${esc(m.dir === 'in' ? '←' : '→')}</b> ${esc(m.text)}</div>`).join('') : '<p class="hint">No messages yet.</p>'}
    </div>`;
  showModal(`User ${esc(u.name)}`, body, [
    {label:'Cancel', cls:'ghost'},
    {label:'Export', cls:'ghost', onClick: () => {
      downloadFile(`user_${chatId}.json`, JSON.stringify({user: u, messages: hist}, null, 2), 'application/json');
    }},
    {label:'Save', cls:'primary', onClick: () => {
      u.tags = ($('#_tags')?.value || '').split(',').map(t => t.trim()).filter(Boolean);
      u.blocked = !!$('#_blocked')?.checked;
      saveBot(); renderUsers(); toast('Saved', 'ok');
    }}
  ]);
}
function exportUsersCSV(onlySelected) {
  if (!B) return;
  const rows = [['Chat ID','Name','Username','Messages','Tags','Blocked','First Seen','Last Seen']];
  Object.values(B.users).filter(u => !onlySelected || selUsers.has(String(u.id))).forEach(u => {
    rows.push([u.id, u.name || '', u.username ? '@'+u.username : '', u.count || 0,
      (u.tags || []).join(' '), u.blocked ? 'yes' : 'no',
      new Date(u.firstSeen).toISOString(), new Date(u.lastSeen).toISOString()]);
  });
  downloadFile('telegram_users.csv', '\uFEFF' + rows.map(r =>
    r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
}
function importUsersJSON() {
  promptModal('Paste users JSON array', '[{"id":123,"name":"John"}]', val => {
    try {
      const arr = JSON.parse(val);
      if (!Array.isArray(arr)) throw new Error('Expected array');
      let n = 0;
      arr.forEach(u => {
        if (!u.id) return;
        const id = String(u.id);
        B.users[id] = B.users[id] || {id: u.id, count: 0, firstSeen: now(), tags: [], blocked: false, lastAutoReply: 0};
        if (u.name) B.users[id].name = u.name;
        if (u.username) B.users[id].username = u.username;
        n++;
      });
      saveBot(); renderUsers(); toast(`Imported ${n} user(s)`, 'ok');
    } catch (e) { toast('Invalid JSON: ' + e.message, 'err'); }
  }, true);
}

/* ---------- DM ---------- */
function dmPreview() {
  const t = $('#dmText')?.value || '';
  $('#dmPreview').innerHTML = mdToHtml(t) || 'Your message preview will appear here…';
}
async function sendDm() {
  const id = $('#dmChatId').value.trim();
  const txt = $('#dmText').value.trim();
  if (!id) return toast('Enter a chat ID', 'err');
  if (!txt) return toast('Enter a message', 'err');
  const ok = await sendMessage(id, txt, {typing: $('#dmTyping').checked});
  if (ok) toast('Message sent', 'ok');
}

/* ---------- RULES / AUTO ---------- */
function renderRules() {
  if (!B) return;
  const list = $('#ruleList'); if (!list) return;
  const rules = B.rules || [];
  $('#ruleCount').textContent = rules.length;
  if (!rules.length) { list.innerHTML = '<p class="hint">No rules yet. Add one below.</p>'; return; }
  list.innerHTML = rules.map((r, i) => `
    <div class="rule">
      <span class="rmode">${esc(r.mode)}</span>
      <div class="rmeta">
        <div class="rpat">${esc(r.pattern || '(any)')}</div>
        <div class="rrep">${esc((r.reply || '').split('\n')[0])}${(r.reply||'').split('\n').length>1?' (+'+(r.reply.split('\n').length-1)+' more)':''}</div>
      </div>
      <button data-del="${i}">✕</button>
    </div>`).join('');
  $$('[data-del]', list).forEach(b => b.onclick = () => {
    B.rules.splice(+b.dataset.del, 1); saveBot(); renderRules();
  });
}
function addRule() {
  if (!B) return toast('Add a bot first', 'err');
  const mode = $('#ruleMode').value;
  const pattern = $('#rulePattern').value.trim();
  const reply = $('#ruleReply').value.trim();
  if (!reply) return toast('Add at least one reply', 'err');
  if (mode !== 'any' && !pattern) return toast('Add a pattern', 'err');
  B.rules.push({mode, pattern, reply});
  $('#rulePattern').value = ''; $('#ruleReply').value = '';
  saveBot(); renderRules(); toast('Rule added', 'ok');
}
function tickAuto() {
  if (!B) return;
  const el = $('#arState'); if (!el) return;
  const a = B.auto;
  if (!a.enabled) { el.textContent = 'Auto responder: inactive'; el.className = 'hint'; return; }
  const left = a.expiresAt - now();
  if (left <= 0) { a.enabled = false; saveBot(); el.textContent = 'Auto responder: expired'; el.className = 'hint warn'; return; }
  const m = Math.floor(left/60000), s = Math.floor((left%60000)/1000);
  el.textContent = `🟢 Active — ${m}m ${String(s).padStart(2,'0')}s left · ${B.rules.length} rule(s)`;
  el.className = 'hint ok';
}

/* ---------- BROADCAST ---------- */
function buildBroadcastHTML() {
  const cat = CATS[$('#bCategory').value] || CATS.announcement;
  const title = $('#bTitle').value.trim();
  const sub = $('#bSubtitle').value.trim();
  const body = $('#bBody').value.trim();
  if (!title && !body) return '';
  let t = esc(title);
  if ($('#bBold').dataset.on === '1') t = `<b>${t}</b>`;
  let s = esc(sub);
  if (s) {
    if ($('#bItalic').dataset.on === '1') s = `<i>${s}</i>`;
    if ($('#bUnderline').dataset.on === '1') s = `<u>${s}</u>`;
  }
  const tV = $('#bTime').value;
  const when = tV ? new Date(tV) : new Date();
  const timeStr = isNaN(when) ? new Date().toLocaleString() : when.toLocaleString();
  let out = `${cat.icon} ${t}`;
  if (s) out += `\n${s}`;
  if (body) out += `\n\n${esc(body)}`;
  out += `\n\n🕒 <i>${esc(timeStr)}</i>`;
  return out;
}
function updatePreview() {
  const el = $('#bPreview'); if (!el) return;
  el.innerHTML = buildBroadcastHTML() || 'Notification preview appears here…';
}
function getTargets() {
  if (!B) return [];
  const mode = $('#bTarget').value;
  const tag = ($('#bTag').value || '').trim().toLowerCase();
  let users = Object.values(B.users);
  if (mode === 'active24') users = users.filter(u => now() - u.lastSeen < 86400000);
  if (mode === 'tag') users = users.filter(u => (u.tags || []).some(t => t.toLowerCase() === tag));
  if (mode === 'selected') users = users.filter(u => selUsers.has(String(u.id)));
  return users.filter(u => !u.blocked);
}
async function broadcastNow(item) {
  if (!B) return;
  const targets = getTargets();
  if (!targets.length) { toast('No target users', 'err'); return; }
  const html = item.html, keyboard = item.keyboard;
  let ok = 0, fail = 0, failedIds = [];
  const status = $('#bStatus'); if (status) status.textContent = `Sending… 0/${targets.length}`;
  const btn = $('#bSend'), cancelBtn = $('#bCancel');
  if (btn) btn.disabled = true; if (cancelBtn) cancelBtn.disabled = false;
  const cancelFlag = {c:false}; S._cancel = cancelFlag;

  for (let i = 0; i < targets.length; i++) {
    if (cancelFlag.c) { toast('Broadcast cancelled'); break; }
    const u = targets[i];
    const payload = {chat_id: u.id, text: html, parse_mode: 'HTML', disable_web_page_preview: true};
    if (keyboard) payload.reply_markup = {inline_keyboard: keyboard};
    try { await api('sendMessage', payload); ok++; }
    catch { fail++; failedIds.push(u.id); }
    const pct = Math.round((i+1)/targets.length*100);
    const prog = $('#bProg'); if (prog) prog.style.width = pct + '%';
    if (status) status.textContent = `Sending… ${i+1}/${targets.length}`;
    await sleep(60);
  }
  B.history.unshift({ts: now(), title: item.title, category: item.category,
    total: targets.length, ok, fail, failedIds});
  if (B.history.length > 20) B.history.pop();
  saveBot(); renderHistory();
  if (status) status.textContent = `✅ ${ok} · ❌ ${fail}`;
  const prog = $('#bProg'); if (prog) prog.style.width = '0';
  if (btn) btn.disabled = false; if (cancelBtn) cancelBtn.disabled = true;
  S._cancel = null;
  toast(`Broadcast finished: ${ok} sent, ${fail} failed`, fail ? 'err' : 'ok');
}
function queueBroadcast(item) {
  if (!B) return;
  item.id = 'b' + now();
  item.status = 'scheduled';
  B.queue.push(item);
  saveBot(); renderQueue();
  toast('Broadcast scheduled', 'ok');
}
function processQueue() {
  if (!B || !B.queue.length) return;
  const due = B.queue.filter(q => q.status === 'scheduled' && q.at <= now());
  due.forEach(async q => {
    q.status = 'running'; saveBot(); renderQueue();
    await broadcastNow(q);
    q.status = 'done'; saveBot(); renderQueue();
  });
  B.queue.filter(q => q.status === 'scheduled' && q.at > now()).forEach(q => {
    const delay = q.at - now();
    if (delay < 86400000) setTimeout(processQueue, delay + 50);
  });
}
setInterval(processQueue, 5000);

function renderQueue() {
  if (!B) return;
  const list = $('#queueList'); if (!list) return;
  const q = B.queue.filter(x => x.status !== 'done');
  if (!q.length) { list.innerHTML = '<p class="hint">No scheduled broadcasts.</p>'; return; }
  list.innerHTML = q.map(x => `<div class="rule" style="flex-direction:column;align-items:stretch;gap:4px">
    <div style="display:flex;gap:6px;align-items:center">
      <span class="rmode">${esc(x.status)}</span>
      <div class="rmeta"><b>${esc(x.title || '(untitled)')}</b></div>
      <button data-qdel="${esc(x.id)}">✕</button>
    </div>
    <div style="font-size:11px;color:var(--muted)">Scheduled: ${fmtDate(x.at)}</div>
  </div>`).join('');
  $$('[data-qdel]', list).forEach(b => b.onclick = () => {
    B.queue = B.queue.filter(y => y.id !== b.dataset.qdel);
    saveBot(); renderQueue();
  });
}
function renderHistory() {
  if (!B) return;
  const list = $('#historyList'); if (!list) return;
  const h = B.history || [];
  if (!h.length) { list.innerHTML = '<p class="hint">No broadcasts yet.</p>'; return; }
  list.innerHTML = h.map((x, i) => `<div class="rule" style="flex-direction:column;align-items:stretch;gap:3px">
    <div style="display:flex;gap:6px;align-items:center">
      <span class="rmode">${esc(x.category || 'info')}</span>
      <div class="rmeta"><b>${esc(x.title || '(untitled)')}</b></div>
      ${x.failedIds?.length ? `<button data-retry="${i}">↻ Retry</button>` : ''}
    </div>
    <div style="font-size:11px;color:var(--muted)">${fmtDate(x.ts)} · ✅ ${x.ok} · ❌ ${x.fail}</div>
  </div>`).join('');
  $$('[data-retry]', list).forEach(b => b.onclick = async () => {
    const item = B.history[+b.dataset.retry];
    if (!item?.failedIds?.length) return;
    toast(`Retrying ${item.failedIds.length}…`);
    let ok = 0, fail = 0, newFailed = [];
    const html = buildBroadcastHTML();
    for (const id of item.failedIds) {
      try { await api('sendMessage', {chat_id: id, text: html, parse_mode:'HTML'}); ok++; }
      catch { fail++; newFailed.push(id); }
      await sleep(60);
    }
    item.failedIds = newFailed; item.ok += ok; item.fail = fail;
    saveBot(); renderHistory();
    toast(`Retry done: ${ok} ok, ${fail} failed`, fail ? 'err' : 'ok');
  });
}

/* ---------- ADVANCED ---------- */
async function setBotCommands() {
  const lines = $('#cmdList').value.split('\n').map(s => s.trim()).filter(Boolean);
  const commands = lines.map(l => {
    const parts = l.split(/\s+/);
    return {command: parts[0].replace(/^\//, ''), description: parts.slice(1).join(' ') || 'command'};
  });
  try { await api('setMyCommands', {commands}); toast('Commands registered', 'ok'); }
  catch (e) { toast('Failed: ' + e.message, 'err'); }
}
async function setBotDescription() {
  const short = $('#botShortDesc').value.trim();
  const full = $('#botDesc').value.trim();
  try {
    if (short) await api('setMyShortDescription', {short_description: short});
    if (full) await api('setMyDescription', {description: full});
    toast('Saved', 'ok');
  } catch (e) { toast('Failed: ' + e.message, 'err'); }
}
async function setWebhook() {
  const url = $('#webhookUrl').value.trim();
  if (!url) return toast('Enter a URL', 'err');
  try { await api('setWebhook', {url}); toast('Webhook set — polling may stop', 'ok'); }
  catch (e) { toast('Failed: ' + e.message, 'err'); }
}
async function delWebhook() {
  try { await api('deleteWebhook', {drop_pending_updates: false}); toast('Webhook deleted', 'ok'); }
  catch (e) { toast('Failed: ' + e.message, 'err'); }
}
function showQR() {
  if (!B?.info?.username) return toast('Connect a bot first', 'err');
  const url = 'https://t.me/' + B.info.username;
  const img = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(url)}`;
  showModal('QR — ' + url, `<div style="text-align:center"><img src="${img}" alt="QR" style="border-radius:12px;max-width:240px"></div>
    <p class="hint" style="text-align:center;margin-top:8px">Scan to open your bot</p>`, [{label:'Close', cls:'ghost'}]);
}
function simulateIncoming() {
  if (!B) return toast('No active bot', 'err');
  promptModal('Simulate incoming message', 'Hello bot!', txt => {
    handleIncoming({
      chat: {id: 999999999, first_name: 'Test', username: 'testuser'},
      text: txt, date: now()/1000
    });
    toast('Simulated message added', 'ok');
  });
}
function exportBackup() {
  const backup = {version: 2, exportedAt: now(), global: G, bot: B};
  downloadFile(`telebot_backup_${Date.now()}.json`, JSON.stringify(backup, null, 2), 'application/json');
  toast('Backup exported', 'ok');
}
function importBackup() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.json,application/json';
  input.onchange = e => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const b = JSON.parse(ev.target.result);
        if (!b.bot || !b.global) throw new Error('Invalid backup format');
        confirmModal('Restore backup?', 'This replaces current settings and data.', () => {
          Object.assign(G, b.global);
          if (G.activeToken) { loadBot(G.activeToken); Object.assign(B, b.bot); }
          saveGlobal(); saveBot(); renderBots(); renderAll();
          toast('Backup restored', 'ok');
        });
      } catch (err) { toast('Invalid file: ' + err.message, 'err'); }
    };
    reader.readAsText(file);
  };
  input.click();
}
function renderAnalytics() {
  if (!B) return;
  const users = Object.values(B.users);
  const totalMsgs = B.messages.length;
  const sent = B.messages.filter(m => m.dir === 'out').length;
  const recv = B.messages.filter(m => m.dir === 'in').length;
  const active24 = users.filter(u => now() - u.lastSeen < 86400000).length;
  const stats = $('#stats');
  if (stats) stats.innerHTML = `
    <div class="stat"><div class="n">${users.length}</div><div class="l">Users</div></div>
    <div class="stat"><div class="n">${recv}</div><div class="l">Received</div></div>
    <div class="stat"><div class="n">${sent}</div><div class="l">Sent</div></div>
    <div class="stat"><div class="n">${active24}</div><div class="l">Active 24h</div></div>
    <div class="stat"><div class="n">${totalMsgs}</div><div class="l">Log</div></div>`;
  const buckets = Array(12).fill(0);
  const cutoff = now() - 12*3600*1000;
  B.messages.forEach(m => {
    if (m.date < cutoff) return;
    const idx = Math.min(11, Math.floor((m.date - cutoff) / (3600*1000)));
    buckets[idx]++;
  });
  const max = Math.max(1, ...buckets);
  const w = 300, h = 48, step = w / 11;
  const path = buckets.map((v, i) => `${i===0?'M':'L'}${(i*step).toFixed(1)},${(h - v/max*h).toFixed(1)}`).join(' ');
  const spark = $('#sparkline');
  if (spark) spark.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="48" preserveAspectRatio="none">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#4f8cff"/><stop offset="100%" stop-color="#8b5cff"/>
    </linearGradient></defs>
    <path d="${path}" fill="none" stroke="url(#g)" stroke-width="2"/></svg>`;
}
function renderConnLog() {
  const box = $('#connLog'); if (!box || !B) return;
  const logs = B.connLog || [];
  $('#connCount').textContent = logs.length;
  if (!logs.length) { box.innerHTML = '<div class="empty">API calls will be logged here…</div>'; return; }
  box.innerHTML = logs.slice(0, 40).map(l => `<div class="msg ${l.ok ? 'out' : 'err'}" style="padding:5px 9px;font-size:11.5px">
    <span class="mtime" style="margin-left:0;margin-right:6px">${fmtTime(l.ts)}</span>
    <b>${esc(l.method)}</b> ${l.ok ? '✓' : '✗ ' + esc(l.err || '')}</div>`).join('');
}

/* ---------- THEME / NOTIFY / BEEP ---------- */
function toggleTheme() {
  G.theme = G.theme === 'light' ? 'dark' : 'light';
  document.body.className = G.theme === 'light' ? 'light' : '';
  saveGlobal();
}
function toggleNotify() {
  if (!('Notification' in window)) return toast('Notifications unsupported', 'err');
  if (Notification.permission === 'granted') {
    G.notify = !G.notify;
    toast(G.notify ? 'Notifications ON' : 'Notifications OFF');
  } else {
    Notification.requestPermission().then(p => {
      G.notify = p === 'granted';
      if (G.notify) toast('Notifications enabled', 'ok');
    });
  }
  saveGlobal();
}
function notify(title, body) {
  if (!G.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification(title, {body, icon: 'data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 40 40%22><text y=%2232%22 font-size=%2232%22>✈️</text></svg>'}); } catch {}
}
let audioCtx;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 880; o.type = 'sine'; g.gain.value = 0.06;
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.12);
  } catch {}
}

/* ---------- EMOJI ---------- */
const EMOJIS = ['😀','😁','😂','🤣','😊','😍','🤔','👍','👎','🙏','👋','🔥','✨','🎉','🎁','❤️','💯','✅','❌','⚠️','🚀','📢','🔔','📌','💡','🕒','📅','🔒','🔑','⭐','💬','📨','📤','📥','⚡','🎯','🏆','💎','🌟','🌙','☀️'];
function showEmoji(target) {
  showModal('Pick an emoji', `<div class="emojis">${EMOJIS.map(e => `<button data-e="${e}">${e}</button>`).join('')}</div>`, [{label:'Close', cls:'ghost'}]);
  $$('[data-e]').forEach(b => b.onclick = () => {
    target.value += b.dataset.e; target.focus(); closeModal();
    target.dispatchEvent(new Event('input'));
  });
}

/* ---------- TABS ---------- */
function showTab(name) {
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  $$('.panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
}

/* ---------- RENDER ALL ---------- */
function renderAll() {
  renderBots(); renderFeed(); renderUsers(); renderRules(); renderQueue(); renderHistory();
  renderAnalytics(); renderConnLog(); tickAuto();
  const bi = $('#botInfo');
  if (bi) {
    if (B?.info) bi.innerHTML = `Connected as <b>@${esc(B.info.username || B.info.first_name)}</b> · ID <span class="mono">${B.info.id}</span>`;
    else bi.textContent = 'No bot connected yet.';
  }
  if (B) {
    const ar = $('#arEnabled'); if (ar) ar.checked = !!B.auto.enabled;
    const we = $('#welcomeEnabled'); if (we) we.checked = !!B.welcome.enabled;
    const wt = $('#welcomeText'); if (wt) wt.value = B.welcome.text || '';
    const cd = $('#arCooldown'); if (cd) cd.value = B.cooldown || 5;
  }
}

/* ---------- INIT ---------- */
function init() {
  loadAll();

  // Session ID
  const sidEl = $('#sessionId'); if (sidEl) sidEl.textContent = SESSION_ID;
  const sn = $('#sessionNote'); if (sn) sn.textContent = 'This ID is sent with every log to MongoDB. Unique to this tab.';

  // Categories
  const bc = $('#bCategory');
  if (bc) bc.innerHTML = Object.entries(CATS).map(([k,v]) => `<option value="${k}">${v.icon} ${v.name}</option>`).join('');

  // Templates
  function refreshTemplates() {
    const sel = $('#dmTemplate'); if (!sel) return;
    sel.innerHTML = '<option value="">— insert template —</option>' +
      G.templates.map(t => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('');
  }
  refreshTemplates();

  // Tabs
  $$('.tab').forEach(t => t.onclick = () => showTab(t.dataset.tab));

  // Bot controls
  const bs = $('#botSwitcher'); if (bs) bs.onchange = e => switchBot(e.target.value);
  const nbb = $('#newBotBtn'); if (nbb) nbb.onclick = () => { $('#tokenInput')?.focus(); };
  const ab = $('#addBotBtn'); if (ab) ab.onclick = () => addBot($('#tokenInput').value);
  const tt = $('#testTokenBtn'); if (tt) tt.onclick = async () => {
    const token = $('#tokenInput').value.trim();
    if (!token) return toast('Enter a token', 'err');
    const base = ($('#apiBase')?.value || 'https://api.telegram.org').replace(/\/+$/, '');
    try {
      const res = await fetch(`${base}/bot${token}/getMe`, {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'});
      const data = await res.json();
      if (!data.ok) throw new Error(data.description || 'failed');
      toast(`✓ @${data.result.username || data.result.first_name} (${data.result.id})`, 'ok');
    } catch (e) { toast('Invalid token: ' + e.message, 'err'); }
  };
  const sb = $('#startBtn'); if (sb) sb.onclick = () => {
    if (!G.activeToken) return toast('Add a bot first', 'err');
    startPolling();
  };
  const stb = $('#stopBtn'); if (stb) stb.onclick = stopPolling;

  // Webhook
  const sw = $('#setWebhookBtn'); if (sw) sw.onclick = setWebhook;
  const dw = $('#delWebhookBtn'); if (dw) dw.onclick = delWebhook;

  // Feed
  const fs = $('#feedSearch'); if (fs) fs.oninput = renderFeed;
  const cf = $('#clearFeed'); if (cf) cf.onclick = () => confirmModal('Clear feed?', 'Removes all messages from the log.', () => {
    if (B) { B.messages = []; saveBot(); }
    renderFeed(); if ($('#msgCount')) $('#msgCount').textContent = '0';
  });

  // Users
  const us = $('#userSearch'); if (us) us.oninput = renderUsers;
  const sa = $('#selAll'); if (sa) sa.onchange = e => {
    if (!B) return;
    const u = Object.values(B.users);
    if (e.target.checked) u.forEach(x => selUsers.add(String(x.id)));
    else selUsers.clear();
    renderUsers();
  };
  const bdm = $('#bulkDmBtn'); if (bdm) bdm.onclick = () => {
    if (!selUsers.size) return toast('Select users first', 'err');
    promptModal('Message to ' + selUsers.size + ' user(s)', '', txt => {
      if (!txt) return;
      [...selUsers].forEach((id, i) => setTimeout(() => sendMessage(id, txt, {silent: true}), i * 100));
      toast('Sending to ' + selUsers.size + ' users…', 'ok');
    }, true);
  };
  const bEx = $('#bulkExportBtn'); if (bEx) bEx.onclick = () => {
    if (!selUsers.size) return toast('Select users first', 'err');
    exportUsersCSV(true);
  };
  const ec = $('#exportCsvBtn'); if (ec) ec.onclick = () => {
    if (!B || !Object.keys(B.users).length) return toast('No users yet', 'err');
    exportUsersCSV(false);
  };
  const ej = $('#exportJsonBtn'); if (ej) ej.onclick = () => {
    if (!B || !Object.keys(B.users).length) return toast('No users yet', 'err');
    downloadFile('telegram_users.json', JSON.stringify(Object.values(B.users), null, 2), 'application/json');
  };
  const iu = $('#importUsersBtn'); if (iu) iu.onclick = importUsersJSON;

  // DM
  const dt = $('#dmText'); if (dt) dt.oninput = dmPreview;
  const ds = $('#dmSend'); if (ds) ds.onclick = sendDm;
  const de = $('#dmEmoji'); if (de) de.onclick = () => showEmoji($('#dmText'));
  if (dt) dt.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendDm(); }
  });
  const dts = $('#dmTemplate'); if (dts) dts.addEventListener('change', e => {
    const t = G.templates.find(x => x.name === e.target.value);
    if (t) { $('#dmText').value = t.text; dmPreview(); }
    e.target.value = '';
  });
  const dst = $('#dmSaveTpl'); if (dst) dst.onclick = () => {
    const txt = $('#dmText').value.trim(); if (!txt) return toast('Write a message first', 'err');
    promptModal('Template name', 'My template', name => {
      if (!name) return;
      G.templates.push({name, text: txt});
      saveGlobal(); refreshTemplates(); toast('Template saved', 'ok');
    });
  };

  // Auto responder
  const aa = $('#arActivate'); if (aa) aa.onclick = () => {
    if (!B) return toast('Add a bot first', 'err');
    const dur = Math.max(1, parseInt($('#arDuration').value, 10) || 30);
    B.auto.enabled = true;
    B.auto.expiresAt = now() + dur * 60000;
    B.cooldown = Math.max(0, parseInt($('#arCooldown').value, 10) || 0);
    B.welcome.enabled = $('#welcomeEnabled').checked;
    B.welcome.text = $('#welcomeText').value;
    saveBot(); tickAuto(); toast(`Auto responder active for ${dur}m`, 'ok');
  };
  const ao = $('#arOff'); if (ao) ao.onclick = () => {
    if (B) { B.auto.enabled = false; saveBot(); tickAuto(); }
    toast('Auto responder deactivated');
  };
  const are = $('#arEnabled'); if (are) are.onchange = e => {
    if (!B) return;
    B.auto.enabled = e.target.checked;
    if (e.target.checked && !B.auto.expiresAt) B.auto.expiresAt = now() + 30*60000;
    saveBot(); tickAuto();
  };
  const arb = $('#addRuleBtn'); if (arb) arb.onclick = addRule;

  // Broadcast
  const bcat = $('#bCategory'); if (bcat) bcat.onchange = updatePreview;
  ['#bTitle','#bSubtitle','#bBody','#bTime','#bTag'].forEach(s => {
    const el = $(s); if (el) el.addEventListener('input', updatePreview);
  });
  ['#bBold','#bItalic','#bUnderline'].forEach(sel => {
    const el = $(sel); if (el) el.onclick = e => {
      const t = e.currentTarget;
      t.dataset.on = t.dataset.on === '1' ? '0' : '1';
      t.classList.toggle('on', t.dataset.on === '1');
      updatePreview();
    };
  });
  const bsn = $('#bSend'); if (bsn) bsn.onclick = () => {
    if (!B) return toast('Add a bot first', 'err');
    const html = buildBroadcastHTML();
    if (!html) return toast('Add a title or body', 'err');
    let keyboard = null;
    const kbText = $('#bKeyboard').value.trim();
    if (kbText) {
      try {
        const arr = JSON.parse(kbText);
        if (Array.isArray(arr) && arr.length) {
          keyboard = Array.isArray(arr[0]) ? arr : [arr];
        }
      } catch { toast('Invalid keyboard JSON', 'err'); return; }
    }
    const item = {
      title: $('#bTitle').value.trim() || '(untitled)',
      category: $('#bCategory').value, html, keyboard, at: now()
    };
    if ($('#bSchedule').checked) {
      const t = new Date($('#bTime').value).getTime();
      if (isNaN(t) || t <= now()) return toast('Pick a future time', 'err');
      item.at = t; queueBroadcast(item);
    } else {
      if (!S.running) return toast('Start the bot first', 'err');
      if (!getTargets().length) return toast('No target users', 'err');
      broadcastNow(item);
    }
  };
  const bcancel = $('#bCancel'); if (bcancel) bcancel.onclick = () => { if (S._cancel) S._cancel.c = true; };

  // Advanced
  const sc = $('#setCmdsBtn'); if (sc) sc.onclick = setBotCommands;
  const sd = $('#setDescBtn'); if (sd) sd.onclick = setBotDescription;
  const cl = $('#clearConnLog'); if (cl) cl.onclick = () => {
    if (B) { B.connLog = []; saveBot(); renderConnLog(); }
  };
  const sm = $('#simulateBtn'); if (sm) sm.onclick = simulateIncoming;
  const qr = $('#qrBtn'); if (qr) qr.onclick = showQR;
  const bk = $('#backupBtn'); if (bk) bk.onclick = exportBackup;
  const rs = $('#restoreBtn'); if (rs) rs.onclick = importBackup;
  const wp = $('#wipeBtn'); if (wp) wp.onclick = () => confirmModal('Wipe all local data?',
    'Deletes all bots, users, messages and settings from this device.',
    () => {
      Object.keys(localStorage).filter(k => k.startsWith('tgbpro_')).forEach(k => localStorage.removeItem(k));
      sessionStorage.clear();
      location.reload();
    });

  // Theme / notify
  const thb = $('#themeBtn'); if (thb) thb.onclick = toggleTheme;
  const nb = $('#notifBtn'); if (nb) nb.onclick = toggleNotify;

  // Default time = now
  const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  const bt = $('#bTime'); if (bt) bt.value = d.toISOString().slice(0, 16);

  // Overlay close
  const ov = $('#overlay'); if (ov) ov.addEventListener('click', e => { if (e.target.id === 'overlay') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

  // Periodic
  setInterval(tickAuto, 1000);
  setInterval(renderAnalytics, 10000);

  // Unread title
  const baseTitle = document.title;
  let unread = 0;
  const origPush = pushMsg;
  pushMsg = function (m) {
    origPush(m);
    if (m.dir === 'in' && document.hidden) {
      unread++;
      document.title = `(${unread}) ${baseTitle}`;
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { unread = 0; document.title = baseTitle; }
  });

  // Preload info from bot list
  if (G.activeToken && B && !B.info) {
    const b = G.bots.find(x => x.token === G.activeToken);
    if (b) B.info = {id: b.id, username: b.username, first_name: b.first_name};
  }

  renderAll();
  processQueue();
}

document.addEventListener('DOMContentLoaded', init);
})();