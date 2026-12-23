// A page in Edge for the editor's tests, over the browser's own debugging protocol: no other package is needed (Node 22
// or newer). Headless by default, so nothing shows on the desktop and nothing takes the keyboard.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const sleep = ms => new Promise(r => setTimeout(r, ms));
const PLACES = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "/usr/bin/microsoft-edge", "/usr/bin/chromium", "/usr/bin/google-chrome"];

// attach talks to a page that is already there: port is the debugging port, match(url) picks the page
export async function attach(port, match = () => true) {
  let t;
  for (let i = 0; i < 100 && !t; i++) {
    try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === "page" && match(x.url)); } catch { /* not up yet */ }
    if (!t) await sleep(100);
  }
  if (!t) throw new Error("no page on port " + port);
  const ws = new WebSocket(t.webSocketDebuggerUrl), waits = new Map(), errors = [], p = { on: null }; // on: hears every message, for what this file has no call for
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0;
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    p.on?.(d);
    if (d.id) { const w = waits.get(d.id); waits.delete(d.id); if (!w) return; if (d.error) w.no(new Error(d.error.message)); else w.ok(d.result); }
    else if (d.method === "Page.javascriptDialogOpening") send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {}); // "leave this page?" with unsaved work
    else if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    else if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map(a => a.value ?? a.description).join(" "));
    else if (d.method === "Log.entryAdded" && d.params.entry.level === "error") errors.push(`${d.params.entry.text} ${d.params.entry.url || ""}`);
  };
  const send = (method, params = {}) => new Promise((ok, no) => {
    const id = ++n, late = setTimeout(() => { waits.delete(id); no(new Error("no answer to " + method)); }, 60000);
    waits.set(id, { ok: v => { clearTimeout(late); ok(v); }, no: e => { clearTimeout(late); no(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
  for (const d of ["Runtime", "Page", "Log"]) await send(d + ".enable");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }); // the page sees focus and blur though no window has the keyboard
  Object.assign(p, {
    errors, send,
    async eval(code) { // the value of an expression; a promise is waited for
      const r = await send("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async open(url) { await send("Page.navigate", { url }); await p.until("document.readyState === 'complete'", 120000); },
    async until(code, ms = 15000) { for (const end = Date.now() + ms; ;) { let v; try { v = await p.eval(code); } catch { /* between two pages */ } if (v) return v; if (Date.now() > end) throw new Error("waited in vain for " + code); await sleep(30); } },
    size: (width, height, scale = 1) => send("Emulation.setDeviceMetricsOverride", { width: Math.round(width / scale), height: Math.round(height / scale), deviceScaleFactor: scale, mobile: false }),
    async shot(file) { await sleep(250); writeFileSync(file, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")); },
    async click(css, n = 0) { // a real click in the middle of the n-th element, scrolled into view
      const b = await p.until(`(() => { const e = document.querySelectorAll(${JSON.stringify(css)})[${n}]; if (!e) return null; e.scrollIntoView({block: "nearest"}); const r = e.getBoundingClientRect(); return r.width ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`);
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: b[0], y: b[1], button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
    },
    text: text => send("Input.insertText", { text }),
    async key(key, mod = 0) { // mod: 1 Alt, 2 Ctrl, 8 Shift
      const code = { Tab: 9, Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, Backspace: 8 }[key] || key.toUpperCase().charCodeAt(0);
      const text = key === "Enter" ? "\r" : key.length === 1 && !(mod & 3) ? key : undefined;
      await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key.length === 1 ? (/\d/.test(key) ? "Digit" : "Key") + key.toUpperCase() : key, windowsVirtualKeyCode: code, modifiers: mod, text });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code, modifiers: mod });
    },
    close: () => ws.close(),
  });
  return p;
}

// edge starts a browser of its own (a profile that is thrown away) and gives its page; end() ends it
export async function edge() {
  const exe = process.env.EDGE || PLACES.find(existsSync), profile = mkdtempSync(join(tmpdir(), "mapedit-"));
  if (!exe) throw new Error("no Edge or Chrome was found: name one in EDGE");
  const child = spawn(exe, ["--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + profile, "--no-first-run", "--disable-extensions", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--window-size=1440,900", "about:blank"], { stdio: "ignore" });
  const file = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 200 && !existsSync(file); i++) await sleep(50);
  await sleep(50);
  const p = await attach(readFileSync(file, "utf8").split("\n")[0].trim());
  await p.size(1440, 900);
  p.end = async kill => {
    const gone = new Promise(r => child.once("exit", r));
    if (kill) child.kill("SIGKILL"); else await p.send("Browser.close").catch(() => {});
    await Promise.race([gone, sleep(5000)]);
    for (let i = 0; i < 20; i++) try { rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(200); }
  };
  return p;
}
