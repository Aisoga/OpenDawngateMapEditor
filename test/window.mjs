// What the page's own self-tests can't do from inside: the window's side (a stand-in for window.chrome.webview hears
// what the page posts), real keys and clicks, the page closed and opened again, Start-Client gone, a Test's steps.
// Each case gets {page, b, say, url}: Edge's page, the backend (backend.mjs), say(ok, text), the page's address.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MARKER } from "./backend.mjs";
import { sleep } from "./edge.mjs";

const RING = "?open=CM_Ring";
const TYPES = "drag min max close size-top size-topleft size-topright close-yes close-no shown".split(" ");

// inWindow: from the next load on the page is in Start-Client's window; posts() gives what it told it since
async function inWindow(page) {
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__posts = []; (window.chrome = window.chrome || {}).webview = { postMessage: m => window.__posts.push(m) };" });
  page.dialogs = 0; // questions of the browser's: there must be none
  page.on = d => { if (d.method === "Page.javascriptDialogOpening") page.dialogs++; if (d.method === "Page.windowOpen") page.windows = (page.windows || 0) + 1; };
}
const posts = page => page.eval("window.__posts.splice(0)");
const opened = (page, pkg = "CM_Ring") => page.until(`typeof S === "object" && S.pkg === ${JSON.stringify(pkg)} && !!S.report`, 60000);
const load = async (page, address, pkg) => { await page.open("about:blank"); await page.open(address); await opened(page, pkg); };
const ask = page => page.eval(`(() => { const d = [...document.querySelectorAll("dialog.ask[open]")].pop(); return d ? { title: d.querySelector("h2").textContent, text: [...d.querySelectorAll("p")].map(p => p.textContent).join(" "), buttons: [...d.querySelectorAll("button")].map(b => b.textContent), first: d.querySelector(".primary").textContent, focus: d.contains(document.activeElement) } : null; })()`);
const asked = async page => { await page.until(`!!document.querySelector("dialog.ask[open]")`); return ask(page); };
const press = (page, text) => page.eval(`[...[...document.querySelectorAll("dialog.ask[open]")].pop().querySelectorAll("button")].find(b => b.textContent === ${JSON.stringify(text)}).click()`);
const gone = page => page.until(`!document.querySelector("dialog.ask[open]")`);
const close = (page, final) => page.eval(`window.appWindowEvent(${JSON.stringify({ event: "close", ...(final && { final: true }) })})`);
const name = (page, text) => page.eval(`edit(d => { d.display = ${JSON.stringify(text)}; })`);
const file = (b, pkg = "CM_Ring") => readFileSync(join(b.maps, pkg, "map.json"), "utf8");
const display = (b, pkg) => JSON.parse(file(b, pkg)).display;
const shot = async (page, name, size = [1440, 900]) => { if (!process.env.SHOTS) return; await page.size(...size); await sleep(700); await page.shot(join(process.env.SHOTS, name + ".png")); await page.size(1440, 900); };
const both = async (page, name) => { await shot(page, name + "_1440"); await shot(page, name + "_1000", [1000, 640]); };

export const cases = {
  async strip({ page, b, say, url }) {
    await load(page, url(RING));
    say(await page.eval(`document.documentElement.classList.contains("browser") && [...document.querySelectorAll(".wbtn, .grip")].every(e => !e.getClientRects().length)`), "in a browser: the strip has no buttons");
    say(await page.eval(`!location.hash && location.search === "?open=CM_Ring"`), "the token is out of the address");
    await page.eval("location.reload()"); await sleep(300); await opened(page);
    say(b.ctl.refused.length === 0, "a reload keeps the token");
    say((await page.eval(`fetch("/api/state").then(r => r.status)`)) === 403, "without the token the stand-in refuses");
    b.ctl.refused.length = 0;
    await inWindow(page);
    await load(page, url(RING));
    await page.until(`window.__posts.includes("shown")`);
    say((await posts(page)).filter(p => p === "shown").length === 1, "shown: once");
    const g = await page.eval(`(() => { const r = q => document.querySelector(q).getBoundingClientRect(); const s = r("#estrip"), m = r("#menubar"), n = getComputedStyle(document.querySelector(".ename")), e = getComputedStyle(document.querySelector("#estrip")); return [s.top, s.height, s.width === innerWidth, m.top, n.fontFamily.split(",")[0], n.color, e.backgroundColor, document.fonts.check("700 12px Cinzel") && document.fonts.check("13px 'Alegreya Sans'"), r("#emin").width]; })()`);
    say(JSON.stringify(g) === JSON.stringify([0, 32, true, 32, "Cinzel", "rgb(253, 182, 47)", "rgb(14, 12, 17)", true, 46]), "32 px above the menu bar, its colours, font and buttons: " + JSON.stringify(g));
    say(await page.eval(`$("etitle").textContent`) === `CM_Ring (${display(b)})` && await page.eval(`$("emark").hidden`), "the open map's name, no mark");
    await name(page, "Ring 2");
    say(await page.eval(`$("etitle").textContent`) === "CM_Ring (Ring 2)" && !await page.eval(`$("emark").hidden`), "changed: the mark");
    await page.eval("undo()");
    say(await page.eval(`$("emark").hidden`), "undone: no mark");
    await posts(page);
    for (const q of ["#etitle", "#emin", "#emax", "#eclose", "#gtop", "#gtl", "#gtr"]) await page.click(q);
    const p = await posts(page);
    say(p.join() === "drag,min,max,close,size-top,size-topleft,size-topright", "a press on the strip, the buttons, the edge: " + p.join());
    say(p.every(x => TYPES.includes(x)), "nothing but the window's words");
    await page.eval(`appWindowEvent({ event: "max", on: true })`);
    say(await page.eval(`$("emax").title === "Restore" && !document.querySelector("#gtop").getClientRects().length`), "maximised: Restore, no top edge");
    await page.eval(`appWindowEvent({ event: "max", on: false })`);
    say(await page.eval(`$("emax").title`) === "Maximise", "restored");
    await name(page, "Ring 2"); await both(page, "strip");
    say(await page.eval(`(() => { ED.openWindow("check"); return document.querySelector("#win_check").getBoundingClientRect().top >= 32; })()`), "a window of the page's opens below the strip");
  },

  async dialogs({ page, b, say, url }) {
    await inWindow(page);
    await load(page, url(RING));
    // one question in every detail, with real keys
    const lanes = `[data-lanes="1"]`, two = () => page.eval("lanes().length");
    await page.eval(`ED.setTab("lanes")`);
    const doc = await page.eval("snapshot()");
    await page.click("#tab_lanes " + lanes);
    let q = await asked(page);
    say(/^One lane/.test(q.title) && q.buttons.join() === "Cancel,Make it one lane" && q.focus, "one lane: " + q.title + " " + q.text);
    await both(page, "ask_lanes");
    const at = () => page.eval(`document.activeElement.textContent`);
    const seen = [await at()];
    for (let i = 0; i < 3; i++) { await page.key("Tab"); seen.push(await at()); }
    say(seen.join() === "Make it one lane,Cancel,Make it one lane,Cancel", "Tab stays in it: " + seen.join());
    for (const [k, mod] of [["u", 0], ["g", 0], ["z", 2], ["n", 2], ["o", 2], ["s", 2]]) await page.key(k, mod);
    say(await page.eval(`document.querySelector("#dockTabs .on").dataset.tab`) === "lanes" && !await page.eval("S.show.grid") && !await page.eval(`$("dlgNew").open || !!document.querySelector(".menu")`) && !b.ctl.calls.some(c => /save/.test(c)), "the keys behind it do nothing (u, g, Ctrl+Z, Ctrl+N, Ctrl+O, Ctrl+S)");
    say(await page.eval(`(() => { const r = $("btnSave").getBoundingClientRect(), e = document.elementFromPoint(r.x + 3, r.y + 3); return !e || !e.closest("#toolbar"); })()`), "the page behind it can't be clicked");
    await posts(page);
    await page.click("#etitle"); await page.click("#emin");
    say((await posts(page)).join() === "drag,min", "the strip still moves and minimises the window");
    await page.eval(`document.querySelector("dialog.ask button").focus()`);
    await page.key("Escape"); await gone(page);
    say(await page.eval("snapshot()") === doc, "Escape: nothing changed");
    say(await page.eval(`document.activeElement.matches('[data-lanes="1"]')`), "the focus is back where it was");
    await page.click("#tab_lanes " + lanes); await asked(page);
    await page.eval(`document.querySelector("dialog.ask button").focus()`);
    await page.key("Enter"); await gone(page);
    say(await two() === 2, "Enter on Cancel cancels");
    await page.click("#tab_lanes " + lanes); await asked(page);
    await page.key("Enter"); await gone(page);
    say(await two() === 1, "Enter: one lane");
    await page.eval("undo()");

    // the others: what they ask and what their buttons do
    await name(page, "Ring 2");
    await page.eval("void build()"); q = await asked(page);
    say(q.buttons.join() === "Cancel,Save and build", "Build: " + q.title + " " + q.text);
    await press(page, "Cancel"); await gone(page);
    say(!b.ctl.calls.some(c => /build|save/.test(c)), "cancelled: neither saved nor built");
    writeFileSync(join(b.maps, "CM_Ring", "map.json"), file(b).replace(JSON.stringify(display(b)), '"Elsewhere"'));
    await page.eval("void save()"); q = await asked(page);
    say(q.buttons.join() === "Cancel,Overwrite it", "a file changed outside: " + q.title + " " + q.text);
    await both(page, "ask_overwrite");
    await press(page, "Cancel"); await gone(page); await sleep(100);
    say(display(b) === "Elsewhere", "cancelled: the file is as it was changed");
    await page.eval("void save()"); await asked(page); await press(page, "Overwrite it"); await gone(page);
    await page.until("!updateDirty()");
    say(display(b) === "Ring 2", "overwritten: the editor's version");
    b.ctl.test = { name: "t1", pkg: "CM_Ring", map: "CM_Ring", running: true, stopped: true, phase: "ending", text: "Closing the game", note: "", pct: -1 };
    await page.eval("S.test = " + JSON.stringify(b.ctl.test) + "; void stopTest()"); q = await asked(page);
    say(q.buttons.join() === "Wait,End it now", "Stop once more: " + q.title + " " + q.text);
    await press(page, "Wait"); await gone(page);
    say(b.ctl.stop === undefined, "Wait: nothing is ended");
    await page.eval("void stopTest()"); await asked(page); await press(page, "End it now"); await gone(page); await sleep(100);
    say(b.ctl.stop === "/api/test-stop?force=1", "End it now: " + b.ctl.stop);
    b.ctl.test = null; await page.eval("S.test = null; updateTestButton()");
    b.ctl.off = "Test isn't there"; await page.eval("lookAgain()");
    await page.eval("RU.tryIt()"); q = await asked(page);
    say(q.buttons.join() === "Cancel,Try it", "Help's Try it: " + q.title + " " + q.text);
    await press(page, "Cancel"); await gone(page);
    say(!await page.eval("!!(S.doc.rules && S.doc.rules.victory)"), "cancelled: no rule");
    await page.eval("RU.tryIt()"); await asked(page); await press(page, "Try it"); await gone(page);
    say(await page.eval("S.doc.rules.victory.kills") === 3, "Try it: the first to 3 kills");
    await page.eval("undo()");
    // the page's older dialogs: New, Help
    await page.key("n", 2); await page.until(`$("dlgNew").open`);
    say(await page.eval(`$("dlgNew").contains(document.activeElement)`), "New: the focus is in it");
    await page.eval(`$("formNew").elements.name.focus()`); await page.text("t"); await page.key("u");
    say(await page.eval(`$("formNew").elements.name.value`) !== "CM_" && await page.eval(`document.querySelector("#dockTabs .on").dataset.tab`) !== "units", "typing goes into its field: " + await page.eval(`$("formNew").elements.name.value`));
    await page.key("Escape"); await page.until(`!$("dlgNew").open`);
    say(true, "Escape closes it");
    say(page.dialogs === 0, "the browser asked nothing");
  },

  // what is on the disk and what is offered after each way to close
  async close({ page, b, say, url }) {
    await inWindow(page);
    await load(page, url(RING));
    const disk = () => display(b), was = disk(), offer = () => ask(page), told = async () => { await sleep(150); return (await posts(page)).filter(p => /^close-/.test(p)).join(); };
    await close(page);
    say(await told() === "close-yes", "nothing unsaved: it closes at once");
    await name(page, "Closing");
    await close(page);
    let q = await asked(page);
    say(q.title === "Save your changes?" && q.buttons.join() === "Don't save,Cancel,Save" && await told() === "close-no", "unsaved: " + q.title + " " + q.text + " [" + q.buttons.join(", ") + "]");
    await both(page, "ask_close");
    await close(page); await sleep(50);
    say(await page.eval(`document.querySelectorAll("dialog.ask").length`) === 1 && await told() === "close-no", "closed again meanwhile: still the one question");
    await press(page, "Cancel"); await gone(page);
    say(await told() === "" && disk() === was && await page.eval("S.doc.display") === "Closing", `Cancel: the window stays with the change; on the disk: ${disk()}`);
    await close(page); await asked(page); await press(page, "Don't save"); await gone(page);
    say(await told() === "close-no,close-yes" && disk() === was, `Don't save: it closes; on the disk: ${disk()}`);
    await load(page, url(RING)); await sleep(200);
    say(!await offer() && await page.eval("S.doc.display") === was, "opened again: nothing offered, the file's version");
    await name(page, "Saved one");
    await close(page); await asked(page); await press(page, "Save"); await gone(page);
    await page.until(`window.__posts.includes("close-yes")`);
    say(disk() === "Saved one", `Save: saved, then it closes; on the disk: ${disk()}`);
    await load(page, url(RING)); await sleep(200);
    say(!await offer() && await page.eval("S.doc.display") === "Saved one", "opened again: nothing offered");

    // Start-Client is gone
    await name(page, "Kept one"); b.ctl.gone = true;
    await posts(page); await close(page, true);
    await page.until(`window.__posts.includes("close-yes")`, 3000);
    say(disk() === "Saved one", `a final close: no question, it closes; on the disk: ${disk()}`);
    b.ctl.gone = false;
    await load(page, url("?open=CM_Marsh"), "CM_Marsh"); await sleep(200);
    say(!await offer(), "another map: nothing offered");
    await load(page, url(RING)); q = await asked(page);
    say(q.title === "Go on where you were?" && /CM_Ring \(Saved one\).* today, \d\d:\d\d /.test(q.text) && q.buttons.join() === "Throw them away,Go on with them", "that map: " + q.title + " " + q.text);
    await both(page, "ask_kept");
    await press(page, "Go on with them"); await gone(page);
    await page.until(`S.doc.display === "Kept one"`);
    say(await page.eval("S.undo.length") === 1 && await page.eval("!!updateDirty()") && disk() === "Saved one", `taken: one undo step, not saved; on the disk: ${disk()}`);
    await page.eval("undo()");
    say(await page.eval("S.doc.display") === "Saved one" && !await page.eval("updateDirty()"), "undone: the file's version, nothing unsaved");
    await page.eval("redo()"); await page.eval("void save()"); await page.until("!updateDirty()");
    say(disk() === "Kept one", `saved: ${disk()}`);
    await load(page, url(RING)); await sleep(200);
    say(!await offer(), "opened again after the save: nothing offered");

    // thrown away; a file that changed meanwhile; pictures; a full storage
    await name(page, "Kept two"); await close(page, true); await sleep(200);
    await load(page, url(RING)); await asked(page); await press(page, "Throw them away"); await gone(page);
    await load(page, url(RING)); await sleep(200);
    say(!await offer() && await page.eval("S.doc.display") === "Kept one", "thrown away: gone for good");
    await name(page, "Kept three"); await close(page, true); await sleep(200);
    writeFileSync(join(b.maps, "CM_Ring", "map.json"), file(b).replace('"Kept one"', '"By hand"'));
    await load(page, url(RING)); q = await asked(page);
    say(/changed since then/.test(q.text), "the file changed meanwhile: " + q.text);
    await page.key("Escape"); await gone(page); await page.until(`S.doc.display === "Kept three"`);
    say(true, "Escape goes on with them: nothing is lost by a key");
    await page.eval("void save()"); q = await asked(page);
    say(/changed/.test(q.title) && disk() === "By hand", "saving it asks: " + q.title);
    await press(page, "Overwrite it"); await gone(page); await page.until("!updateDirty()");
    say(disk() === "Kept three", `overwritten: ${disk()}`);
    const pic = await page.eval(`(async () => { const c = document.createElement("canvas"); c.width = c.height = 16; c.getContext("2d").fillRect(0, 0, 9, 9); const p = await new Promise(r => c.toBlob(r)); const a = await KEPT.upload(S.pkg, "/api/asset/CM_Ring?name=ground/kept.png", p); edit(d => { d.ground = { style: "baked", layers: [{ texture: { file: a.file } }] }; }); return a.file; })()`);
    await close(page, true); await sleep(400);
    await b.again();
    say(await page.eval(`WIN.call("/api/asset/CM_Ring/${pic}").then(r => r.status)`) === 404, "Start-Client's end forgets an added picture");
    await load(page, url(RING)); await asked(page); await press(page, "Go on with them"); await gone(page);
    await page.until(`!!S.doc.ground && S.doc.ground.layers.length === 1`);
    say(await page.eval(`WIN.call("/api/asset/CM_Ring/${pic}").then(r => r.status)`) === 200, "the kept work brings its picture back: " + pic);
    await page.eval("void save()"); await page.until("!updateDirty()");
    say(existsSync(join(b.maps, "CM_Ring", pic)), "and saves it");
    await page.eval(`Storage.prototype.setItem = () => { throw new Error("the storage is full"); }`);
    await name(page, "Too much"); await posts(page); await close(page, true);
    await page.until(`window.__posts.includes("close-yes")`, 3000);
    say(/couldn't be kept: the storage is full/.test(await page.eval(`$("log").textContent`)), "a storage that refuses: it closes, the messages say so");

    // Start-Client doesn't answer a save
    await load(page, url(RING));
    await name(page, "No answer"); b.ctl.gone = true;
    await close(page); await asked(page); await press(page, "Save"); await gone(page); await sleep(300);
    say(!(await posts(page)).includes("close-yes") && /Start-Client doesn't answer/.test(await page.eval(`$("messages").classList.contains("hidden") ? "" : $("log").textContent`)), "Save without an answer: the window stays and says why");
    b.ctl.gone = false;
    say(page.dialogs === 0, "the browser asked nothing");
  },

  // answers that take long: what is changed meanwhile isn't saved, and another map isn't touched
  async waits({ page, b, say, url }) {
    await inWindow(page);
    await load(page, url(RING));
    let free = () => {};
    const hold = what => { let on; const met = new Promise(ok => { on = ok; }), go = new Promise(ok => { free = ok; }); b.ctl.hold = async call => { if (what.test(call)) { on(); await go; } }; return () => Promise.race([met, sleep(20000).then(() => { throw new Error("no call " + what); })]); };
    const answered = async what => { await sleep(150); for (let i = 0; i < 300 && [...b.ctl.under].some(c => what.test(c.call)); i++) await sleep(100); await sleep(150); };
    const release = async (what = SAVE) => { b.ctl.hold = null; free(); await answered(what); };
    const SAVE = /POST .api.save/, told = async () => (await posts(page)).filter(p => /^close-/.test(p)).join();
    const shown = () => page.eval("S.doc.display"), dirty = () => page.eval("!!updateDirty()");

    let met = hold(SAVE);
    await name(page, "Sent"); await page.eval("void save()"); await met();
    await name(page, "Meanwhile"); await release();
    say(display(b) === "Sent" && await shown() === "Meanwhile" && await dirty(), "changed while a save waits: on the disk " + display(b) + ", and the change counts as unsaved");
    await posts(page); await close(page); await sleep(200);
    let q = await ask(page);
    say(q?.title === "Save your changes?" && await told() === "close-no", "the close asks about it");
    if (q) { await press(page, "Cancel"); await gone(page); }

    met = hold(SAVE);
    await name(page, "Closing"); await close(page); await asked(page); await press(page, "Save"); await gone(page); await met();
    await name(page, "Later"); await posts(page); await release();
    q = await ask(page);
    say(q?.title === "Save your changes?" && !(await told()).includes("close-yes"), "changed while the close's save waits: it asks again");
    if (q) { await press(page, "Save"); await page.until(`window.__posts.includes("close-yes")`); }
    say(display(b) === "Later", "saved: " + display(b));

    await load(page, url(RING));
    met = hold(SAVE);
    await name(page, "Two"); await page.eval("void save()"); await met();
    await name(page, "Two more"); await page.eval("void save()"); await release(); await answered(SAVE);
    q = await ask(page);
    say(!q && display(b) === "Two more" && !await dirty(), "saved again while a save waits: no question, on the disk " + display(b));
    if (q) { await press(page, "Cancel"); await gone(page); }

    // another map is opened while the save waits, and that map has kept work
    await load(page, url("?open=CM_Grove"), "CM_Grove");
    const grove = await page.eval("S.base");
    await name(page, "Grove kept"); await close(page, true); await sleep(200);
    await load(page, url(RING));
    met = hold(SAVE);
    await name(page, "Ring late"); await page.eval("void save()"); await met();
    await page.eval(`void openMap("CM_Grove")`); await asked(page); await press(page, "Don't save");
    await opened(page, "CM_Grove"); q = await asked(page); // that map's own question can follow at once
    await release();
    say(q.title === "Go on where you were?" && display(b) === "Ring late", "another map opened while the save waits: its kept work is offered, the first map is saved");
    say(await page.eval("S.base") === grove && await page.eval(`!!localStorage.getItem("dg-map-kept:CM_Grove")`), "the late answer leaves the other map's file and its kept work alone");
    await press(page, "Go on with them"); await gone(page); await page.until(`S.doc.display === "Grove kept"`);
    await page.eval("void save()"); await answered(SAVE);
    q = await ask(page);
    say(!q && display(b, "CM_Grove") === "Grove kept", "and that map saves without a question: " + display(b, "CM_Grove"));
    if (q) { await press(page, "Cancel"); await gone(page); }

    // Test Map and Build save first; another map is opened while that save waits
    const tested = [];
    b.ctl.answer = async pkg => { tested.push(pkg); return [200, { ok: true, test: { name: "t1", pkg, map: pkg, phase: "building", text: "Building the map", note: "", pct: -1, running: true } }]; };
    for (const [what, start, yes, call] of [["Test Map", `$("btnTest").click()`, "Save and test", /POST .api.test.CM_/], ["Build", "void build()", "Save and build", /POST .api.build.CM_/]]) {
      await load(page, url(RING));
      await name(page, what); await page.until(`!$("btnTest").disabled`);
      met = hold(SAVE);
      await page.eval(start); await asked(page); await press(page, yes); await gone(page); await met();
      await page.eval(`void openMap("CM_Grove")`); await asked(page); await press(page, "Don't save"); await gone(page); await opened(page, "CM_Grove");
      const at = b.ctl.calls.length, base = await page.eval("S.base"), text = file(b, "CM_Grove");
      await release(); await answered(call);
      const went = b.ctl.calls.slice(at).filter(c => call.test(c));
      say(went.join() === `POST /api/${what === "Build" ? "build" : "test"}/CM_Ring` && display(b) === what, what + ", another map opened while its save waits: " + (went.join() || "nothing asked for"));
      say(await page.eval("S.pkg") === "CM_Grove" && await page.eval("S.base") === base && !await dirty() && file(b, "CM_Grove") === text, "the other map isn't touched or marked");
    }
    b.ctl.answer = null;
    say(tested.join() === "CM_Ring", "the game plays the map that was open at the press: " + tested.join());

    // changed while another map's file is awaited
    await load(page, url("?open=CM_Grove"), "CM_Grove");
    met = hold(/GET .api.map.CM_Ring/);
    await page.eval(`void openMap("CM_Ring")`); await met();
    await name(page, "Typed late"); await release(/api.map/);
    q = await ask(page);
    say(q?.title === "Save your changes?" && await page.eval("S.pkg") === "CM_Grove", "changed while another map is awaited: it asks first");
    if (q) { await press(page, "Cancel"); await gone(page); }

    // the ended window's work, put away while a save waits
    await load(page, url(RING));
    met = hold(SAVE);
    await name(page, "In the file"); await page.eval("void save()"); await met();
    await name(page, "At the end"); await close(page, true); await sleep(200); await release();
    await load(page, url(RING)); await sleep(300);
    q = await ask(page);
    say(display(b) === "In the file" && !!q && !/changed since then/.test(q.text), "put away while a save waits: still offered after the answer");
    if (q) { await press(page, "Go on with them"); await gone(page); }
    say(await shown() === "At the end", "and it is the last state: " + await shown());

    // my own copy
    writeFileSync(join(b.maps, "CM_Marsh", MARKER), "from a server");
    await load(page, url("?open=CM_Marsh"), "CM_Marsh");
    await name(page, "Marsh mine");
    met = hold(/POST .api.save.CM_Mine/);
    await page.eval(`void newDialog(true)`); await page.eval(`(() => { const f = $("formNew").elements; f.name.value = "CM_Mine"; f.display.value = "Mine"; f.tag.value = "mine"; f.prefix.value = "[Mine] "; $("newOk").click(); })()`);
    await met(); await page.eval(`edit(d => { d.size = d.size; d.comment_late = 1; })`); await release();
    await page.until(`S.pkg === "CM_Mine"`);
    say(JSON.parse(file(b, "CM_Mine")).comment_late === 1 || await page.eval("S.doc.comment_late") === 1, "changed while my own copy is saved: the copy has it");
    say(page.dialogs === 0, "the browser asked nothing");
  },

  // what is kept holds every picture its document names
  async pictures({ page, b, say, url }) {
    await inWindow(page);
    await load(page, url(RING));
    const add = (file, n) => page.eval(`(async () => { const c = document.createElement("canvas"); c.width = c.height = 16; c.getContext("2d").fillRect(0, 0, ${n}, ${n}); const p = await new Promise(r => c.toBlob(r)); const a = await KEPT.upload(S.pkg, "/api/asset/CM_Ring?name=${file}", p); edit(d => { d.ground = { style: "baked", layers: [{ name: "base", texture: { rgb: [90, 90, 90] } }, { name: "own", texture: { rgb: [50, 90, 50] }, image: a.file }] }; }); return a.file; })()`);
    const save = async () => { await page.eval("save().then(() => 1)"); }, there = f => existsSync(join(b.maps, "CM_Ring", f));
    const status = f => page.eval(`WIN.call("/api/asset/CM_Ring/${f}").then(r => r.status)`);
    const back = async () => { await close(page, true); await sleep(400); await b.again(); await load(page, url(RING)); await asked(page); await press(page, "Go on with them"); await gone(page); await page.until("!!updateDirty()"); await sleep(300); };
    const A = "ground/paint_1_aaaaaaaaaa.png", B = "ground/paint_1_bbbbbbbbbb.png";
    await add(A, 3); await save();
    await add(B, 5); await save();
    say(!there(A) && there(B), "painted, saved, painted anew, saved: the folder has only the second picture");
    await page.eval("undo()"); await back();
    say(await page.eval("S.doc.ground.layers[1].image") === A && await status(A) === 200, "undone and Start-Client's end: the kept work has the first picture again: " + await status(A));
    await save();
    say(there(A), "and saves it");

    // the first picture is the file's own, from a day before
    await load(page, url(RING));
    await add(B, 5); await save();
    await page.eval("undo()"); await back();
    say(!there(A) && await status(A) === 200, "the same with a picture that the file had when it was opened: " + await status(A));
    await save();

    // the same without a restart: the folder had A from the start, so the backend never held it itself
    const all = async () => { const f = JSON.parse(file(b)).ground.layers.map(l => l.image).filter(Boolean); const s = []; for (const x of f) s.push(x + (there(x) ? "" : " not in the folder") + " " + await status(x)); return s.join(); };
    await b.again(); await load(page, url(RING));
    say(await all() === A + " 200", "a map with a painted picture in its folder, opened anew: " + await all());
    await add(B, 5); await save(); await page.eval("undo()"); await save();
    say(await all() === A + " 200", "painted, saved, undone, saved: " + await all());
    await page.eval("redo()"); await save();
    say(await all() === B + " 200", "redone, saved: " + await all());
    await page.eval("undo()"); await page.eval("(() => { b0 = WIN.call; WIN.call = (p, o) => /name=ground/.test(p) ? Promise.resolve(new Response(JSON.stringify({ error: 'the disk is full' }), { status: 500 })) : b0(p, o); })()".replace("b0 =", "window.b0 ="));
    const before = file(b);
    say(!await page.eval("save().then(r => !!r)") && file(b) === before && await page.eval("!!updateDirty()"), "a picture that can't be put back: the save stops, the file stays: " + await all());
    say(/The map wasn't saved: .*paint_1_aaaaaaaaaa.*the disk is full/.test(await page.eval(`$("messages").classList.contains("hidden") ? "" : $("log").textContent`)), "and Messages says why");
    await page.eval("(() => { WIN.call = window.b0; })()"); await save();
    say(await all() === A + " 200", "saved again when it can: " + await all());

    const P = "ground/mine.png";
    await add(P, 7); await page.eval("undo()"); await name(page, "Without it"); await save();
    await page.eval("undo()"); await page.eval("redo()"); // nothing to redo but the name
    await add(P, 7); await page.eval("undo()"); await save(); await page.eval("redo()");
    say(!there(P) && await page.eval("S.doc.ground.layers[1].image") === P, "a picture added, undone, saved, done again: the folder doesn't have it");
    await back();
    say(await status(P) === 200, "Start-Client's end: the kept work brings it: " + await status(P));
    await save();
    say(there(P) && !/wasn't kept|pictures of your changes/.test(await page.eval(`$("log").textContent`)), "and saves it");
  },

  // a new map doesn't get an older one's kept work
  async names({ page, b, say, url }) {
    await inWindow(page);
    const make = async (own, from) => { await page.eval(`void newDialog(${own})`); await page.eval(`(() => { const f = $("formNew").elements; if (!${own}) $("newTemplate").value = "templates:CM_Ring"; f.name.value = "CM_Twice"; f.display.value = "Twice"; f.tag.value = "twice"; f.prefix.value = "[Twice] "; $("newOk").click(); })()`); await page.until(`S.pkg === "CM_Twice" && S.doc.display === "Twice"`, 60000); await sleep(400); };
    const entry = () => page.eval(`localStorage.getItem("dg-map-kept:CM_Twice")`);
    await load(page, url(RING));
    await make(false);
    for (const own of [false, true]) {
      await name(page, "The old one"); await close(page, true); await sleep(200);
      say(!!await entry(), "a map's work is put away");
      rmSync(join(b.maps, "CM_Twice"), { recursive: true });
      if (own) writeFileSync(join(b.maps, "CM_Grove", MARKER), "from a server");
      const from = own ? "CM_Grove" : "CM_Ring";
      await load(page, url("?open=" + from), from);
      await make(own);
      const q = await ask(page);
      say(!q && !await entry(), (own ? "Save as My Own Copy" : "New") + " with the name of a map that is gone: " + (q ? "asks: " + q.title : "no question, nothing kept under the name"));
      if (q) { await press(page, "Throw them away"); await gone(page); }
      say(await page.eval("S.doc.display") === "Twice" && !await page.eval("!!updateDirty()"), "the new map as it was made");
    }
  },

  // in a browser there is no window to say that it closes for good
  async browser({ page, b, say, url }) {
    let left = 0;
    page.on = d => { if (d.method === "Page.javascriptDialogOpening") left++; };
    await load(page, url(RING));
    const was = display(b);
    await page.click("#btnSelect"); // a browser asks only on a page that was used
    await name(page, "Left behind");
    const pic = await page.eval(`(async () => { const c = document.createElement("canvas"); c.width = c.height = 16; c.getContext("2d").fillRect(0, 0, 9, 9); const p = await new Promise(r => c.toBlob(r)); const a = await KEPT.upload(S.pkg, "/api/asset/CM_Ring?name=ground/left.png", p); edit(d => { d.ground = { style: "baked", layers: [{ name: "base", texture: { rgb: [90, 90, 90] } }, { name: "own", texture: { rgb: [50, 90, 50] }, image: a.file }] }; }); return a.file; })()`);
    await sleep(300);
    b.ctl.gone = true;
    await page.open("about:blank");
    say(left === 1, "Start-Client is gone and the page is closed: the browser asks, Leave");
    b.ctl.gone = false; await b.again();
    await page.open(url(RING)); await opened(page); await sleep(300);
    const q = await ask(page);
    say(q?.title === "Go on where you were?" && display(b) === was, "opened again: " + (q ? q.title : "nothing offered"));
    if (q) { await press(page, "Go on with them"); await gone(page); await page.until("!!updateDirty()"); }
    say(await page.eval("S.doc.display") === "Left behind" && await page.eval(`WIN.call("/api/asset/CM_Ring/${pic}").then(r => r.status)`) === 200, "the change is back, with its picture");
    await page.eval("save().then(() => 1)");
    await page.open("about:blank"); await page.open(url(RING)); await opened(page); await sleep(200);
    say(!await ask(page) && left === 1, "saved and closed: nothing asked, nothing offered");
  },

  // the other ways out of a map with changes: Open, New; a map from a server
  async leave({ page, b, say, url }) {
    writeFileSync(join(b.maps, "CM_Grove", MARKER), "This map package was downloaded by Start-Client from the server Here on 2026-01-01\n");
    await inWindow(page);
    await load(page, url(RING));
    const was = display(b);
    await name(page, "Leaving");
    await page.eval(`void openMap("CM_Grove")`); let q = await asked(page);
    say(q.title === "Save your changes?", "Open: " + q.title);
    await press(page, "Cancel"); await gone(page);
    say(await page.eval("S.pkg + S.doc.display") === "CM_RingLeaving", "Cancel: the map stays");
    await page.eval("void newDialog(false)"); await asked(page); await press(page, "Cancel"); await gone(page);
    say(!await page.eval(`$("dlgNew").open`), "New asks first; Cancel: no dialog");
    await page.eval("void newDialog(false)"); await asked(page); await press(page, "Don't save"); await page.until(`$("dlgNew").open`);
    await page.key("Escape"); await page.until(`!$("dlgNew").open`);
    say(await page.eval("S.pkg + S.doc.display") === "CM_RingLeaving", "Don't save, then New cancelled: the changes are still there");
    await page.eval(`void openMap("CM_Grove")`); await asked(page); await press(page, "Don't save"); await opened(page, "CM_Grove");
    say(display(b) === was, `Don't save: CM_Grove opens; on the disk: ${display(b)}`);
    // CM_Grove is from a server
    const grove = file(b, "CM_Grove");
    await name(page, "Mine");
    await posts(page); await close(page); q = await asked(page);
    say(q.buttons.join() === "Don't save,Cancel,Make my own copy", "a map from a server: " + q.title + " " + q.text);
    await both(page, "ask_copy");
    await press(page, "Make my own copy"); await page.until(`$("dlgNew").open`);
    await page.key("Escape"); await page.until(`!$("dlgNew").open`); await sleep(150);
    say(!(await posts(page)).includes("close-yes") && await page.eval("S.pkg + S.doc.display") === "CM_GroveMine", "the copy cancelled: the window stays with the changes");
    await close(page); await asked(page); await press(page, "Make my own copy"); await page.until(`$("dlgNew").open`);
    await page.eval(`(() => { const f = $("formNew").elements; f.name.value = "CM_MyGrove"; f.display.value = "My Grove"; f.tag.value = "mygrove"; f.prefix.value = "CM_MyGrove"; $("newOk").click(); })()`);
    await page.until(`window.__posts.includes("close-yes")`, 60000);
    say(display(b, "CM_MyGrove") === "My Grove" && file(b, "CM_Grove") === grove, "the copy made: saved with the changes, then it closes; the server's map as it was");
    say(page.dialogs === 0, "the browser asked nothing");
  },

  async testmap({ page, b, say, url }) {
    await inWindow(page);
    b.ctl.off = "The game is running already. Close it first.";
    await page.open(url(RING)); await opened(page);
    const btn = () => page.eval(`[$("btnTest").textContent.slice(1), $("btnTest").disabled, $("btnTest").title]`);
    let t = await btn();
    say(t[1] && t[2] === b.ctl.off, "why Test can't start is on the button: " + t[2]);
    b.ctl.off = "Another reason.";
    await page.until(`$("btnTest").title === "Another reason."`, 5000);
    say(true, "another reason: it says so by itself");
    b.ctl.off = "";
    await page.until(`!$("btnTest").disabled`, 5000);
    say(/^Test Map/.test((await btn())[2]), "the reason gone: the button is on");
    const T = (o = {}) => ({ name: "t1", pkg: "CM_Ring", map: "CM_Ring", running: true, started: new Date().toISOString(), phase: "building", text: "Building the map", note: "", pct: 0, ...o });
    let let_ = null, posted = 0;
    b.ctl.answer = async () => { posted++; await new Promise(r => { let_ = r; }); return b.ctl.next; };
    b.ctl.next = [200, { ok: true, test: b.ctl.test = T() }];
    const was = display(b);
    await name(page, "Played");
    await page.click("#btnTest"); let q = await asked(page);
    say(q.buttons.join() === "Cancel,Save and test" && q.first === "Save and test", "unsaved: " + q.title + " " + q.text);
    await both(page, "ask_test");
    await press(page, "Cancel"); await gone(page); await sleep(100);
    say(posted === 0 && display(b) === was, "cancelled: neither saved nor started");
    await page.click("#btnTest"); await asked(page); await page.key("Enter"); await gone(page);
    await page.until(`/^.Checking the map/.test($("btnTest").textContent)`);
    say(display(b) === "Played" && await page.eval(`$("btnTest").disabled`), "saved, then: " + (await btn())[0]);
    await page.eval("testMap()"); await page.key("F9", 2); await sleep(100);
    say(posted === 1, "a second press meanwhile does nothing");
    await both(page, "test_checking");
    let_();
    await page.until(`!$("testBar").classList.contains("hidden")`);
    const st = () => page.eval(`({ text: $("testState").textContent, note: $("testNote").textContent, bar: $("testBar").classList.contains("hidden") ? "" : $("testBar").firstChild.style.width, stop: !$("btnTestStop").classList.contains("hidden"), stops: [...document.querySelectorAll("button")].filter(b => b.textContent === "Stop" && b.getClientRects().length).length })`);
    b.ctl.test = T({ phase: "preparing", text: "Getting the game ready", note: "The first time this takes a few minutes.", pct: 42 });
    await page.until(`/42%/.test($("testState").textContent)`);
    let s = await st();
    say(s.text === "Getting the game ready (42%)" && /first time/.test(s.note) && s.bar === "42%" && s.stop && s.stops === 1, "a step: " + JSON.stringify(s));
    say((await btn())[1], "no second Test while it starts: " + (await btn())[2]);
    for (const [w, h] of [[1440, 900], [1000, 640]]) {
      await page.size(w, h); await sleep(200);
      say(await page.eval(`[$("testState"), $("testNote"), $("btnTestStop")].every(e => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right <= innerWidth)`), `${w} px: the step, its note and Stop in full`);
    }
    await both(page, "test_preparing");
    b.ctl.test = T({ phase: "running", text: "The game is running", pct: -1 });
    await page.until(`/Test Again/.test($("btnTest").textContent)`);
    s = await st(); t = await btn();
    say(!t[1] && /anew on the saved version/.test(t[2]) && s.bar === "" && s.text === "The game is running", "running: " + t[2]);
    await both(page, "test_running");
    await page.size(1000, 640); await sleep(300);
    const bar = await page.eval(`(() => { const d = $("dirty").classList, was = d.contains("hidden"); d.remove("hidden"); const v = [...document.querySelectorAll("#toolbar button, #toolbar .badge")].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect()); if (was) d.add("hidden"); return [Math.round(Math.max(...v.map(r => r.right))), v.length]; })()`);
    await page.size(1440, 900);
    say(bar[0] <= 1000, "the smallest window: every button and badge of the toolbar in sight, Stop and unsaved too: up to " + bar[0] + " px, " + bar[1]);
    // pressed again: refused by the check, the game stays
    const LONG = "The saved map can't be played yet: the ground under the second lane's Binding isn't walkable (it stands in a wall), and the path to the northern camp is too narrow for its creatures. Fix both, save the map and press Test Map again.";
    b.ctl.next = [409, { ok: false, error: LONG }];
    await page.click("#btnTest"); await page.until(`/Checking/.test($("btnTest").textContent)`); let_();
    await page.until(`!$("testError").classList.contains("hidden")`);
    say(await page.eval(`$("testError").textContent`) === LONG && /Test Again/.test((await btn())[0]), "refused while the game runs: the sentence is there, the game stays");
    b.ctl.next = [200, { ok: true, test: b.ctl.test = T({ name: "t2", text: "Closing the last game", pct: -1 }) }];
    b.ctl.test = T({ phase: "running", text: "The game is running", pct: -1 }); await sleep(900);
    await page.click("#btnTest"); await page.until(`/Checking/.test($("btnTest").textContent)`);
    say(await page.eval(`$("testError").classList.contains("hidden")`), "the next test takes the error away");
    b.ctl.test = b.ctl.next[1].test; let_();
    await page.until(`$("testState").textContent === "Closing the last game"`);
    say(true, "pressed while it runs: the game starts anew");
    b.ctl.test = T({ name: "t2", phase: "done", running: false, error: LONG, text: "" });
    b.ctl.tail = ["a line of the test's own"];
    await page.until(`!$("testError").classList.contains("hidden")`);
    for (const [w, h] of [[1440, 900], [1000, 640]]) {
      await page.size(w, h); await sleep(200);
      say(await page.eval(`(() => { const e = $("testError"), r = e.getBoundingClientRect(), p = $("messages").getBoundingClientRect(); return e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1 && r.height > 20 && r.bottom <= p.bottom + 1 && p.bottom <= innerHeight; })()`), `${w} px: a long error is readable whole`);
    }
    await both(page, "test_error");
    await sleep(3500);
    say(await page.eval(`$("testError").textContent`) === LONG && await page.eval(`$("testState").textContent`) === "the test failed", "it stays");
    await page.eval(`$("btnCloseMessages").click()`); await page.click("#testState");
    say(!await page.eval(`$("messages").classList.contains("hidden")`), "Messages closed: a click on the state brings it back");
    say((await st()).stop === false, "no Stop without a test");
    b.ctl.test = T({ name: "t3", phase: "running", text: "The game is running", pct: -1 }); b.ctl.next = [200, { ok: true, test: b.ctl.test }];
    await page.click("#btnTest"); await page.until("S.testAsked"); let_(); await page.until(`!$("btnTestStop").classList.contains("hidden")`);
    await page.click("#btnTestStop"); await sleep(100);
    say(b.ctl.stop === "/api/test-stop", "Stop: " + b.ctl.stop);
    b.ctl.test = T({ name: "t3", phase: "done", running: false, stopped: true, text: "" });
    await page.until(`$("testState").textContent === "test: over"`);
    say(await page.eval(`$("testError").classList.contains("hidden")`), "stopped: over, no error");
    say(page.dialogs === 0, "the browser asked nothing");
  },

  // what a window without tabs and downloads can't do
  async folders({ page, b, say, url }) {
    await inWindow(page);
    await load(page, url(RING));
    const shown = [];
    b.ctl.show = (pkg, what) => { shown.push(pkg + " " + what); return what === "build" || shown.length > 1 ? [200, { ok: true }] : [404, { ok: false, error: "The folder isn't there any more: export the ground again." }]; };
    await page.eval("build()");
    await page.until(`!$("messages").classList.contains("hidden") && !!document.querySelector("#log button")`, 60000);
    await page.click("#log button"); await sleep(150);
    say(shown.join() === "CM_Ring build", "Build: its line has Show the folder: " + (await page.eval(`document.querySelector("#log button").parentNode.textContent`)).slice(0, 90));
    await shot(page, "build_1440");
    shown.length = 0;
    await page.eval(`$("btnCloseMessages").click()`);
    if (!await page.eval(`!!(S.doc.ground && S.doc.ground.style === "baked")`)) await page.eval(`(async () => { edit(d => { d.ground = { style: "baked", texels: 1024, tiles: 2, layers: [{ texture: { rgb: [90, 90, 60] } }] }; }); clearTimeout(S.checkTimer); await runCheck(); })()`);
    await page.eval(`edit(d => { d.ground.texels = 1024; }); ED.openWindow("glayers");`);
    await page.eval(`[...document.querySelectorAll("button")].find(b => b.textContent === "Export ground...").click()`);
    await page.until(`!!document.querySelector(".gexport button")`, 240000);
    say(await page.eval(`!document.querySelector(".gexport a") && document.querySelector(".gexport button").textContent`) === "Show the folder", "the ground's export: " + await page.eval(`document.querySelector(".gexport").textContent`));
    await page.click(".gexport button"); await sleep(150);
    say(shown.join() === "CM_Ring ground" && /isn't there any more/.test(await page.eval(`$("messages").classList.contains("hidden") ? "" : $("log").textContent`)), "a folder that is gone: the messages say so");
    await page.click(".gexport button"); await sleep(150);
    say(shown.length === 2, "there again: it opens");
    // the export's tiles as the ground: what an exported picture already holds
    const dir = await page.eval(`document.querySelector(".gexport code").textContent`), before = await page.eval("snapshot()"), on = page.on;
    await page.send("Page.setInterceptFileChooserDialog", { enabled: true });
    page.on = d => { on(d); if (d.method === "Page.fileChooserOpened") page.send("DOM.setFileInputFiles", { backendNodeId: d.params.backendNodeId, files: ["0_0", "1_0", "0_1", "1_1"].map(t => join(dir, `tile_${t}.png`)) }); };
    await page.eval(`(() => { const b = [...document.querySelectorAll("button")].find(b => b.textContent === "Import ground..."); b.id = "imp"; })()`);
    await page.click("#imp");
    let q = await page.until(`!!document.querySelector("dialog.ask[open]")`, 120000).then(() => ask(page));
    say(q.buttons.join() === "Keep them,Remove them", "Import ground: " + q.title + " " + q.text);
    await press(page, "Keep them"); await gone(page); await page.until("!!S.doc.ground.picture");
    say(await page.eval("S.doc.ground.picture.length === 4 && S.doc.ground.layers.length > 0"), "Keep them: the picture is in, the layers stay");
    await page.eval("undo()");
    say(await page.eval("snapshot()") === before, "one undo step");
    // a picture from the disk, by the file window's own way
    const png = join(b.maps, "..", "from disk.png");
    writeFileSync(png, Buffer.from(await page.eval(`(() => { const c = document.createElement("canvas"); c.width = c.height = 32; c.getContext("2d").fillRect(0, 0, 20, 20); return c.toDataURL().split(",")[1]; })()`), "base64"));
    await page.eval(`[...document.querySelectorAll("button")].find(b => b.textContent === "+ Layer").click()`);
    await page.until(`!!document.querySelector("#gTexDlg[open]")`);
    await page.eval(`[...document.querySelectorAll("#gTexDlg button")].find(b => /package/i.test(b.textContent)).click()`);
    await page.until(`!!document.querySelector("#gTexDlg input[type=file]")`);
    await page.send("DOM.enable");
    const { root } = await page.send("DOM.getDocument"), { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#gTexDlg input[type=file]" });
    await page.send("DOM.setFileInputFiles", { nodeId, files: [png] });
    await page.until(`[...document.querySelectorAll("#gTexDlg .gtex")].some(b => /from_disk/.test(b.title))`);
    say(await page.eval(`(async () => { const i = [...document.querySelectorAll("#gTexDlg .gtex")].find(b => /from_disk/.test(b.title)).querySelector("img"); await i.decode(); return i.naturalWidth; })()`) === 32, "a picture from the disk is among the package's, and shows");
    await page.key("Escape");
    say(await page.eval(`(() => { const t = new DataTransfer(); t.items.add(new File(["x"], "x.png", { type: "image/png" })); const e = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: t }); $("toolbar").dispatchEvent(e); return e.defaultPrevented; })()`), "a file dropped on the page doesn't open in its place");
    say(await page.eval(`!document.querySelector("a[target], a[download]") && [...document.querySelectorAll("a[href]")].every(a => a.getAttribute("href") === "#")`) && !page.windows, "no link opens a window or leaves the page");
    say(page.dialogs === 0, "the browser asked nothing");
  },
};
