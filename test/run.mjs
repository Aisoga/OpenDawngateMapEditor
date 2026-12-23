// Runs the page's self-tests in headless Edge, several at the same time: node test/run.mjs [name...]
//   the page's own (?selftest=<name>, DEVELOPING.md *Self-tests*) and window.mjs' (the strip, the dialogs, the close,
//   Test, the folders: what needs a window or a backend that goes away)
//   SERVER=<OpenDawngateServer's server folder> (default: ../server; Go builds its tools/mapedit; BACKEND=<exe>: that one)
//   COPY=<a game copy: the folder with game\Data, only read>   JOBS=<n> at the same time (default 4)
//   ALL=1: the passed lines too   SHOTS=<folder>: window.mjs' pictures
// Exit 1 when one fails.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { edge } from "./edge.mjs";
import { prepare, server, start } from "./backend.mjs";
import { cases } from "./window.mjs";

const MARSH = "CM_Marsh", GROVE = "CM_Grove";
const describe = () => encodeURIComponent(JSON.stringify(JSON.parse(readFileSync(join(server, "testdata/maprules/describe.json"), "utf8")).cases));
const PAGE = { // the self-test: its map (none: CM_Ring), what else the address has
  1: {}, save: {}, frame: {}, views: {}, edit6: { map: GROVE }, bindings: {}, newname: {}, "newname-save": {},
  props: {}, "props-save": {}, propsel: {}, once: { map: "CM_Pass" }, fill: {}, derived: { map: MARSH }, overlays: {}, feedback: {},
  ground: {}, "ground-save": {}, groundio: {}, "groundio-save": {}, void: { map: "CM_Pass" }, "void-save": { map: "CM_Pass" },
  camps: { map: GROVE }, "camps-save": { map: GROVE }, narrow: { map: MARSH }, rules: { more: () => "&vectors=" + describe() }, "rules-save": {},
  "3d": {}, grass3d: {}, water3d: { map: "CM_Water" }, "3d-edit": { map: MARSH, small: true }, height3d: { map: MARSH, small: true },
  draw3d: { map: MARSH, small: true }, "draw3d-save": { map: MARSH, small: true },
  live3d: { map: MARSH, small: true, alone: true }, // it times its steps against a frame of 60 a second
};
const names = process.argv.length > 2 ? process.argv.slice(2) : [...Object.keys(cases), ...Object.keys(PAGE).sort((a, b) => /3d|ground/.test(b) - /3d|ground/.test(a))];
for (const n of names) if (!PAGE[n] && !cases[n]) { console.error("no self-test " + n); process.exit(2); }

async function run(made, n, worker) {
  const b = await start(made, n, join(made.dir, "cache" + worker)), page = await edge(), t0 = Date.now();
  let text = "", state = "failed";
  try {
    if (cases[n]) {
      const lines = [];
      const say = (ok, msg) => { lines.push((ok ? "PASS " : "FAIL ") + msg); return !!ok; };
      try { await cases[n]({ page, b, say, url: (q = "") => b.base + q + "#t=" + b.token }); } catch (e) { say(false, "threw: " + (e.stack || e)); }
      text = lines.join("\n");
      if (lines.length && !lines.some(l => l.startsWith("FAIL"))) state = "passed";
    } else {
      const { map = "CM_Ring", more, small } = PAGE[n];
      if (small) await page.size(1280, 800); // the 3-D view is drawn without a graphics card here
      await page.open(`${b.base}?open=${map}&selftest=${n}${more ? more() : ""}#t=${b.token}`);
      try { state = await page.until("document.body.dataset.selftest", 900000); } catch (e) { text = "FAIL " + e.message + "\n"; }
      text += await page.eval("document.querySelector('#selftest').textContent");
    }
  } catch (e) { text += "\nFAIL " + (e.stack || e); state = "failed"; } finally { await page.end(); await b.end(); }
  // a refused or unanswered call is the tests' own (New with a bad name, Start-Client gone), and the token's refusals are in ctl.refused
  const more = page.errors.filter(e => !/^Failed to load resource: .*(status of 4\d\d |ERR_EMPTY_RESPONSE|ERR_CONNECTION_)/.test(e)).map(e => "FAIL in the console: " + e).concat(b.ctl.refused.map(c => "FAIL refused: " + c));
  const lines = text.split("\n").filter(Boolean), bad = lines.filter(l => l.startsWith("FAIL")).concat(more);
  const ok = state === "passed" && !bad.length;
  console.log(`${n}: ${ok ? "passed" : "FAILED"} (${lines.length}, ${Math.round((Date.now() - t0) / 1000)} s)` + (process.env.ALL ? lines.concat(more) : bad).map(l => "\n  " + l).join(""));
  return ok;
}

const made = prepare();
const alone = names.filter(n => PAGE[n]?.alone), most = names.filter(n => !alone.includes(n));
let next = 0, bad = 0;
try {
  await Promise.all(Array.from({ length: Math.min(+process.env.JOBS || 4, most.length) }, async (_, w) => {
    while (next < most.length) if (!await run(made, most[next++], w)) bad++;
  }));
  for (const n of alone) if (!await run(made, n, 0)) bad++;
} finally { made.end(); }
console.log(bad ? `${bad} of ${names.length} failed` : `all ${names.length} passed`);
process.exit(bad ? 1 : 0);
