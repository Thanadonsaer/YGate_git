// Capture the Site Dashboard "Data arrival history" card for every site, on
// its install date, as installation evidence.
//
// Setup (once, in any folder):   npm i --no-save playwright && npx playwright install chromium
// Run:
//   YGATE_URL=https://ygate.example.com YGATE_USER=admin YGATE_PASSWORD=... \
//   node scripts/capture-site-evidence.mjs [install-dates.json] [out-dir]
//
// YGATE_API_URL defaults to YGATE_URL (set it when the gateway is on another
// origin, e.g. http://host:44440). install-dates.json maps a site name or code
// (case- and space-insensitive) to YYYY-MM-DD; sites not listed are captured
// with no date selected. Each site gets <name>.png (full page) and
// <name>-history.png (the history card only).
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = (process.env.YGATE_URL ?? "").replace(/\/$/, "");
const api = (process.env.YGATE_API_URL ?? base).replace(/\/$/, "");
const user = process.env.YGATE_USER;
const password = process.env.YGATE_PASSWORD;
if (!base || !user || !password) {
  console.error("Set YGATE_URL, YGATE_USER and YGATE_PASSWORD.");
  process.exit(2);
}
const [datesFile, outDir = "site-evidence"] = process.argv.slice(2);
const norm = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9ก-๙]/g, "");
const dates = datesFile ? Object.fromEntries(Object.entries(JSON.parse(await readFile(datesFile, "utf8"))).map(([key, date]) => [norm(key), date])) : {};

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, timezoneId: "Asia/Bangkok" });
const page = await context.newPage();

await page.goto(base);
await page.locator('input[autocomplete="username"]').fill(user);
await page.locator('input[autocomplete="current-password"]').fill(password);
await page.locator('input[autocomplete="current-password"]').press("Enter");
// The app keeps a live connection open, so "networkidle" never comes: wait
// for the login form to go away instead.
await page.locator('input[autocomplete="current-password"]').waitFor({ state: "detached", timeout: 30000 });

const response = await context.request.get(`${api}/api/v1/plants`);
if (!response.ok()) {
  console.error(`GET /api/v1/plants failed: ${response.status()} (login failed, or set YGATE_API_URL)`);
  process.exit(1);
}
const plants = await response.json();
for (const plant of plants) {
  const date = dates[norm(plant.name)] ?? dates[norm(plant.code)] ?? "";
  const file = path.join(outDir, plant.name.replace(/[^\w.-]+/g, "_"));
  await page.goto(`${base}/sites/${plant.id}${date ? `?evidence=${date}` : ""}`);
  const card = page.locator('section[aria-labelledby="dh-title"]');
  try {
    await card.locator(".dh-calendar").waitFor({ timeout: 30000 });
  } catch {
    console.warn(`skip ${plant.name}: history card did not load`);
    continue;
  }
  await page.waitForTimeout(2000); // let the other dashboard cards finish loading
  await page.screenshot({ path: `${file}.png`, fullPage: true });
  await card.screenshot({ path: `${file}-history.png` });
  console.log(`${plant.name}${date ? ` @ ${date}` : ""} -> ${file}.png`);
}
await browser.close();
