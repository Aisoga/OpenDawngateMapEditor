// The page's side of its window and of Start-Client, loaded first: the title strip (dragging, the buttons, the top
// edge), the close that asks first, the calls with this run's token, and the page's own dialogs. The rest of the page
// uses WIN and leaves this file alone.
//
//   WIN.call(path, opt)       fetch with the token where the backend wants it (every call under /api/ goes through here)
//   WIN.ask({title, text, buttons, key})   the page's question; the promise gives the pressed button's v, null for Escape.
//                             buttons: [{v, t, primary, gap}], left to right (gap: the space after it); Enter presses the
//                             primary one. key: while a question of that key is open, asking it again gives null at once
//   WIN.modal(dlg)            shows a <dialog>: what is behind it and its keys are off until it closes, the strip stays
//   WIN.title(name, unsaved)  the open map's name in the strip, with the mark
//   WIN.shown()               the first screen is drawn: the window comes on the screen (once)
//   WIN.hooks.close()         a promise: true when the window may close (it asks about unsaved work itself)
//   WIN.hooks.unsaved()       whether something is unsaved (the browser's own "Leave?" outside the window)
//   WIN.hooks.keep()          the close is final (Start-Client is gone, no call gets through): keep the work now, in the
//                             page's own storage; a promise is waited for, the window waits 3 seconds
//
// The window is Start-Client's (window.chrome.webview: no title bar of Windows' own). In a browser the strip has no
// buttons, and the browser has its own.
'use strict';

const WIN = (() => {
  const $ = id => document.getElementById(id), root = document.documentElement;
  const TOKEN = 'X-OpenDawngate-Map-Editor', KEEP = 'dg-map-token';
  let token = '';
  const m = /(?:^#|&)t=([0-9a-f]{64})/.exec(location.hash);
  if (m) {
    token = m[1];
    try { sessionStorage.setItem(KEEP, token); } catch (e) { /* no storage: this load has it */ }
    history.replaceState(null, '', location.pathname + location.search);
  } else {
    try { token = sessionStorage.getItem(KEEP) || ''; } catch (e) { /* none */ }
  }
  function call(path, opt) {
    const o = Object.assign({ cache: 'no-store', credentials: 'omit' }, opt);
    if (token && path.startsWith('/api/')) o.headers = Object.assign({ [TOKEN]: token }, o.headers);
    return fetch(path, o);
  }

  // ---- the window --------------------------------------------------------------------------------------------
  const wv = window.chrome && window.chrome.webview;
  const post = msg => { if (wv) { try { wv.postMessage(msg); } catch (e) { /* the window is going */ } } };
  const hooks = { close: async () => true, unsaved: () => false, keep: () => {} };
  let closing = false;
  window.appWindowEvent = e => { // what the window tells the page
    if (e.event === 'max') {
      root.classList.toggle('max', !!e.on);
      $('emax').title = e.on ? 'Restore' : 'Maximise';
      $('emax').setAttribute('aria-label', $('emax').title);
    } else if (e.event === 'close' && e.final) {
      Promise.resolve().then(() => hooks.keep()).catch(() => {}).then(() => post('close-yes'));
    } else if (e.event === 'close') {
      if (hooks.unsaved()) post('close-no'); // it stays while the question is open
      if (closing) return;
      closing = true;
      hooks.close().catch(() => false).then(yes => { closing = false; if (yes) post('close-yes'); });
    }
  };
  if (!wv) {
    root.classList.add('browser');
    window.addEventListener('beforeunload', e => { if (hooks.unsaved()) e.preventDefault(); });
    window.addEventListener('pagehide', () => { hooks.keep(); }); // no window says that it closes for good
  }
  $('estrip').addEventListener('mousedown', e => {
    if (e.button === 0 && !e.target.closest('button')) post('drag'); // the second press of a double click maximises
  });
  $('estrip').addEventListener('contextmenu', e => e.preventDefault());
  document.querySelectorAll('.grip').forEach(g => g.addEventListener('mousedown', e => { if (e.button === 0) post(g.dataset.size); }));
  $('emin').onclick = () => post('min');
  $('emax').onclick = () => post('max');
  $('eclose').onclick = () => post('close');
  // a file dropped beside a field would open in the page's place, and the map with it would be gone
  for (const ev of ['dragover', 'drop']) {
    window.addEventListener(ev, e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files') || (e.target.closest && e.target.closest('input[type=file]'))) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
    });
  }

  // ---- dialogs -----------------------------------------------------------------------------------------------
  // The open ones, the last on top. They aren't showModal's: that would take the strip away as well, and the window
  // couldn't be moved or minimised while a question is open.
  const open = [];
  const prune = () => { while (open.length && !open[open.length - 1].dlg.open) open[open.length - 1].end(); }; // closed, its event still to come
  const OUTSIDE = '#estrip, .grip, #eveil, #selftest, script';
  function cover() { // what is behind the top dialog can't be reached
    const top = open.length ? open[open.length - 1].dlg : null;
    $('eveil').hidden = !top;
    for (const el of document.body.children) if (!el.matches(OUTSIDE)) el.inert = !!top && el !== top;
  }
  const fields = dlg => [...dlg.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
    .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
  function modal(dlg) {
    prune();
    if (open.some(o => o.dlg === dlg)) return;
    const o = { dlg, before: document.activeElement, end: null };
    o.end = () => { // once: the dialog is closed
      const i = open.indexOf(o);
      if (i < 0) return;
      open.splice(i, 1);
      dlg.removeEventListener('close', o.end);
      if (dlg.open) dlg.close();
      cover();
      if (o.before && o.before.isConnected && o.before !== document.body) o.before.focus({ preventScroll: true });
    };
    open.push(o);
    dlg.style.zIndex = 60 + open.length;
    $('eveil').style.zIndex = 60;
    dlg.addEventListener('close', o.end);
    cover();
    dlg.show();
    const first = dlg.querySelector('[data-first]') || fields(dlg)[0];
    if (first) first.focus(); else { dlg.tabIndex = -1; dlg.focus(); }
  }
  const TYPING = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea';
  window.addEventListener('keydown', e => { // first of all the page's keys: with a dialog open they are the dialog's
    prune();
    const top = open[open.length - 1];
    if (!top) return;
    e.stopImmediatePropagation();
    const ae = document.activeElement, inside = top.dlg.contains(ae);
    if (e.key === 'Escape') { e.preventDefault(); if (top.cancel) top.cancel(); else top.end(); }
    else if (e.key === 'Tab') {
      const f = fields(top.dlg), i = f.indexOf(ae);
      e.preventDefault();
      if (f.length) f[(i < 0 ? (e.shiftKey ? f.length - 1 : 0) : i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    } else if (e.key === 'Enter' && top.enter && !(inside && ae.tagName === 'BUTTON')) { e.preventDefault(); if (!e.repeat) top.enter(); }
    else if (e.key === 'Enter' && e.repeat) e.preventDefault(); // the key that opened it, still held
    else if (/^F\d/.test(e.key) || ((e.ctrlKey || e.metaKey) && !e.altKey && !(inside && ae.matches(TYPING)))) e.preventDefault();
    else if (!inside) e.preventDefault();
  }, true);

  const asked = new Set();
  function ask(q) {
    const key = q.key || q.title;
    if (asked.has(key)) return Promise.resolve(null);
    asked.add(key);
    return new Promise(done => {
      const dlg = document.createElement('dialog'), h2 = document.createElement('h2'), menu = document.createElement('menu');
      dlg.className = 'ask';
      dlg.setAttribute('role', 'alertdialog');
      dlg.setAttribute('aria-label', q.title);
      h2.textContent = q.title;
      dlg.append(h2);
      for (const t of [].concat(q.text)) { const p = document.createElement('p'); p.textContent = t; dlg.append(p); }
      let o = null;
      const answer = v => { asked.delete(key); o.end(); dlg.remove(); done(v); };
      for (const b of q.buttons) {
        const el = document.createElement('button');
        el.type = 'button';
        el.textContent = b.t;
        el.dataset.v = b.v;
        if (b.primary) { el.className = 'primary'; el.dataset.first = ''; }
        if (b.gap) el.classList.add('gap');
        el.onclick = () => answer(b.v);
        menu.append(el);
      }
      dlg.append(menu);
      document.body.append(dlg);
      modal(dlg);
      o = open[open.length - 1];
      o.cancel = () => answer(null);
      o.enter = () => { const p = menu.querySelector('.primary'); if (p) p.click(); };
    });
  }

  return {
    hooks, call, ask, modal,
    title(name, unsaved) { $('etitle').textContent = name || ''; $('emark').hidden = !unsaved; },
    // sent once the strip's type is loaded and two frames are drawn (or, should a font never arrive, after a second)
    shown() {
      let said = false;
      const say = () => { if (said) return; said = true; requestAnimationFrame(() => requestAnimationFrame(() => post('shown'))); };
      document.fonts.ready.then(say, say);
      setTimeout(say, 1000);
    },
  };
})();
