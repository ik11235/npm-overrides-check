#!/usr/bin/env node
// package.json の overrides を1件ずつ外して lock を作り直し、外しても
// 下限より古い版に戻らないもの（= もう不要な override）を見つける。
// 終了コード: 0 = すべて必要 / 1 = 不要な override がある / 2 = 判定できなかった
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

/** 入れ子の overrides を { path, name, range } の一覧にする */
function listOverrides(node, path = []) {
  return Object.entries(node).flatMap(([key, value]) => {
    const next = [...path, key];
    if (typeof value === "object") return listOverrides(value, next);
    const target = key === "." ? path.at(-1) : key;
    return [{ path: next, name: target.replace(/(?<=.)@.*$/, ""), range: resolveRef(value) }];
  });
}

/** "$name" は直接依存の範囲を指す */
function resolveRef(value) {
  if (!value.startsWith("$")) return value;
  const name = value.slice(1);
  const range = { ...manifest.devDependencies, ...manifest.optionalDependencies, ...manifest.dependencies }[name];
  if (!range) throw new Error(`${value} に対応する直接依存がありません`);
  return range;
}

function withoutOverride(path) {
  const copy = structuredClone(manifest);
  const remove = (node, [key, ...rest]) => {
    if (rest.length === 0 || remove(node[key], rest)) delete node[key];
    return Object.keys(node).length === 0;
  };
  remove(copy.overrides, path);
  return copy;
}

/** 元の lock を起点に依存を解決し、パッケージ名 → 版の集合を返す */
function resolveVersions(pkg) {
  const dir = mkdtempSync(join(tmpdir(), "check-overrides-"));
  try {
    cpSync(root, dir, {
      recursive: true,
      filter: (src) => !["node_modules", ".git"].includes(basename(src)),
    });
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2));
    const args = ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"];
    const result = spawnSync("npm", args, { cwd: dir, encoding: "utf8" });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      if (/\bERESOLVE\b/.test(result.stderr)) return null;
      throw new Error(`npm install に失敗しました\n${result.stderr}`);
    }
    const versions = new Map();
    const { packages } = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
    for (const [location, entry] of Object.entries(packages)) {
      const at = location.lastIndexOf("node_modules/");
      if (at === -1 || !entry.version) continue;
      const name = location.slice(at + "node_modules/".length);
      if (!versions.has(name)) versions.set(name, new Set());
      versions.get(name).add(entry.version);
    }
    return versions;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const overrides = listOverrides(manifest.overrides ?? {});
  if (overrides.length === 0) {
    console.log("overrides はありません");
    return 0;
  }
  // semver は npm に同梱のものを使い、このスクリプト自体は依存を持たない
  const npmRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
  const semver = createRequire(join(npmRoot, "npm", "package.json"))("semver");

  const current = resolveVersions(manifest);
  if (!current) throw new Error("現在の overrides のままで依存を解決できません");

  let removable = 0;
  for (const { path, name, range } of overrides) {
    const floor = semver.minVersion(range);
    const label = `${path.join(" > ")} (${range})`;
    const next = resolveVersions(withoutOverride(path));
    // 入れ子の指定では対象外の場所に元から古い版がありうるので、外して初めて現れた版だけを見る
    const older = next && [...(next.get(name) ?? [])].filter(
      (v) => semver.lt(v, floor) && !current.get(name)?.has(v),
    );
    if (!next) console.log(`必要: ${label} — 外すと依存を解決できない`);
    else if (older.length > 0) console.log(`必要: ${label} — 外すと ${older.join(", ")} に戻る`);
    else {
      removable++;
      const now = [...(next.get(name) ?? [])].join(", ") || "依存ツリーにない";
      const message = `不要: ${label} — 外しても ${now}`;
      console.log(process.env.GITHUB_ACTIONS ? `::error file=package.json::${message}` : message);
    }
  }
  return removable > 0 ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
