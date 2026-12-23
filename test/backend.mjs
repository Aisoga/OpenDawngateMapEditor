// The backend for the tests: OpenDawngateServer's tools/mapedit on scratch folders, with a stand-in for the launcher in
// front of it that has what only the launcher has: the token, the content policy, Test and the folders' windows. No
// game starts and no folder opens; a test says through ctl what happens, and reads there what the page asked for.
import { createServer, request } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer as probe } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sleep } from "./edge.mjs";

export const root = resolve(import.meta.dirname, "..");
export const server = resolve(process.env.SERVER || join(root, "../server")); // OpenDawngateServer's server folder
const copy = process.env.COPY || ""; // a game copy, only read: the folder with game\Data
export const MARKER = "delivered.txt"; // in a map's folder: it came from a server
const POLICY = "default-src 'self'; img-src 'self' data:; style-src 'self'; font-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'";

// prepare builds the backend once (BACKEND=<exe>: that one instead)
export function prepare() {
  const dir = mkdtempSync(join(tmpdir(), "mapedit-test-"));
  let exe = process.env.BACKEND;
  if (!exe) {
    exe = join(dir, "mapedit.exe");
    execFileSync("go", ["build", "-o", exe, "./tools/mapedit"], { cwd: server, stdio: "inherit" });
  }
  return { dir, exe, end() { for (let i = 0; i < 20; i++) try { rmSync(dir, { recursive: true, force: true }); return; } catch { execFileSync(process.execPath, ["-e", "setTimeout(()=>{},200)"]); } } };
}
const freePort = () => new Promise(ok => { const s = probe().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// start gives {base, maps, ctl, end}: a backend of its own on a fresh copy of the test maps
export async function start(made, name, cache) {
  const dir = join(made.dir, name), maps = join(dir, "maps"), port = await freePort(), token = randomBytes(32).toString("hex");
  mkdirSync(dir, { recursive: true });
  cpSync(join(server, "testdata/maps"), maps, { recursive: true });
  let child, said, own; // own: the backend's token, which it prints with its address
  async function launch() {
    child = spawn(made.exe, ["-addr", "127.0.0.1:" + port, "-pages", root, "-maps", maps, "-out", join(dir, "out"), "-cache", cache, ...(copy ? ["-copy", copy] : [])], { stdio: ["ignore", "pipe", "pipe"] });
    said = own = "";
    child.stdout.on("data", d => { const m = /#t=([0-9a-f]{64})/.exec(d); if (m) own = m[1]; });
    child.stderr.on("data", d => { said = (said + d).slice(-4000); });
    for (let i = 0; ; i++) {
      try { if (own && (await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { "X-OpenDawngate-Map-Editor": own } })).ok) break; } catch { /* not up yet */ }
      if (i > 100 || child.exitCode !== null) throw new Error("the backend doesn't start: " + said);
      await sleep(100);
    }
  }
  async function stop() {
    const gone = new Promise(ok => child.once("exit", ok));
    child.kill();
    await Promise.race([gone, sleep(5000)]);
  }
  await launch();
  const ctl = {
    off: "", // why Test can't start ("": it can)
    test: null, tail: [], // GET /api/test's answer
    answer: null, // async (pkg) => [status, body]: POST /api/test's
    show: null, // (pkg, what) => [status, body]: POST /api/show's
    gone: false, // Start-Client is gone: nothing answers
    hold: null, // async (call) => {}: awaited before a call goes on, as the backend's lock on a map makes it wait
    under: new Set(), // the calls under way
    calls: [], refused: [], // every call ("POST /api/save/CM_Ring"), and those without the token or the type they need
  };
  const say = (r, code, body) => { r.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(body)); };
  const front = createServer({ maxHeaderSize: 1 << 20 }, async (q, r) => {
    if (ctl.gone) { q.socket.destroy(); return; }
    const path = q.url.split("?")[0], call = q.method + " " + path;
    ctl.calls.push(call);
    const now = { call };
    ctl.under.add(now);
    r.on("close", () => ctl.under.delete(now));
    if (ctl.hold) await ctl.hold(call);
    r.setHeader("Content-Security-Policy", POLICY);
    r.setHeader("X-Content-Type-Options", "nosniff");
    if ((q.method !== "GET" || (path.startsWith("/api/") && !path.startsWith("/api/asset/"))) && q.headers["x-opendawngate-map-editor"] !== token) {
      ctl.refused.push(call);
      return say(r, 403, { error: "no token" });
    }
    const picture = /^\/api\/(asset|ground-tile)\//.test(path), long = +q.headers["content-length"] > 0;
    if (q.method === "POST" && long && !picture && q.headers["content-type"] !== "application/json") ctl.refused.push(call + " isn't said to be JSON");
    let m;
    if (path === "/api/test") return say(r, 200, { test: ctl.test, tail: ctl.tail });
    if (path === "/api/test-stop") { ctl.stop = q.url; if (ctl.test) ctl.test.stopped = true; return say(r, 200, { ok: true }); }
    if ((m = /^\/api\/test\/(\w+)$/.exec(path))) return say(r, ...(ctl.answer ? await ctl.answer(m[1]) : [409, { ok: false, error: "no test here" }]));
    if ((m = /^\/api\/show\/(\w+)$/.exec(path))) {
      let body = "";
      for await (const d of q) body += d;
      return say(r, ...(ctl.show ? ctl.show(m[1], JSON.parse(body).what) : [404, { ok: false, error: "There is no folder yet." }]));
    }
    if (!own) { q.socket.destroy(); return; } // the backend is starting again and hasn't said its token: as if it weren't up
    const headers = { ...q.headers, host: "127.0.0.1:" + port };
    if (headers.origin) headers.origin = "http://127.0.0.1:" + port;
    if (headers["x-opendawngate-map-editor"]) headers["x-opendawngate-map-editor"] = own;
    const f = request({ host: "127.0.0.1", port, method: q.method, path: q.url, headers }, a => {
      if (path !== "/api/state" || a.statusCode !== 200) { r.writeHead(a.statusCode, a.headers); a.pipe(r); return; }
      let b = "";
      a.on("data", d => { b += d; }).on("end", () => say(r, a.statusCode, { ...JSON.parse(b), test: { enabled: !ctl.off, reason: ctl.off } }));
    });
    f.on("error", () => q.socket.destroy());
    q.pipe(f);
  });
  await new Promise(ok => front.listen(0, "127.0.0.1", ok));
  return {
    maps, ctl, token, base: `http://127.0.0.1:${front.address().port}/`,
    async again() { await stop(); await launch(); }, // Start-Client ended and was started again
    async end() { front.closeAllConnections(); front.close(); await stop(); },
  };
}
