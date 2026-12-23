// Unsaved work that would be lost: when Start-Client is gone its window closes for good and nothing can be saved any
// more, so the open map stays in the page's own storage (window.js calls WIN.hooks.keep) and is offered when that map
// is opened the next time. The document lies in localStorage, one entry a map, with the names of its pictures that the
// map's folder may not have: the backend forgets the added ones at its end, and a save removes painted ones the map
// doesn't name, which an undo can name again. Those lie in IndexedDB from the moment they are added (a page that closes
// has no time left to write them). The storage belongs to the page's address with its port.
'use strict';

const KEPT = (() => {
  const KEY = 'dg-map-kept:', DAY = 864e5;
  const held = {}; // held["<pkg>/<file>"]: {blob, put}: a picture the map's folder may not have; put: a promise, true when it is stored
  const gone = new Set(); // "<pkg>/<file>": painted pictures a save removed from the map's folder
  let taken = ''; // the map whose kept work is in the page now: its entry goes with a save, or with leaving the map
  let kept = ''; // the map keep() put away in this page

  function pictures(mode, fn) { // fn(store) in one transaction; the value of the request it gives
    return new Promise((ok, no) => {
      const o = indexedDB.open('dg-map-editor', 1);
      o.onupgradeneeded = () => o.result.createObjectStore('pictures');
      o.onerror = () => no(o.error);
      o.onsuccess = () => {
        const db = o.result, t = db.transaction('pictures', mode), r = fn(t.objectStore('pictures'));
        t.oncomplete = () => { db.close(); ok(r && r.result); };
        t.onerror = t.onabort = () => { db.close(); no(t.error); };
      };
    });
  }
  const range = pkg => IDBKeyRange.bound(pkg + '/', pkg + '/\uffff');

  function read(pkg) {
    try {
      const e = JSON.parse(localStorage.getItem(KEY + pkg));
      return e && typeof e.doc === 'string' && JSON.parse(e.doc) ? e : null;
    } catch (e) { return null; }
  }
  function drop(pkg) { // the entry; its pictures stay for an undo
    if (taken === pkg) taken = '';
    if (kept === pkg) kept = '';
    try { localStorage.removeItem(KEY + pkg); } catch (e) { /* no storage */ }
  }
  function forget(pkg) { // the pictures too: the work is thrown away
    drop(pkg);
    for (const k in held) if (k.startsWith(pkg + '/')) held[k].put = null;
    return pictures('readwrite', s => s.delete(range(pkg))).catch(() => {});
  }

  const store = (k, blob) => pictures('readwrite', s => s.put({ blob, at: Date.now() }, k)).then(() => true);
  function hold(pkg, file, blob) {
    const k = pkg + '/' + file;
    held[k] = { blob, put: store(k, blob).catch(() => false) }; // nothing waits for it: a storage can refuse
  }
  async function fetched(pkg, file) { // holds a picture the backend has and the page doesn't
    if (held[pkg + '/' + file]) return;
    try {
      const res = await WIN.call(`/api/asset/${pkg}/${file}`);
      if (res.ok) hold(pkg, file, await res.blob());
    } catch (e) { /* no answer: the call after it says so */ }
  }
  // back gives the backend the removed pictures that json (a map's document) names again, after an undo or a redo; what
  // is wrong when one can't be put back
  async function back(pkg, json) {
    for (const n of names(json)) {
      const file = JSON.parse(n), k = pkg + '/' + file;
      if (!gone.has(k)) continue;
      const to = held[k] ? await upload(pkg, `/api/asset/${pkg}?name=${file}`, held[k].blob) : { error: 'the editor doesn\'t have it any more' };
      if (!to.ok) return `it uses the picture ${file}, which can't be put back into the map's folder (${to.error}).`;
      gone.delete(k);
    }
    return '';
  }
  const names = json => new Set((json || '').match(/"ground\/[\w-]+\.png"/g) || []);
  // tidy removes the pictures no entry needs: those of a page that closed with nothing unsaved. A day old, since a second
  // page may be open.
  async function tidy() {
    try {
      const keys = await pictures('readonly', s => s.getAllKeys()), all = await pictures('readonly', s => s.getAll());
      const old = keys.filter((k, i) => !(all[i].at > Date.now() - DAY) && !read(k.split('/')[0]));
      if (old.length) await pictures('readwrite', s => { for (const k of old) s.delete(k); });
    } catch (e) { /* no storage */ }
  }

  // keep puts the open map's unsaved document away. A storage that refuses is only said in the messages.
  async function keep() {
    if (!S.doc || !updateDirty()) return;
    const pkg = S.pkg, doc = snapshot(), pics = [...names(doc)].map(n => JSON.parse(n)).filter(f => held[pkg + '/' + f]);
    kept = pkg;
    try {
      localStorage.setItem(KEY + pkg, JSON.stringify({ doc, base: S.base, saved: new Date().toISOString(), pics }));
      for (const f of pics) {
        const p = held[pkg + '/' + f];
        if (!(await p.put)) { await store(pkg + '/' + f, p.blob); p.put = Promise.resolve(true); }
      }
    } catch (e) { log('your unsaved changes couldn\'t be kept: ' + (e && e.message || e), 'err'); }
  }

  function when(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return 'the last time';
    const today = d.toDateString() === new Date().toDateString();
    return (today ? 'today' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })) + ', ' +
      d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  // offer asks about the kept work of the map just opened, if there is any. Taken, it is one undo step on the file's
  // version and keeps the file it was made from (S.base), so saving asks when the file was changed since.
  async function offer() {
    const pkg = S.pkg, e = read(pkg);
    if (!e) return;
    if (e.doc === S.savedJSON) { drop(pkg); return; }
    const text = [`${pkg}${S.doc.display ? ' (' + S.doc.display + ')' : ''} has changes from ${when(e.saved)} that weren't saved.`];
    if (e.base !== S.base && !S.delivered) text.push('The map\'s file was changed since then. When you save your changes, the editor asks before they replace what is in the file.');
    const a = await WIN.ask({ key: 'kept', title: 'Go on where you were?', text,
      buttons: [{ v: 'drop', t: 'Throw them away', gap: true }, { v: 'take', t: 'Go on with them', primary: true }] });
    if (S.pkg !== pkg) return;
    if (a === 'drop') { forget(pkg); return; }
    const doc = await pictureBack(pkg, e);
    if (S.pkg !== pkg) return;
    pushUndo();
    S.doc = JSON.parse(doc);
    S.base = e.base;
    taken = pkg;
    fixSel();
    changed();
    log(`${pkg}: your changes from ${when(e.saved)} are back, not saved yet`, 'ok');
  }
  // the kept pictures go to the backend again; one whose name is taken by now gets another, in the document too
  async function pictureBack(pkg, e) {
    let doc = e.doc;
    try {
      for (const file of e.pics || []) {
        const p = await pictures('readonly', s => s.get(pkg + '/' + file));
        const to = p ? await upload(pkg, `/api/asset/${pkg}?name=${file}`, p.blob) : { error: 'the picture wasn\'t kept' };
        if (to.ok && to.file !== file) doc = doc.split(JSON.stringify(file)).join(JSON.stringify(to.file));
        else if (!to.ok) log(`${file}: ${to.error}`, 'err');
      }
    } catch (err) { log('the pictures of your changes: ' + (err && err.message || err), 'err'); }
    return doc;
  }

  // upload gives a picture to the backend, which has it until Save or its end, and holds it here
  async function upload(pkg, url, blob) {
    let j;
    try {
      const res = await WIN.call(url, { method: 'POST', body: blob });
      j = await res.json().catch(() => ({ error: res.statusText }));
    } catch (e) { j = { error: SILENT }; }
    if (j.ok) hold(pkg, j.file, blob);
    return j;
  }

  tidy();
  return {
    keep, offer, upload,
    // before a save: it can remove pictures the file named and the document no longer does, and needs those named again;
    // gives why it can't be done
    saving: async (pkg, was, sent) => {
      const now = names(sent);
      await Promise.all([...names(was)].filter(n => !now.has(n)).map(n => fetched(pkg, JSON.parse(n))));
      return back(pkg, sent);
    },
    back,
    // after it: what was put away while the answer was awaited is put away again, with the file's new hash
    saved: (pkg, removed) => { for (const f of removed || []) gone.add(pkg + '/' + f); const again = kept === pkg && S.pkg === pkg; drop(pkg); if (again) keep(); },
    left: pkg => { if (taken === pkg || kept === pkg) forget(pkg); }, // the map is closed, its changes saved, undone or thrown away
    // a new map: nothing of an earlier one of its name
    fresh: pkg => { for (const k of [...gone, ...Object.keys(held)]) if (k.startsWith(pkg + '/')) { delete held[k]; gone.delete(k); } return forget(pkg); },
    listed: (pkg, list) => { for (const a of list) if (!a.saved) fetched(pkg, a.file); }, // the added ones a page before this one gave the backend
  };
})();
WIN.hooks.keep = KEPT.keep;
