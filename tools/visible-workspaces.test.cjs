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
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    const first=page.locator('[data-slot="0"]');
    const field=first.locator(".compose textarea");
    const toggle=page.getByRole("switch",{name:"보이는 워크트리 알림 끄기",exact:true});
    async function mount(enabled=false,supported=true){
      await page.goto("data:text/html,<!doctype html><html lang=ko><body></body></html>");
      const saved={seen:true,"grid.layout.v2.default":JSON.stringify(layout)};
      await page.evaluate(mockOrca,{saved,backups:{}});
      await page.evaluate(quietHost,{enabled,supported});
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
    await mount();
    await first.locator(".layout-trigger").click();
    assert.equal(await toggle.count(), 1, "Layout menu must offer the worktree switch");
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    const help=await toggle.evaluate(el=>document.getElementById(el.getAttribute("aria-describedby"))?.textContent);
    assert.match(help,/같은 워크트리/);
    assert.match(help,/휴대폰/);
    await toggle.evaluate(el=>el.click());
    assert.deepEqual(await sets(),[]);
    await page.evaluate(()=>probe.holdSet=true);
    await toggle.click();
    await page.waitForFunction(()=>!!probe.finishSet);
    assert.equal(await toggle.getAttribute("aria-checked"),"false");
    assert.equal(await page.evaluate(()=>probe.reports.some(r=>r.chats.length)),false);
    await page.evaluate(()=>{probe.holdSet=false;probe.finishSet();});
    await shown(...slots);
    assert.equal(await toggle.getAttribute("aria-checked"),"true");
    assert.deepEqual(await sets(),[{action:"set",enabled:true}]);
    assert.equal(await page.evaluate(()=>testGrid.storage["grid.quiet.enabled.v1"]),undefined);
    await page.keyboard.press("Escape");
    console.log("PASS trusted opt-in, worker-owned preference and both visible panes");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
}
run().catch((err)=>{console.error(err);process.exitCode=1;});
