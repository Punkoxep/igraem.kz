import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDir = path.resolve(__dirname, '..');
const srcDir = path.join(clientDir, 'src');
const require = createRequire(import.meta.url);

// Load esbuild from client/node_modules (bundled by Vite)
const esbuild = require(path.join(clientDir, 'node_modules', 'esbuild'));

async function loadTranslations() {
  const result = await esbuild.build({
    entryPoints: [path.join(srcDir, 'i18n', 'translations.ts')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'node18',
  });
  const code = result.outputFiles[0].text;
  const mod = { exports: {} };
  const fn = new Function('module', 'exports', code);
  fn(mod, mod.exports);
  return mod.exports.translations;
}

function collectLeafEntries(obj, prefix = '', out = new Map()) {
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => collectLeafEntries(item, `${prefix}[${idx}]`, out));
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const nextKey = prefix ? `${prefix}.${k}` : k;
      collectLeafEntries(v, nextKey, out);
    }
    return out;
  }
  out.set(prefix, obj);
  return out;
}

function walkTsFiles(dir) {
  let res = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      res = res.concat(walkTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      res.push(full);
    }
  }
  return res;
}

function stripCommentsPreserveLines(code) {
  let out = '';
  let i = 0;
  let state = 'code';
  while (i < code.length) {
    const c = code[i];
    const n = code[i + 1];
    if (state === 'code') {
      if (c === '/' && n === '/') {
        state = 'line';
        out += '  ';
        i += 2;
        continue;
      }
      if (c === '/' && n === '*') {
        state = 'block';
        out += '  ';
        i += 2;
        continue;
      }
      if (c === "'") state = 'sq';
      else if (c === '"') state = 'dq';
      else if (c === '`') state = 'bt';
      out += c;
      i++;
    } else if (state === 'line') {
      if (c === '\n') {
        state = 'code';
        out += '\n';
      } else {
        out += ' ';
      }
      i++;
    } else if (state === 'block') {
      if (c === '*' && n === '/') {
        state = 'code';
        out += '  ';
        i += 2;
        continue;
      }
      out += c === '\n' ? '\n' : ' ';
      i++;
    } else if (state === 'sq') {
      if (c === '\\') {
        out += c + (n || '');
        i += 2;
        continue;
      }
      if (c === "'") state = 'code';
      out += c;
      i++;
    } else if (state === 'dq') {
      if (c === '\\') {
        out += c + (n || '');
        i += 2;
        continue;
      }
      if (c === '"') state = 'code';
      out += c;
      i++;
    } else if (state === 'bt') {
      if (c === '\\') {
        out += c + (n || '');
        i += 2;
        continue;
      }
      if (c === '`') state = 'code';
      out += c;
      i++;
    }
  }
  return out;
}

const INTENTIONAL_EMPTY_KEYS = new Set(['auth.regSubtitle', 'auth.letterSentDesc']);
const SOURCE_CYRILLIC_ALLOWLIST = new Set([
  'utils/searchGrounds.ts:27', // .replace(/ё/g, 'е') normalizer
]);

async function main() {
  const translations = await loadTranslations();
  const ruMap = collectLeafEntries(translations.ru);
  const kkMap = collectLeafEntries(translations.kk);
  const enMap = collectLeafEntries(translations.en);

  const missingInKk = [...ruMap.keys()].filter((k) => !kkMap.has(k));
  const missingInEn = [...ruMap.keys()].filter((k) => !enMap.has(k));
  const extraInKk = [...kkMap.keys()].filter((k) => !ruMap.has(k));
  const extraInEn = [...enMap.keys()].filter((k) => !ruMap.has(k));

  const emptyKeys = [];
  for (const [localeName, map] of [
    ['ru', ruMap],
    ['kk', kkMap],
    ['en', enMap],
  ]) {
    for (const [k, v] of map.entries()) {
      if (INTENTIONAL_EMPTY_KEYS.has(k)) continue;
      if (typeof v !== 'string' || v.trim().length === 0) {
        emptyKeys.push(`${localeName}:${k}`);
      }
    }
  }

  const enCyrillic = [];
  for (const [k, v] of enMap.entries()) {
    if (typeof v === 'string' && /[А-Яа-яЁё]/.test(v)) {
      enCyrillic.push(`${k}: ${v}`);
    }
  }

  const kkSameAsRu = [];
  for (const [k, ruVal] of ruMap.entries()) {
    const kkVal = kkMap.get(k);
    if (
      typeof ruVal === 'string' &&
      typeof kkVal === 'string' &&
      ruVal === kkVal &&
      /[А-Яа-яЁё]{3,}/.test(ruVal)
    ) {
      kkSameAsRu.push(`${k}: "${ruVal}"`);
    }
  }

  // Scan client/src outside client/src/i18n/
  const files = walkTsFiles(srcDir);
  const sourceCyrillicViolations = [];
  const sourceCyrillicAllowed = [];
  const localeViolations = [];

  for (const full of files) {
    const rel = path.relative(srcDir, full).replace(/\\/g, '/');
    if (rel.startsWith('i18n/')) continue;
    const raw = fs.readFileSync(full, 'utf8');
    const cleaned = stripCommentsPreserveLines(raw);
    const lines = cleaned.split('\n');

    lines.forEach((line, idx) => {
      const lineNo = idx + 1;
      const locKey = `${rel}:${lineNo}`;
      if (/[А-Яа-яЁё]/.test(line)) {
        if (SOURCE_CYRILLIC_ALLOWLIST.has(locKey)) {
          sourceCyrillicAllowed.push(`${locKey} -> ${line.trim()}`);
        } else {
          sourceCyrillicViolations.push(`${locKey} -> ${line.trim()}`);
        }
      }
      if (/'ru-RU'|"ru-RU"/.test(line)) {
        localeViolations.push(`${locKey} (hardcoded ru-RU) -> ${line.trim()}`);
      }
      if (/\.toLocale(Date|Time)String\s*\(|Intl\.DateTimeFormat/.test(line)) {
        localeViolations.push(`${locKey} (OS-dependent Date/Time formatter; use i18n/dateFormat) -> ${line.trim()}`);
      }
      const bareLocaleCall = line.match(/\.toLocaleString\(\s*(?:\)|\s*\[\])/);
      if (bareLocaleCall) {
        localeViolations.push(`${locKey} (bare toLocaleString call) -> ${line.trim()}`);
      }
    });
  }

  // Check KK dictionary for accidental Russian month/weekday/unit abbreviations
  const kkRussianAbbrevRe = /(?:^|[\s(\/.,-])(янв\.?|фев\.?|мар\.?|апр\.?|май|июн\.?|июл\.?|авг\.?|сен\.?|окт\.?|ноя\.?|дек\.?|Пн|Вт|Чт|Пт|Вс|чел\.?|г\.|ч\.|дн\.?|шт\.?|игр\.?|тг\.?)(?=$|[\s)\/.,!?:-])/;
  const kkAbbrevViolations = [];
  for (const [k, v] of kkMap.entries()) {
    if (typeof v === 'string' && kkRussianAbbrevRe.test(v)) {
      kkAbbrevViolations.push(`${k}: "${v}"`);
    }
  }

  console.log('=== IGRAEM.KZ i18n AUDIT ===');
  console.log(`Dictionary leaf keys: ru=${ruMap.size}, kk=${kkMap.size}, en=${enMap.size}`);
  console.log(`Missing in kk: ${missingInKk.length}`, missingInKk);
  console.log(`Missing in en: ${missingInEn.length}`, missingInEn);
  console.log(`Extra in kk: ${extraInKk.length}`, extraInKk);
  console.log(`Extra in en: ${extraInEn.length}`, extraInEn);
  console.log(`Empty non-allowed values: ${emptyKeys.length}`, emptyKeys);
  console.log(`Cyrillic leaks in EN dictionary: ${enCyrillic.length}`, enCyrillic);
  console.log(`KK === RU Cyrillic loanwords/proper nouns (${kkSameAsRu.length}):`);
  kkSameAsRu.forEach((item) => console.log(`  - ${item}`));
  console.log(`Allowed technical Cyrillic lines (${sourceCyrillicAllowed.length}):`);
  sourceCyrillicAllowed.forEach((item) => console.log(`  - ${item}`));
  console.log(`Source Cyrillic violations outside i18n/: ${sourceCyrillicViolations.length}`);
  sourceCyrillicViolations.forEach((item) => console.log(`  ! ${item}`));
  console.log(`KK Russian date/unit abbreviation leaks: ${kkAbbrevViolations.length}`);
  kkAbbrevViolations.forEach((item) => console.log(`  ! ${item}`));
  console.log(`OS-dependent / hardcoded locale formatting violations: ${localeViolations.length}`);
  localeViolations.forEach((item) => console.log(`  ! ${item}`));

  const failed =
    missingInKk.length > 0 ||
    missingInEn.length > 0 ||
    extraInKk.length > 0 ||
    extraInEn.length > 0 ||
    emptyKeys.length > 0 ||
    enCyrillic.length > 0 ||
    sourceCyrillicViolations.length > 0 ||
    kkAbbrevViolations.length > 0 ||
    localeViolations.length > 0;

  if (failed) {
    process.exit(1);
  }
  console.log('\nAUDIT PASSED: 100% key parity, 0 EN Cyrillic leaks, 0 source violations!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
