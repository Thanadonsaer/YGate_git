import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EN } from "./i18n-en.ts";
import { translate } from "./i18n.ts";

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".test.ts") ? [full] : [];
  });
}

test("every t() key has an English translation", () => {
  const missing: string[] = [];
  for (const file of sources(join(import.meta.dirname, ".."))) {
    for (const match of readFileSync(file, "utf8").matchAll(/\bt\(("(?:[^"\\]|\\.)*")/g)) {
      const key = JSON.parse(match[1]) as string;
      if (!(key in EN)) missing.push(`${file}: ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("translate fills positional args and falls back to Thai", () => {
  assert.equal(translate("en", "บันทึก {0} แล้ว", ["A"]), EN["บันทึก {0} แล้ว"] ? EN["บันทึก {0} แล้ว"].replace("{0}", "A") : "บันทึก A แล้ว");
  assert.equal(translate("th", "บันทึก {0} แล้ว", ["A"]), "บันทึก A แล้ว");
  assert.equal(translate("en", "ข้อความที่ไม่มีคำแปล"), "ข้อความที่ไม่มีคำแปล");
});
