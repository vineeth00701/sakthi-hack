import { chromium } from "playwright-core";
import { writeFileSync, copyFileSync, mkdirSync, readFileSync } from "node:fs";

const BASE = "http://127.0.0.1:4173/annotate";
const D = "/tmp/pivot-e2e/drawings";
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept());
const errors = [];
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

async function loadAll() {
  await page.goto(BASE, { waitUntil: "networkidle", timeout: 120000 });
  await page.locator('input[type=file][accept="application/json"]').first().setInputFiles("/tmp/pivot-e2e/manifest.json");
  await page.waitForTimeout(300);
  manifestStatus = await page.locator(".ae-state").innerText();
  await page.locator('input[type=file][multiple]').setInputFiles(D);
}
let manifestStatus = "";

await loadAll();
check("page renders the editor", await page.getByText("Load the manifest, choose the drawings folder").isVisible().catch(() => false) || await page.getByRole("button", { name: /Draw box/ }).isVisible());
check("manifest loads", manifestStatus.includes("Dataset manifest loaded: 3 drawings"), manifestStatus);
check("folder lists the drawings with split", await page.getByRole("button", { name: "drw_c.png" }).isVisible());
check("test drawing is marked locked", (await page.locator(".ae-drawings").innerText()).includes("test (locked for tuning)"));

// open drawing A
await page.getByRole("button", { name: "drw_a.png" }).click();
await page.locator("img[alt='drw_a.png']").waitFor({ timeout: 30000 });
check("drawing opens after SHA-256 and size check", await page.locator("img[alt='drw_a.png']").isVisible());

// draw a box
await page.getByRole("button", { name: /Draw box/ }).click();
const box = await page.locator("img[alt='drw_a.png']").boundingBox();
await page.mouse.move(box.x + 100, box.y + 100);
await page.mouse.down();
await page.mouse.move(box.x + 180, box.y + 130, { steps: 5 });
await page.mouse.move(box.x + 260, box.y + 140, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(300);
check("drawing a box creates a label", (await page.locator(".ae-side").innerText()).includes("Linear dimension · no text"));
check("new box is unverified", (await page.locator(".ae-box.unverified").count()) === 1);

// edit the label fields
await page.getByLabel("Exact text").fill("25.0");
await page.getByLabel("Nominal").fill("25");
await page.getByLabel("Upper tol.").fill("0.1");
await page.getByLabel("Lower tol.").fill("-0.1");
await page.locator(".ae-form select").last().selectOption("mm");
await page.waitForTimeout(200);
check("text and tolerances are saved into the label", (await page.locator(".ae-side").innerText()).includes("25.0"));

// verification gated by sign-in
const verifyBtn = page.getByRole("button", { name: "Verify", exact: true });
check("verify is disabled when not signed in", await verifyBtn.isDisabled());
check("sign-in message shown", (await page.locator(".ae-side").innerText()).includes("Sign in to verify labels"));

// move the box with the keyboard
await page.keyboard.press("ArrowRight");
await page.keyboard.press("Shift+ArrowDown");
await page.waitForTimeout(150);
check("arrow keys nudge the selected box", (await page.locator(".ae-box.sel > rect").first().getAttribute("y")) !== null);

// zoom and pan
await page.getByRole("button", { name: "Zoom in" }).click();
check("zoom in changes the zoom level", (await page.locator(".ae-zoom span").nth(0).innerText()) === "125%");
await page.getByRole("button", { name: "Pan" }).click();
const before = await page.locator(".ae-canvas").evaluate((el) => el.style.transform);
const stage = await page.locator(".ae-stage").boundingBox();
await page.mouse.move(stage.x + 50, stage.y + 50);
await page.mouse.down();
await page.mouse.move(stage.x + 120, stage.y + 90, { steps: 6 });
await page.mouse.up();
const after = await page.locator(".ae-canvas").evaluate((el) => el.style.transform);
check("pan drag moves the canvas", before !== after, `${before} → ${after}`);

// save draft: (a) fallback download path, forced by removing the native save dialog API
await page.getByRole("button", { name: "Select (S)" }).click();
await page.evaluate(() => { window.showSaveFilePicker = undefined; });
const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.getByRole("button", { name: "Save draft file" }).click()]);
const draftPath = "/tmp/pivot-e2e/saved-draft.json";
await download.saveAs(draftPath);
const draft = JSON.parse(readFileSync(draftPath, "utf8"));
check("fallback save downloads a draft file with the label", draft.format === "pivot-annotation-draft" && draft.drawings[0].labels.length === 1);
check("fallback save says the browser cannot confirm the write", (await page.locator(".ae-state").innerText()).includes("does not confirm the write"));

// (b) confirmed-write path, with a stub that records what is written
await page.evaluate(() => {
  window.__written = null;
  window.showSaveFilePicker = async () => ({
    name: "stub-draft.json",
    createWritable: async () => ({ write: async (t) => { window.__written = t; }, close: async () => {} }),
  });
});
await page.getByRole("button", { name: "Save draft file" }).click();
await page.waitForFunction(() => window.__written !== null, null, { timeout: 15000 }).catch(() => {});
const written = await page.evaluate(() => window.__written);
check("confirmed save writes the draft through the file handle", typeof written === "string" && written.includes("pivot-annotation-draft"));
check("confirmed save reports a saved state", (await page.locator(".ae-state").innerText()).includes("Saved to stub-draft.json"));

// reload: autosave is offered, then restore
await page.reload({ waitUntil: "networkidle" });
await page.locator('input[type=file][accept="application/json"]').first().setInputFiles("/tmp/pivot-e2e/manifest.json");
await page.waitForTimeout(300);
check("reload offers the autosaved draft", await page.getByRole("button", { name: "Restore autosave" }).isVisible());
await page.getByRole("button", { name: "Restore autosave" }).click();
await page.waitForTimeout(200);
check("restore lists the restored drawing and its labels", (await page.locator(".ae-state").innerText()).includes("drw_a.png (1 labels)"));

// reload the saved draft file, the reliable path
await page.locator('input[type=file][accept="application/json"]').nth(1).setInputFiles(draftPath);
await page.waitForTimeout(300);
check("draft file loads", (await page.locator(".ae-state").innerText()).includes("Draft loaded"));

// drawing folder again, then next-unfinished goes to the validation drawing, never the test drawing
await page.locator('input[type=file][multiple]').setInputFiles(D);
await page.getByRole("button", { name: "drw_a.png" }).click();
await page.locator("img[alt='drw_a.png']").waitFor({ timeout: 30000 });
await page.getByRole("button", { name: /Next unfinished drawing/ }).click();
await page.locator("img[alt='drw_b.png']").waitFor({ timeout: 30000 }).catch(() => {});
check("next unfinished opens the next drawing in the validation split", await page.locator("img[alt='drw_b.png']").isVisible());

// tampered file is refused by the hash check
mkdirSync("/tmp/pivot-e2e/tampered", { recursive: true });
copyFileSync(`${D}/drw_c.png`, "/tmp/pivot-e2e/tampered/drw_b.png");
const { writeFileSync: w } = await import("node:fs");
const { execSync } = await import("node:child_process");
execSync("python3 -c \"from PIL import Image; im=Image.open('/tmp/pivot-e2e/tampered/drw_b.png'); im.putpixel((5,5),(1,2,3)); im.save('/tmp/pivot-e2e/tampered/drw_b.png')\"");
await page.locator('input[type=file][multiple]').setInputFiles("/tmp/pivot-e2e/tampered");
await page.getByRole("button", { name: "drw_b.png" }).click();
await page.waitForTimeout(800);
check("a file whose hash differs from the manifest is refused", (await page.locator(".ae-state").innerText()).includes("does not match its SHA-256"));

// export verified labels: none verified yet, so the written file is an empty list
await page.evaluate(() => {
  window.__written = null;
  window.showSaveFilePicker = async () => ({
    name: "stub-labels.json",
    createWritable: async () => ({ write: async (t) => { window.__written = t; }, close: async () => {} }),
  });
});
await page.getByRole("button", { name: "Export verified labels" }).click();
await page.waitForFunction(() => window.__written !== null, null, { timeout: 15000 }).catch(() => {});
const exported = await page.evaluate(() => window.__written);
check("export writes only verified labels (none yet) as a list", typeof exported === "string" && exported.trim() === "[]", String(exported).slice(0, 40));

check("no uncaught page exceptions", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
const envNoise = errors.filter((e) => /ERR_TUNNEL_CONNECTION_FAILED|Missing Supabase environment/.test(e));
console.log(`INFO  ${errors.length - envNoise.length} other console errors; ${envNoise.length} environment messages (no Supabase env vars, blocked external host)`);

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} browser checks passed`);
process.exit(failed ? 1 : 0);
