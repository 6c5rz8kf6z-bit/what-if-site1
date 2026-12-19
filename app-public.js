(function () {
  'use strict';
  var cfg = window.SITE_CONFIG || {};
  var $ = function (id) { return document.getElementById(id); };
  var configured = typeof cfg.SUPABASE_URL === 'string' && /^https:\/\//.test(cfg.SUPABASE_URL) && cfg.SUPABASE_URL.indexOf('PASTE') === -1 &&
    typeof cfg.SUPABASE_ANON_KEY === 'string' && cfg.SUPABASE_ANON_KEY.length > 20 && cfg.SUPABASE_ANON_KEY.indexOf('PASTE') === -1;

  var form = $('idea-form'), ideaEl = $('idea'), tiktokEl = $('tiktok'), nickEl = $('nickname'),
      hpEl = $('website'), sendBtn = $('send'), msgEl = $('msg'), countEl = $('count');
  var sending = false, sb = null;

  function store(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  if (cfg.CHANNEL_NAME) { $('brand-name').textContent = String(cfg.CHANNEL_NAME).toUpperCase() + '?'; }
  if (typeof cfg.TIKTOK_URL === 'string' && /^https:\/\//.test(cfg.TIKTOK_URL)) {
    var a = $('tt-link'); a.href = cfg.TIKTOK_URL; a.hidden = false;
  }

  if (configured && window.supabase && window.supabase.createClient) {
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  } else {
    $('setup-banner').hidden = false;
  }

  function setMsg(text, kind) { msgEl.textContent = text || ''; msgEl.className = 'msg' + (kind ? ' ' + kind : ''); }
  function updateCount() { countEl.textContent = ideaEl.value.length + ' / 500'; }

  function deviceId() {
    var id = load('wi_device');
    if (id && /^[A-Za-z0-9-]{8,64}$/.test(id)) return id;
    try { id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : null; } catch (e) { id = null; }
    if (!id) id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    store('wi_device', id);
    return id;
  }

  // убираем «А что, если» в начале — оно уже подставлено слева
  function clean(text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/^а\s+что[\s,]+(будет[\s,]+)?если[\s,.…:-]*/i, '').trim();
    t = t.replace(/^[…\.]+\s*/, '').trim();
    return t;
  }

  // черновик не пропадает при обновлении страницы
  var draft = load('wi_draft');
  if (draft) { ideaEl.value = draft; }
  var savedHandle = load('wi_tiktok'); if (savedHandle) tiktokEl.value = savedHandle;
  var savedNick = load('wi_nick'); if (savedNick) nickEl.value = savedNick;
  updateCount();

  ideaEl.addEventListener('input', function () { updateCount(); store('wi_draft', ideaEl.value); setMsg(''); });
  document.querySelectorAll('.chip').forEach(function (c) {
    c.addEventListener('click', function () {
      ideaEl.value = c.getAttribute('data-s'); updateCount(); store('wi_draft', ideaEl.value); ideaEl.focus(); setMsg('');
    });
  });

  function showDone(title, text) {
    $('done-title').textContent = title || 'Идея улетела!';
    $('done-text').textContent = text || 'Спасибо! Я обязательно её прочитаю. Если она станет роликом — отмечу тебя.';
    form.hidden = true; $('done').hidden = false;
    $('again').focus();
  }
  $('again').addEventListener('click', function () {
    $('done').hidden = true; form.hidden = false; ideaEl.value = ''; updateCount(); setMsg(''); ideaEl.focus();
  });

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (sending) return;
    setMsg('');
    if (hpEl.value) { showDone(); return; } // бот заполнил скрытое поле

    var text = clean(ideaEl.value);
    if (text.length < 5) { setMsg('Напиши идею чуть подробнее — хотя бы пару слов.', 'err'); ideaEl.focus(); return; }
    if (text.length > 500) { setMsg('Слишком длинно — сократи до 500 символов.', 'err'); ideaEl.focus(); return; }

    var handle = tiktokEl.value.trim().replace(/^@+/, '');
    if (handle && !/^[A-Za-z0-9._]{2,30}$/.test(handle)) {
      setMsg('В нике TikTok можно только латинские буквы, цифры, точку и «_». Или оставь поле пустым.', 'err'); tiktokEl.focus(); return;
    }
    var nick = nickEl.value.replace(/\s+/g, ' ').trim().slice(0, 40);

    var last = Number(load('wi_last') || 0);
    if (Date.now() - last < 10000) { setMsg('Подожди несколько секунд перед следующей идеей.', 'err'); return; }

    if (!sb) { setMsg('Сайт ещё не настроен владельцем. Попробуй позже.', 'err'); return; }

    sending = true; sendBtn.disabled = true; sendBtn.textContent = 'Отправляю…';
    try {
      var res = await sb.from('ideas').insert({ idea: text, nickname: nick || null, tiktok: handle || null, device_id: deviceId() });
      if (res.error) {
        var m = String(res.error.message || '');
        if (m.indexOf('duplicate') !== -1) {
          store('wi_draft', null); showDone('Такая идея уже есть!', 'Похоже, кто-то уже предложил то же самое — значит, идея точно интересная. Придумай ещё!');
        } else if (m.indexOf('rate_limit') !== -1) {
          setMsg('Ты отправил много идей подряд. Передохни немного и попробуй чуть позже.', 'err');
        } else if (m.indexOf('bad_tiktok') !== -1) {
          setMsg('Проверь ник TikTok: латинские буквы, цифры, точка и «_».', 'err');
        } else {
          setMsg('Не получилось отправить. Проверь интернет и попробуй ещё раз — твой текст сохранён.', 'err');
        }
      } else {
        store('wi_last', String(Date.now())); store('wi_draft', null);
        if (handle) store('wi_tiktok', handle); if (nick) store('wi_nick', nick);
        showDone();
      }
    } catch (err) {
      setMsg('Нет связи с сайтом. Проверь интернет и попробуй ещё раз — твой текст сохранён.', 'err');
    } finally {
      sending = false; sendBtn.disabled = false; sendBtn.textContent = 'Отправить идею';
    }
  });

  // ---- «Идеи, которые я отметил» ----
  function fullIdea(t) {
    var s = 'А что, если ' + String(t || '').trim();
    if (!/[?!.…]$/.test(s)) s += '?';
    return s;
  }
  async function loadHall() {
    if (!sb) return;
    try {
      var res = await sb.from('hall_of_fame').select('id,idea,nickname,tiktok,created_at').order('created_at', { ascending: false }).limit(24);
      if (res.error || !res.data || !res.data.length) return;
      var box = $('hall'); box.textContent = '';
      res.data.forEach(function (r) {
        var item = document.createElement('div'); item.className = 'item';
        var q = document.createElement('q'); q.textContent = fullIdea(r.idea); item.appendChild(q);
        var handle = (typeof r.tiktok === 'string' && /^[A-Za-z0-9._]{2,30}$/.test(r.tiktok)) ? r.tiktok : '';
        if (handle) {
          var link = document.createElement('a'); link.className = 'by'; link.textContent = 'Автор: @' + handle;
          link.href = 'https://www.tiktok.com/@' + encodeURIComponent(handle); link.target = '_blank'; link.rel = 'noopener'; item.appendChild(link);
        } else if (r.nickname) {
          var by = document.createElement('span'); by.className = 'by'; by.textContent = 'Автор: ' + r.nickname; item.appendChild(by);
        }
        box.appendChild(item);
      });
      $('hall-sec').hidden = false;
    } catch (e) { /* витрина необязательна */ }
  }
  loadHall();
})();
