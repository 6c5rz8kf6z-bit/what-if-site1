(function () {
  'use strict';
  var cfg = window.SITE_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var STATUS = { 'new': 'Новая', progress: 'В работе', used: 'Использована', archived: 'Архив' };
  var STATUS_KEYS = ['new', 'progress', 'used', 'archived'];
  var LIMIT = 1000;

  var configured = typeof cfg.SUPABASE_URL === 'string' && /^https:\/\//.test(cfg.SUPABASE_URL) && cfg.SUPABASE_URL.indexOf('PASTE') === -1 &&
    typeof cfg.SUPABASE_ANON_KEY === 'string' && cfg.SUPABASE_ANON_KEY.length > 20 && cfg.SUPABASE_ANON_KEY.indexOf('PASTE') === -1;

  var sb = null, me = null /* {email, role} */, ideas = new Map(), cardEls = new Map();
  var filter = 'all', query = '', channel = null, unread = 0, soundOn = true, audioCtx = null, signupMode = false, booted = false;

  function store(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function show(id, on) { $(id).hidden = !on; }
  function views(name) { show('auth-view', name === 'auth'); show('noaccess-view', name === 'noaccess'); show('app-view', name === 'app'); }

  /* ---------- toasts / modal ---------- */
  function toast(text, isErr) {
    var t = el('div', 'toast' + (isErr ? ' err' : ''), text); $('toasts').appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, isErr ? 5000 : 2600);
  }
  function confirmBox(title, text, okLabel) {
    return new Promise(function (resolve) {
      var bg = el('div', 'modal-bg'), m = el('div', 'modal');
      m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
      m.appendChild(el('h3', '', title)); m.appendChild(el('p', '', text));
      var acts = el('div', 'acts'), no = el('button', 'btn ghost', 'Отмена'), ok = el('button', 'btn danger', okLabel || 'Удалить');
      no.type = 'button'; ok.type = 'button'; acts.appendChild(no); acts.appendChild(ok); m.appendChild(acts); bg.appendChild(m);
      function close(v) { document.removeEventListener('keydown', onKey); if (bg.parentNode) bg.parentNode.removeChild(bg); resolve(v); }
      function onKey(e) { if (e.key === 'Escape') close(false); }
      no.onclick = function () { close(false); }; ok.onclick = function () { close(true); };
      bg.addEventListener('click', function (e) { if (e.target === bg) close(false); });
      document.addEventListener('keydown', onKey);
      $('modal-root').appendChild(bg); no.focus();
    });
  }

  /* ---------- sound / notifications ---------- */
  function beep() {
    if (!soundOn) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      [660, 880].forEach(function (f, i) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain(), t0 = audioCtx.currentTime + i * 0.14;
        o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
        o.connect(g); g.connect(audioCtx.destination); o.start(t0); o.stop(t0 + 0.24);
      });
    } catch (e) {}
  }
  function setSoundBtn() { var b = $('sound-btn'); b.textContent = soundOn ? '🔔 Звук: вкл' : '🔕 Звук: выкл'; b.setAttribute('aria-pressed', String(soundOn)); }
  function updateTitle() { document.title = (unread > 0 ? '(' + unread + ') ' : '') + 'Панель управления — А что, если'; }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { unread = 0; updateTitle(); } });

  /* ---------- helpers ---------- */
  function fullIdea(t) { var s = 'А что, если ' + String(t || '').trim(); if (!/[?!.…]$/.test(s)) s += '?'; return s; }
  function fmtDate(iso) {
    var d = new Date(iso); if (isNaN(d)) return '';
    var diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return 'только что';
    if (diff < 3600) return Math.floor(diff / 60) + ' мин назад';
    if (diff < 86400) return Math.floor(diff / 3600) + ' ч назад';
    return d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function validHandle(h) { return typeof h === 'string' && /^[A-Za-z0-9._]{2,30}$/.test(h); }
  function copyText(text) {
    return new Promise(function (resolve) {
      function fallback() {
        try {
          var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select(); var ok = document.execCommand('copy'); document.body.removeChild(ta); resolve(!!ok);
        } catch (e) { resolve(false); }
      }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { resolve(true); }, fallback);
      else fallback();
    });
  }
  function errText(e) {
    var m = String((e && e.message) || e || '');
    if (/forbidden|permission|row-level|policy|42501/i.test(m + ((e && e.code) || ''))) return 'Нет прав на это действие.';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Нет связи. Проверьте интернет.';
    return 'Ошибка: ' + m;
  }

  /* ---------- auth ---------- */
  function authMsg(t, kind) { var m = $('auth-msg'); m.textContent = t || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); }
  function setMode(signup) {
    signupMode = signup;
    $('auth-title').textContent = signup ? 'Создать аккаунт админа' : 'Вход';
    $('auth-btn').textContent = signup ? 'Создать аккаунт' : 'Войти';
    $('auth-toggle').textContent = signup ? 'Уже есть аккаунт? Войти' : 'Первый раз здесь? Создать аккаунт';
    $('a-pass-hint').textContent = signup ? '— минимум 8 символов' : '';
    $('a-pass').setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    authMsg('');
  }
  $('auth-toggle').addEventListener('click', function (e) { e.preventDefault(); setMode(!signupMode); });

  $('auth-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (!sb) return;
    var email = $('a-email').value.trim().toLowerCase(), pass = $('a-pass').value;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { authMsg('Проверьте почту — она выглядит неправильно.', 'err'); return; }
    if (pass.length < 8) { authMsg('Пароль — минимум 8 символов.', 'err'); return; }
    var btn = $('auth-btn'); btn.disabled = true; authMsg('');
    try {
      if (signupMode) {
        var r = await sb.auth.signUp({ email: email, password: pass });
        if (r.error) { authMsg(/registered|already/i.test(r.error.message) ? 'Такая почта уже зарегистрирована — нажмите «Войти».' : errText(r.error), 'err'); }
        else if (!r.data.session) { authMsg('Готово! Подтвердите почту по письму, затем вернитесь и войдите.', 'ok'); setMode(false); }
      } else {
        var s = await sb.auth.signInWithPassword({ email: email, password: pass });
        if (s.error) { authMsg(/Invalid login/i.test(s.error.message) ? 'Неверная почта или пароль.' : (/confirm/i.test(s.error.message) ? 'Сначала подтвердите почту по письму.' : errText(s.error)), 'err'); }
      }
    } catch (err) { authMsg(errText(err), 'err'); }
    finally { btn.disabled = false; }
  });

  async function signOut() { try { await sb.auth.signOut(); } catch (e) {} }
  $('out-btn').addEventListener('click', signOut);
  $('na-out').addEventListener('click', signOut);

  /* ---------- session handling ---------- */
  var handling = 0;
  async function onSession(session) {
    var token = ++handling;
    teardown();
    if (!session || !session.user) { me = null; views('auth'); return; }
    var email = String(session.user.email || '').toLowerCase();
    var r;
    try { r = await sb.from('admins').select('email,role').eq('email', email).maybeSingle(); }
    catch (e) { r = { error: e }; }
    if (token !== handling) return;
    if (r.error) { toast(errText(r.error), true); }
    if (r.error || !r.data) { me = null; $('na-email').textContent = email; views('noaccess'); return; }
    me = { email: email, role: r.data.role === 'owner' ? 'owner' : 'admin' };
    $('me-email').textContent = email;
    var rb = $('me-role'); rb.textContent = me.role === 'owner' ? 'ВЛАДЕЛЕЦ' : 'АДМИН'; rb.className = 'badge ' + me.role;
    $('t-admins').hidden = me.role !== 'owner'; $('t-tg').hidden = me.role !== 'owner';
    selectTab('ideas'); views('app');
    await loadIdeas(); if (token !== handling) return;
    subscribe();
  }

  function teardown() {
    if (channel && sb) { try { sb.removeChannel(channel); } catch (e) {} }
    channel = null; ideas = new Map(); cardEls = new Map(); unread = 0; updateTitle();
  }

  /* ---------- tabs ---------- */
  function selectTab(name) {
    ['ideas', 'admins', 'tg'].forEach(function (t) {
      $('t-' + t).setAttribute('aria-selected', String(t === name)); $('p-' + t).hidden = t !== name;
    });
    if (name === 'admins') loadAdmins();
    if (name === 'tg') loadTg();
  }
  document.querySelectorAll('.tab').forEach(function (b) { b.addEventListener('click', function () { selectTab(b.getAttribute('data-tab')); }); });

  /* ---------- ideas ---------- */
  async function loadIdeas() {
    var res;
    try { res = await sb.from('ideas').select('*').order('created_at', { ascending: false }).limit(LIMIT); }
    catch (e) { res = { error: e }; }
    if (res.error) { toast(errText(res.error), true); return; }
    ideas = new Map(); (res.data || []).forEach(function (i) { ideas.set(i.id, i); });
    $('limit-note').hidden = (res.data || []).length < LIMIT;
    renderAll();
  }

  function matches(i) {
    if (filter === 'featured') { if (!i.featured) return false; }
    else if (filter !== 'all' && i.status !== filter) return false;
    if (query) {
      var hay = (i.idea + ' ' + (i.nickname || '') + ' ' + (i.tiktok || '') + ' ' + (i.admin_note || '')).toLowerCase();
      if (hay.indexOf(query) === -1) return false;
    }
    return true;
  }

  function renderFilters() {
    var box = $('filters'); if (box.firstChild) return; // строим один раз
    var defs = [['all', 'Все'], ['new', 'Новые'], ['progress', 'В работе'], ['used', 'Использованные'], ['featured', '⭐ Отмеченные'], ['archived', 'Архив']];
    defs.forEach(function (d) {
      var b = el('button', 'fchip', d[1]); b.type = 'button'; b.setAttribute('data-f', d[0]); b.setAttribute('aria-pressed', String(d[0] === filter));
      b.addEventListener('click', function () { filter = d[0]; syncFilters(); renderList(); });
      box.appendChild(b);
    });
    var s = el('input'); s.type = 'text'; s.placeholder = 'Поиск по тексту или нику'; s.setAttribute('aria-label', 'Поиск');
    s.addEventListener('input', function () { query = s.value.trim().toLowerCase(); renderList(); });
    box.appendChild(s);
  }
  function syncFilters() { document.querySelectorAll('#filters .fchip').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-f') === filter)); }); }

  function renderStats() {
    var c = { all: ideas.size, 'new': 0, progress: 0, used: 0, featured: 0 };
    ideas.forEach(function (i) { if (c[i.status] != null) c[i.status]++; if (i.featured) c.featured++; });
    var box = $('stats'); box.textContent = '';
    [['Всего идей', c.all], ['Новые', c['new']], ['В работе', c.progress], ['Отмечено ⭐', c.featured]].forEach(function (s) {
      var d = el('div', 'stat'); d.appendChild(el('b', '', String(s[1]))); d.appendChild(el('span', '', s[0])); box.appendChild(d);
    });
    var pill = $('new-pill'); pill.textContent = c['new'] ? '(' + c['new'] + ')' : '';
  }

  function sortedIdeas() { return Array.from(ideas.values()).sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; }); }

  function renderAll() { renderFilters(); renderStats(); renderList(); }

  function renderList() {
    var box = $('ideas'); box.textContent = ''; cardEls = new Map();
    var list = sortedIdeas().filter(matches);
    if (!list.length) {
      box.appendChild(el('div', 'empty', ideas.size ? 'По этому фильтру ничего нет.' : 'Пока нет идей. Когда кто-то отправит идею на сайте — она появится здесь сама, обновлять страницу не нужно.'));
      return;
    }
    list.forEach(function (i) { var c = buildCard(i); cardEls.set(i.id, c); box.appendChild(c); });
  }

  function buildCard(i) {
    var c = el('article', 'idea' + (i.status === 'new' ? ' is-new' : '')); c.setAttribute('data-id', i.id);
    c.appendChild(el('p', 'text', fullIdea(i.idea)));

    var by = el('div', 'by'), who = el('b', '', i.nickname || 'аноним'); by.appendChild(who);
    if (i.tiktok) { by.appendChild(document.createTextNode(' · ')); var a = el('a', '', '@' + i.tiktok);
      if (validHandle(i.tiktok)) { a.href = 'https://www.tiktok.com/@' + encodeURIComponent(i.tiktok); a.target = '_blank'; a.rel = 'noopener'; } by.appendChild(a); }
    by.appendChild(document.createTextNode(' · ' + fmtDate(i.created_at))); c.appendChild(by);

    var seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Статус');
    STATUS_KEYS.forEach(function (k) {
      var b = el('button', '', STATUS[k]); b.type = 'button'; b.setAttribute('aria-pressed', String(i.status === k));
      b.addEventListener('click', function () { if (i.status !== k) update(i.id, { status: k }); });
      seg.appendChild(b);
    });
    c.appendChild(seg);

    var acts = el('div', 'actions');
    var star = el('button', 'star', i.featured ? '⭐ Хорошая идея' : '☆ Отметить как хорошую'); star.type = 'button'; star.setAttribute('aria-pressed', String(!!i.featured));
    star.addEventListener('click', function () { update(i.id, { featured: !i.featured }); });
    acts.appendChild(star);

    var mention = i.tiktok ? '@' + i.tiktok : (i.nickname || '');
    if (mention) {
      var cp = el('button', 'btn ghost small', 'Скопировать отметку'); cp.type = 'button';
      cp.addEventListener('click', async function () {
        var ok = await copyText('Идея от ' + mention + ' 💡'); toast(ok ? 'Скопировано: Идея от ' + mention : 'Не удалось скопировать', !ok);
      });
      acts.appendChild(cp);
    }
    if (me && me.role === 'owner') {
      var del = el('button', 'btn danger small', 'Удалить'); del.type = 'button';
      del.addEventListener('click', async function () {
        var ok = await confirmBox('Удалить идею?', 'Идея пропадёт навсегда. Если она не нужна, лучше отправьте её в «Архив».', 'Удалить');
        if (!ok) return;
        var r = await sb.from('ideas').delete().eq('id', i.id).select('id');
        if (r.error) toast(errText(r.error), true);
        else if (!r.data || !r.data.length) toast('Не удалось удалить: нет прав.', true);
        else { removeIdea(i.id); toast('Идея удалена'); }
      });
      acts.appendChild(del);
    }
    c.appendChild(acts);

    var note = el('textarea', 'note'); note.placeholder = 'Заметка для админов (видна только вам)'; note.maxLength = 500; note.value = i.admin_note || '';
    note.setAttribute('aria-label', 'Заметка');
    var orig = note.value;
    note.addEventListener('blur', function () {
      var v = note.value.trim(); if (v === (orig || '').trim()) return;
      update(i.id, { admin_note: v || null }, true); orig = v;
    });
    c.appendChild(note);
    return c;
  }

  async function update(id, patch, quiet) {
    var r;
    try { r = await sb.from('ideas').update(patch).eq('id', id).select('*'); } catch (e) { r = { error: e }; }
    if (r.error) { toast(errText(r.error), true); return; }
    if (!r.data || !r.data.length) { toast('Не удалось сохранить: нет прав.', true); return; }
    applyUpdate(r.data[0]); if (!quiet) toast('Сохранено');
  }

  function applyUpdate(row) {
    ideas.set(row.id, row); renderStats();
    var old = cardEls.get(row.id);
    if (old && old.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return; // не мешаем вводу заметки
    if (!matches(row)) { if (old) { old.remove(); cardEls.delete(row.id); } if (!$('ideas').children.length) renderList(); return; }
    var fresh = buildCard(row);
    if (old) { old.replaceWith(fresh); } else { insertSorted(fresh, row); }
    cardEls.set(row.id, fresh);
  }
  function insertSorted(node, row) {
    var box = $('ideas'); var emp = box.querySelector('.empty'); if (emp) emp.remove();
    var placed = false;
    for (var k = 0; k < box.children.length; k++) {
      var other = ideas.get(box.children[k].getAttribute('data-id'));
      if (other && other.created_at < row.created_at) { box.insertBefore(node, box.children[k]); placed = true; break; }
    }
    if (!placed) box.appendChild(node);
  }
  function removeIdea(id) {
    ideas.delete(id); var c = cardEls.get(id); if (c) c.remove(); cardEls.delete(id); renderStats();
    if (!$('ideas').children.length) renderList();
  }

  /* ---------- realtime ---------- */
  function subscribe() {
    channel = sb.channel('ideas-live').on('postgres_changes', { event: '*', schema: 'public', table: 'ideas' }, function (p) {
      if (p.eventType === 'INSERT' && p.new) {
        if (ideas.has(p.new.id)) return;
        ideas.set(p.new.id, p.new); renderStats();
        if (matches(p.new)) { var c = buildCard(p.new); c.classList.add('fresh'); cardEls.set(p.new.id, c); insertSorted(c, p.new); }
        beep(); toast('💡 Новая идея!');
        if (document.hidden) { unread++; updateTitle(); }
      } else if (p.eventType === 'UPDATE' && p.new) { applyUpdate(Object.assign({}, ideas.get(p.new.id) || {}, p.new)); }
      else if (p.eventType === 'DELETE' && p.old) { removeIdea(p.old.id); }
    }).subscribe();
  }

  /* ---------- admins tab (owner) ---------- */
  async function loadAdmins() {
    if (!me || me.role !== 'owner') return;
    var box = $('admins-list'); box.textContent = '';
    var r; try { r = await sb.from('admins').select('email,role,added_at').order('added_at', { ascending: true }); } catch (e) { r = { error: e }; }
    if (r.error) { box.appendChild(el('div', 'empty', errText(r.error))); return; }
    r.data.forEach(function (a) {
      var li = el('div', 'li'), left = el('span', '', a.email + ' ');
      var b = el('span', 'badge ' + (a.role === 'owner' ? 'owner' : 'admin'), a.role === 'owner' ? 'ВЛАДЕЛЕЦ' : 'АДМИН'); left.appendChild(b); li.appendChild(left);
      if (a.role !== 'owner') {
        var rm = el('button', 'btn danger small', 'Убрать'); rm.type = 'button';
        rm.addEventListener('click', async function () {
          var ok = await confirmBox('Убрать админа?', a.email + ' потеряет доступ к панели.', 'Убрать'); if (!ok) return;
          var d = await sb.from('admins').delete().eq('email', a.email).select('email');
          if (d.error) toast(errText(d.error), true); else { toast('Админ убран'); loadAdmins(); }
        });
        li.appendChild(rm);
      }
      box.appendChild(li);
    });
  }
  function adminMsg(t, kind) { var m = $('admin-msg'); m.textContent = t || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); }
  $('admin-form').addEventListener('submit', async function (e) {
    e.preventDefault(); adminMsg('');
    var email = $('new-admin').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { adminMsg('Проверьте почту.', 'err'); return; }
    var r = await sb.from('admins').insert({ email: email, role: 'admin' });
    if (r.error) { adminMsg(r.error.code === '23505' ? 'Эта почта уже в списке.' : errText(r.error), 'err'); return; }
    $('new-admin').value = ''; adminMsg('Добавлено. Пусть откроет эту страницу и создаст аккаунт с этой почтой.', 'ok'); loadAdmins();
  });

  /* ---------- telegram tab (owner) ---------- */
  function tgMsg(t, kind) { var m = $('tg-msg'); m.textContent = t || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); }
  async function loadTg() {
    if (!me || me.role !== 'owner') return;
    var s = $('tg-status'); s.textContent = 'Проверяю…';
    var r; try { r = await sb.rpc('telegram_status'); } catch (e) { r = { error: e }; }
    if (r.error) { s.textContent = errText(r.error); return; }
    s.textContent = r.data && r.data.configured ? '✅ Подключено. Группа: ' + r.data.chat : '⚪ Не подключено. Новые идеи пока видны только в этой панели.';
  }
  function rpcErr(e) {
    var m = String((e && e.message) || '');
    if (m.indexOf('bad_token') !== -1) return 'Токен выглядит неверно. Он должен быть вида 123456789:AAH...';
    if (m.indexOf('bad_chat') !== -1) return 'ID группы неверный. Обычно это число вида -1001234567890.';
    if (m.indexOf('not_configured') !== -1) return 'Сначала сохраните токен и ID группы.';
    return errText(e);
  }
  $('tg-form').addEventListener('submit', async function (e) {
    e.preventDefault(); tgMsg('');
    var r = await sb.rpc('set_telegram', { p_token: $('tg-token').value, p_chat: $('tg-chat').value });
    if (r.error) { tgMsg(rpcErr(r.error), 'err'); return; }
    $('tg-token').value = ''; tgMsg('Сохранено. Нажмите «Отправить тест» — сообщение придёт в группу.', 'ok'); loadTg();
  });
  $('tg-test').addEventListener('click', async function () {
    tgMsg(''); var r = await sb.rpc('test_telegram');
    if (r.error) tgMsg(rpcErr(r.error), 'err'); else tgMsg('Тест отправлен. Проверьте Telegram — сообщение придёт за несколько секунд. Если нет — проверьте, что бот добавлен в группу.', 'ok');
  });
  $('tg-clear').addEventListener('click', async function () {
    var ok = await confirmBox('Отключить уведомления?', 'Токен и ID группы будут удалены из базы.', 'Отключить'); if (!ok) return;
    var r = await sb.rpc('clear_telegram'); if (r.error) tgMsg(rpcErr(r.error), 'err'); else { tgMsg('Отключено.', 'ok'); loadTg(); }
  });

  /* ---------- sound toggle ---------- */
  $('sound-btn').addEventListener('click', function () { soundOn = !soundOn; store('wi_sound', soundOn ? '1' : '0'); setSoundBtn(); if (soundOn) beep(); });

  /* ---------- boot ---------- */
  function boot() {
    soundOn = load('wi_sound') !== '0'; setSoundBtn(); setMode(false);
    if (!configured || !window.supabase || !window.supabase.createClient) {
      views('auth'); $('auth-form').hidden = true; $('auth-toggle').parentNode.hidden = true;
      $('auth-title').textContent = 'Сайт не подключён к базе'; authMsg('Откройте config.js и вставьте данные Supabase (см. README).', 'err'); return;
    }
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
    sb.auth.onAuthStateChange(function (event, session) {
      if (event === 'TOKEN_REFRESHED') return;
      if (event === 'SIGNED_IN' && me && session && session.user && String(session.user.email || '').toLowerCase() === me.email) return; // возврат на вкладку
      setTimeout(function () { onSession(session); }, 0); // не вызывать запросы Supabase прямо внутри колбэка
    });
    sb.auth.getSession().then(function (r) { if (!booted) { booted = true; if (!(r.data && r.data.session)) views('auth'); } });
  }
  boot();
})();
