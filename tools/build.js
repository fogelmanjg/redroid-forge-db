#!/usr/bin/env node
// Compiles bases/ + paquetes/ + combinaciones/ + meta.json into dist/database.json
// (+ dist/latest.json) and VALIDATES it with the same validator redroid-forge uses
// when it receives the database (backend/src/lib/knownDb.js): a single source of
// truth, with no copy that could get out of sync.
//
//   node tools/build.js --forge <path-to-a-redroid-forge-checkout> [--date 2026-10-05T00:00:00Z] [--prune]
//
// It also lists the validations a larger combination already covers (same base, GPU family and
// GPU mode; see redroid-forge's knownDb.redundantValidations). With --prune they are removed from
// combinaciones/*.json, and a combination left with no validation of its own is deleted, before
// building -- so the serial that is about to be published already goes without them. Earlier
// serials stay published, so nothing is lost from the history.
//
// It signs nothing: signing is done separately, by hand, on the releaser's
// machine (see RELEASING.md).
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const root = path.join(__dirname, '..');
const forge = opt('--forge') || process.env.FORGE_DIR;
if (!forge) { console.error('missing --forge <path to a redroid-forge checkout> (or FORGE_DIR)'); process.exit(2); }
const knownDb = require(path.resolve(forge, 'backend/src/lib/knownDb.js'));

const readDir = (dir) => fs.readdirSync(path.join(root, dir))
  .filter((f) => f.endsWith('.json')).sort()
  .map((f) => {
    try { return JSON.parse(fs.readFileSync(path.join(root, dir, f), 'utf-8')); }
    catch (e) { console.error(`${dir}/${f}: invalid JSON (${e.message})`); process.exit(1); }
  });

const prune = args.includes('--prune');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'meta.json'), 'utf-8'));
const db = {
  schemaVersion: meta.schemaVersion,
  serial: meta.serial,
  generatedAt: opt('--date') || new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  minForgeVersion: meta.minForgeVersion,
  bases: readDir('bases'),
  paquetes: readDir('paquetes'),
  combinaciones: readDir('combinaciones'),
  familias: readDir('familias'),
};

const redundant = knownDb.redundantValidations ? knownDb.redundantValidations(db) : [];
if (redundant.length) {
  console.log(`${redundant.length} validation(s) already covered by a larger combination:`);
  for (const r of redundant) {
    const v = db.combinaciones.find((c) => c.id === r.combinacion).validaciones[r.validacion];
    console.log(`  - ${r.combinacion} #${r.validacion} (${v.hardware.familia}, ${v.gpuMode}, ${v.fecha}) <- ${r.cubiertaPor}`);
  }
  if (!prune) console.log('  (run with --prune to remove them in this serial)');
  else {
    const byCombo = new Map();
    for (const r of redundant) byCombo.set(r.combinacion, [...(byCombo.get(r.combinacion) || []), r.validacion]);
    for (const [id, idxs] of byCombo) {
      const file = path.join(root, 'combinaciones', `${id}.json`);
      const c = JSON.parse(fs.readFileSync(file, 'utf-8'));
      c.validaciones = c.validaciones.filter((_, i) => !idxs.includes(i));
      if (c.validaciones.length === 0) { fs.unlinkSync(file); console.log(`  removed combination ${id} (no validation of its own left)`); }
      else { fs.writeFileSync(file, JSON.stringify(c, null, 2) + '\n'); console.log(`  ${id}: ${idxs.length} validation(s) removed`); }
    }
    db.combinaciones = readDir('combinaciones');
  }
}

try {
  knownDb.validateDatabase(db);
} catch (e) {
  console.error(e.message.replace(/; /g, '\n  - '));
  process.exit(1);
}

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'database.json'), JSON.stringify(db, null, 2) + '\n');
// minForgeVersion and schemaVersion travel in latest.json too (since serial 14): a forge too old for
// this database sees it in the light daily check, and does not offer an update it could not apply.
fs.writeFileSync(path.join(root, 'dist', 'latest.json'), JSON.stringify({
  serial: db.serial, generatedAt: db.generatedAt, minForgeVersion: db.minForgeVersion, schemaVersion: db.schemaVersion,
}) + '\n');
console.log(`OK: serial ${db.serial}, ${db.bases.length} base(s), ${db.paquetes.length} package(s), ${db.combinaciones.length} combination(s), ${db.familias.length} GPU famil${db.familias.length === 1 ? 'y' : 'ies'} -> dist/database.json`);
