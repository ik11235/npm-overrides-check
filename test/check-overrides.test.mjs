import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../check-overrides.mjs", import.meta.url));

/** 一時プロジェクトを作って判定する。脆弱な版を含む lock をこのリポジトリに置かないため */
function check(t, manifest) {
  const dir = mkdtempSync(join(tmpdir(), "check-overrides-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const text = JSON.stringify({ name: "sample", version: "1.0.0", ...manifest });
  writeFileSync(join(dir, "package.json"), text);
  const env = { ...process.env, GITHUB_ACTIONS: "" };
  const result = spawnSync(process.execPath, [script, dir], { encoding: "utf8", env });
  assert.deepEqual(readdirSync(dir), ["package.json"], "対象にファイルを増やさない");
  assert.equal(readFileSync(join(dir, "package.json"), "utf8"), text, "対象を書き換えない");
  return result;
}

test("外すと古い版に戻る override は必要と判定する", (t) => {
  const { status, stdout } = check(t, {
    dependencies: { cheerio: "1.2.0" },
    overrides: { cheerio: { parse5: "^8.1.1" } },
  });
  assert.match(stdout, /^必要: cheerio > parse5 .*7\.\d+\.\d+ に戻る$/m);
  assert.equal(status, 0);
});

test("親が満たしている override と、依存ツリーにない override は不要と判定する", (t) => {
  const { status, stdout } = check(t, {
    dependencies: { parse5: "8.1.1" },
    overrides: { entities: "^8.0.0", "left-pad": "^1.0.0" },
  });
  assert.match(stdout, /^不要: entities /m);
  assert.match(stdout, /^不要: left-pad .*依存ツリーにない$/m);
  assert.equal(status, 1);
});

test("overrides がなければ成功する", (t) => {
  assert.equal(check(t, {}).status, 0);
});

test("判定できないときは「不要」と区別できる終了コードを返す", (t) => {
  const { status } = check(t, { overrides: { "left-pad": "$left-pad" } });
  assert.equal(status, 2);
});
