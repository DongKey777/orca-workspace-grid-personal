"use strict";

const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { build } = require("esbuild");
const { chromium } = require("playwright");
const { mockOrca } = require("./ui-smoke.cjs");

const slots = ["example-chat-0", "example-chat-1"];
const layout = { version: 2, slots, splits: {} };

function quietHost({ enabled, supported }) {
  const listeners = new Set();
  orca.storage.onDidChange = (handler) => {
    listeners.add(handler);
    return { dispose: () => listeners.delete(handler) };
  };
  const request = orca.plugin.request;
  const probe = window.probe = {
    enabled, supported, calls: [], reports: [], visible: [], scopes: {}, errors: [],
    external(value) {
      this.enabled = value;
      listeners.forEach(accept => accept({key:"grid.quiet.enabled.v1"}));
    }
  };
  orca.plugin.request = async (method, input, options) => {
    if (method === "grid.visible") probe.visible.push(input.ids);
    if (method === "grid.read") {
      const data = await request(method,input,options);
      const n = Number(input.id.at(-1));
      return {...data,scope: probe.scopes[input.id] ?? String(n+1).repeat(64)};
    }
    if (method !== "grid.quiet") return request(method,input,options);
    probe.calls.push(structuredClone(input));
    if (!probe.supported) throw {code:"unknown_method"};
    if (input.action === "status" && probe.statusDown) throw {code:"unavailable"};
    if (input.action === "report") probe.reports.push(input);
    if (input.action === "set") {
      if (probe.holdSet) await new Promise(resolve=>probe.finishSet=resolve);
      probe.enabled = input.enabled;
    }
    const result = {enabled:probe.enabled, issue:probe.issue};
    if (input.action === probe.delay) {
      probe.delay = null;
      await new Promise(resolve=>probe.resume=resolve);
    }
    return result;
  };
}

async function run(){
  const bundle = await build({
    entryPoints:[join(__dirname, process.env.GRID_SOURCE ? "../editor/main.ts" : "../editor/entry.ts")],
    platform:"browser",format:"esm",bundle:true,write:false,
  });
  const executablePath = [process.env.CHROME_PATH,chromium.executablePath(),"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(path=>path&&existsSync(path));
  const browser = await chromium.launch({
    headless:true,executablePath,
    args:["--use-mock-keychain","--password-store=basic","--disable-background-networking","--disable-extensions","--no-first-run"],
  });
  try {
    const context = await browser.newContext({offline:true,serviceWorkers:"block",viewport:{width:1360,height:860}});
    await context.route("**/*", route=>route.abort());
    const errors=[];
    async function open(clock=false){
      const page = await context.newPage();
      page.setDefaultTimeout(4500);
      page.on("pageerror",error=>errors.push(error.message));
      if (clock) await page.clock.install();
      const first=page.locator('[data-slot="0"]');
      const toggle=page.getByRole("switch",{name:"보이는 워크트리 알림 끄기",exact:true});
      async function mount(enabled=false,supported=true,stub=()=>{}){
        await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
        const saved={seen:true,"grid.layout.v2.default":JSON.stringify(layout)};
        await page.evaluate(mockOrca,{saved,backups:{}});
        await page.evaluate(quietHost,{enabled,supported});
        await page.evaluate(stub);
        await page.evaluate(async source=>{
          const url=URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
          try{await import(url);}finally{URL.revokeObjectURL(url);}
        },bundle.outputFiles[0].text);
        await page.locator('[data-slot="1"] .compose textarea:enabled').waitFor();
      }
      async function shown(...ids) {
        await page.waitForFunction(ids=>JSON.stringify(window.probe.reports.at(-1)?.chats.map(c=>c.id))===JSON.stringify(ids),ids);
      }
      const sets=()=>page.evaluate(()=>probe.calls.filter(c=>c.action==="set"));
      const statuses=()=>page.evaluate(()=>probe.calls.filter(c=>c.action==="status").length);
      return {page,first,toggle,mount,shown,sets,statuses};
    }
    const {page,first,toggle,mount,shown,sets}=await open();
    await mount();
    await first.locator(".layout-trigger").click();
    assert.equal(await toggle.count(), 1, "Layout menu must offer the worktree switch");
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    const help=await toggle.evaluate(el=>el.getAttribute("aria-describedby").split(" ").map(id=>document.getElementById(id)?.textContent).join(" "));
    assert.match(help,/같은 워크트리/);
    assert.match(help,/휴대폰/);
    assert.match(help,/돌아와서 Grid가 보이면 다시 꺼져요/);
    await toggle.evaluate(el=>el.click());
    assert.deepEqual(await sets(),[]);
    await page.evaluate(()=>probe.holdSet=true);
    await toggle.focus();
    await page.keyboard.press("Space");
    await page.waitForFunction(()=>!!probe.finishSet);
    assert.equal(await toggle.getAttribute("aria-checked"),"false");
    assert.equal(await toggle.getAttribute("aria-disabled"),"true");
    assert.equal(await toggle.evaluate(el=>!el.disabled&&document.activeElement===el),true,"Saving must keep the switch focusable and focused");
    await page.keyboard.press("Space");
    assert.equal((await sets()).length,1,"A press while saving must not send a second set");
    assert.equal(await page.evaluate(()=>probe.reports.some(r=>r.chats.length)),false);
    await page.evaluate(()=>{probe.holdSet=false;probe.finishSet();});
    await shown(...slots);
    assert.equal(await toggle.getAttribute("aria-checked"),"true");
    assert.equal(await toggle.getAttribute("aria-disabled"),null);
    assert.deepEqual(await sets(),[{action:"set",enabled:true}]);
    assert.equal(await page.evaluate(()=>testGrid.storage["grid.quiet.enabled.v1"]),undefined);
    assert.equal(await page.evaluate(()=>probe.reports.at(-1).focused),true);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".layout-menu").count(),0,"Escape must still close the menu after saving");
    console.log("PASS keyboard opt-in keeps focus while saving, worker-owned preference and both visible panes");
    await mount(true);
    await shown(...slots);
    assert.deepEqual(await sets(), []);
    await first.locator(".layout-trigger").click();
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    await toggle.click();
    await page.waitForFunction(()=>probe.reports.at(-1)?.chats.length===0);
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    assert.deepEqual(await sets(), [{action:"set",enabled:false}]);
    await page.keyboard.press("Escape");
    console.log("PASS on by default without a click, and one click turns it off");

    const timed=await open(true);
    await timed.mount(true,true,()=>{
      probe.focus=false;
      probe.visibility="visible";
      document.hasFocus=()=>probe.focus;
      Object.defineProperty(document,"webkitVisibilityState",{configurable:true,get:()=>probe.visibility});
    });
    const last=()=>timed.page.evaluate(()=>probe.reports.at(-1));
    await timed.shown(...slots);
    assert.equal((await last()).focused,false,"Unfocused Grid must still report its panes");
    await timed.page.evaluate(()=>{probe.focus=true;dispatchEvent(new Event("focus"));});
    await timed.page.waitForFunction(()=>probe.reports.at(-1).focused===true);
    assert.deepEqual((await last()).chats.map(c=>c.id),slots);
    console.log("PASS panes report without focus, and focus is passed through");

    await timed.page.evaluate(()=>{probe.visibility="hidden";document.dispatchEvent(new Event("visibilitychange"));});
    await timed.shown();
    const hidden=await timed.page.evaluate(()=>probe.reports.length);
    await timed.page.clock.fastForward(10_000);
    assert.equal(await timed.page.evaluate(()=>probe.reports.length),hidden,"A hidden Grid must stop reporting");
    await timed.page.evaluate(()=>{probe.visibility="visible";document.dispatchEvent(new Event("visibilitychange"));});
    await timed.shown(...slots);
    await timed.page.evaluate(()=>probe.visibility="hidden");
    await timed.page.clock.fastForward(3_100);
    await timed.shown();
    await timed.page.evaluate(()=>{probe.visibility="visible";document.dispatchEvent(new Event("visibilitychange"));});
    await timed.shown(...slots);
    console.log("PASS a hidden webview releases its panes, by event or by heartbeat");

    const before=await timed.page.evaluate(()=>probe.reports.length);
    await timed.page.clock.runFor(240_000);
    await timed.shown(...slots);
    assert.ok(await timed.page.evaluate(()=>probe.reports.length)>=before+70,"Heartbeats renew visible panes");
    assert.ok(await timed.page.evaluate(n=>probe.reports.slice(-70).every(r=>r.chats.length===n),slots.length),"No input in Grid never releases its panes");
    console.log("PASS minutes without input in Grid keep the panes; idle time is the worker's to judge");

    const busy = await open();
    await busy.mount(true);
    await busy.shown(...slots);
    await busy.page.evaluate(() => {
      const request = orca.plugin.request;
      const get = orca.storage.get;
      const seen = new Set();
      function refuseOnce(key) {
        if (seen.has(key)) return;
        seen.add(key);
        throw { code: "rate_limited", retryAfterMs: 20 };
      }
      orca.storage.get = async (key) => {
        if (key !== "grid.presets.v1") return get(key);
        refuseOnce(key);
        return JSON.stringify([{
          name: "세 칸", active: 0,
          layout: JSON.stringify({ version: 2, slots: [null, null, null], splits: {} }),
        }]);
      };
      orca.plugin.request = async (method, input, options) => {
        if (method === "grid.imageCache") {
          refuseOnce(method);
          return { enabled: true };
        }
        if (method === "grid.quiet" && input.action === "status") refuseOnce(method);
        return request(method, input, options);
      };
    });
    await busy.page.keyboard.press("Meta+Alt+KeyL");
    await busy.page.getByRole("button", { name: "세 칸", exact: true }).waitFor();
    await busy.page.locator(".preview-switch").waitFor();
    assert.equal(await busy.page.locator(".menu-error").textContent(), "");
    assert.equal(await busy.page.locator("#grid-quiet-warning").textContent(), "");
    await busy.page.close();
    console.log("PASS menu reads recover after Orca refuses the first request for each setting");

    const retry=await open(true);
    await retry.mount(true,true,()=>{probe.statusDown=true;});
    await retry.page.waitForFunction(()=>probe.calls.some(c=>c.action==="status"));
    await retry.page.evaluate(()=>{probe.statusDown=false;probe.enabled=false;probe.issue="unavailable";});
    assert.equal(await retry.statuses(),1);
    await retry.page.clock.fastForward(2_100);
    await retry.page.waitForFunction(()=>probe.calls.filter(c=>c.action==="status").length===2);
    await retry.first.locator(".layout-trigger").click();
    await retry.page.waitForFunction(()=>probe.calls.filter(c=>c.action==="status").length===3);
    assert.equal(await retry.toggle.isVisible(),true,"An unknown preference must keep the switch visible");
    assert.equal(await retry.toggle.getAttribute("aria-checked"),"false");
    assert.match(await retry.page.locator("#grid-quiet-warning").textContent(),/자동으로 다시 시도해요/);
    await retry.page.keyboard.press("Escape");
    await retry.page.evaluate(()=>{probe.enabled=true;probe.issue=undefined;});
    await retry.page.clock.fastForward(5_100);
    await retry.shown(...slots);
    await retry.first.locator(".layout-trigger").click();
    await retry.page.waitForFunction(()=>probe.calls.filter(c=>c.action==="status").length===5);
    assert.equal(await retry.toggle.getAttribute("aria-checked"),"true");
    assert.equal(await retry.page.locator("#grid-quiet-warning").isVisible(),false);
    assert.equal(await retry.page.locator("#grid-quiet-warning").evaluate(el=>!el.hidden&&el.textContent===""),true,"The live region stays rendered while empty");
    assert.match(await retry.toggle.getAttribute("aria-describedby"),/grid-quiet-warning/);
    console.log("PASS failed or unknown status retries with backoff, and the menu refreshes it");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
}
run().catch((err)=>{console.error(err);process.exitCode=1;});
