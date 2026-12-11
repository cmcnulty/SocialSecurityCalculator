#!/usr/bin/env node
/**
 * Updates src/wage-index.ts and WAGE_INDEX_CUTOFF in src/constants.ts from SSA's annual
 * "Cost-of-Living Increase and Other Determinations for <year>" notice in the Federal Register
 * (published late October / early November), via the public Federal Register API.
 *
 * From the notice for year T it takes the official (final) figures:
 *   - COLA effective December T-1           -> wageIndex[T-1].cola
 *   - national average wage index for T-2   -> wageIndex[T-2].awi, WAGE_INDEX_CUTOFF = T-2
 *   - contribution and benefit base for T   -> wageIndex[T].taxMax
 * and cross-checks them against the notice's PIA and family-maximum bend points.
 *
 * Projected values (AWI for T-1 and later, COLA for T) are not in the notice. They are taken
 * from the latest SSA Quick Calculator scrape (test/data/inputData.results.json) when that scrape
 * already reflects the new notice; otherwise existing projections are kept (or extrapolated).
 * So the intended order is:  npm run test:scrape && npm run update:wageIndex
 *
 * Usage: node tools/updateWageIndex.js [--year 2027] [--results <path>] [--check] [--dry-run]
 *   --check    Only report whether the notice is published and whether an update is needed.
 *              Writes `published`, `needed` and `year` to $GITHUB_OUTPUT when set.
 *   --dry-run  Print what would change without writing files.
 */
import fs from 'fs/promises';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import minimist from 'minimist';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WAGE_INDEX_FILE = path.join(ROOT, 'src/wage-index.ts');
const CONSTANTS_FILE = path.join(ROOT, 'src/constants.ts');
const DEFAULT_RESULTS_FILE = path.join(ROOT, 'test/data/inputData.results.json');

const FR_API = 'https://www.federalregister.gov/api/v1/documents.json';
const NOTICE_TITLE = (year) => `Cost-of-Living Increase and Other Determinations for ${year}`;

// Bend point formulas (20 CFR 404.211, 404.403): base amounts scaled by AWI(T-2) / AWI(1977)
const AWI_1977 = 9779.44;
const PIA_BEND_BASES = [180, 1085];
const FAMILY_MAX_BEND_BASES = [230, 332, 433];

const toNumber = (s) => Number(s.replace(/,/g, ''));

/** Fetches the notice text for `year`, or returns null if it has not been published yet. */
export async function fetchNotice(year) {
    const params = new URLSearchParams();
    params.append('conditions[agencies][]', 'social-security-administration');
    params.append('conditions[term]', `"${NOTICE_TITLE(year)}"`);
    params.append('order', 'newest');
    params.append('per_page', '20');
    for (const field of ['title', 'publication_date', 'document_number', 'raw_text_url', 'html_url']) {
        params.append('fields[]', field);
    }
    const res = await fetch(`${FR_API}?${params}`);
    if (!res.ok) {
        throw new Error(`Federal Register API returned ${res.status} ${res.statusText}`);
    }
    const { results = [] } = await res.json();
    const doc = results.find((r) => r.title.trim().toLowerCase() === NOTICE_TITLE(year).toLowerCase());
    if (!doc) {
        return null;
    }
    const textRes = await fetch(doc.raw_text_url);
    if (!textRes.ok) {
        throw new Error(`Fetching ${doc.raw_text_url} returned ${textRes.status} ${textRes.statusText}`);
    }
    return { ...doc, text: await textRes.text() };
}

/** Extracts the program parameters from the notice text for `year` and validates them. */
export function parseNotice(text, year) {
    // Normalize whitespace and drop the printed-page markers ("[[Page 85277]]") that can split sentences
    const t = text.replace(/\[\[Page \d+\]\]/g, ' ').replace(/\s+/g, ' ');
    const match = (re, what) => {
        const m = t.match(re);
        if (!m) {
            throw new Error(`Could not find ${what} in the ${year} notice; the notice wording may have changed`);
        }
        return m;
    };

    let cola;
    let colaYear;
    const colaMatch = t.match(
        /there will be an? ([\d.]+) percent cost-of-living increase in Social Security benefits effective December (\d{4})/i,
    );
    if (colaMatch) {
        cola = Number(colaMatch[1]);
        colaYear = Number(colaMatch[2]);
    } else {
        const noColaMatch = t.match(
            /there will be no cost-of-living increase in Social Security benefits effective December (\d{4})/i,
        );
        if (!noColaMatch) {
            throw new Error(
                `Could not find the cost-of-living increase in the ${year} notice; the notice wording may have changed`,
            );
        }
        cola = 0;
        colaYear = Number(noColaMatch[1]);
    }

    const awiMatch = match(
        /national average wage index for (\d{4}) is \$([\d,]+\.\d{2})/i,
        'the national average wage index',
    );
    const taxMaxMatch = match(
        /contribution and benefit base (?:under title II of the Act )?will (?:be|remain) \$([\d,]+) for remuneration paid in (\d{4})/i,
        'the contribution and benefit base',
    );
    const bendMatch = match(
        /\(PIA\) (?:benefit )?formula for workers who become eligible for benefits,? or who die before becoming eligible,? in (\d{4}),? will be \$([\d,]+) and \$([\d,]+)/i,
        'the PIA bend points',
    );
    const familyMatch = match(
        /maximum family benefits for workers who become eligible for (?:retirement )?benefits,? or who die before becoming eligible,? in (\d{4}),? will be \$([\d,]+),? \$([\d,]+),? and \$([\d,]+)/i,
        'the family maximum bend points',
    );

    const result = {
        year,
        cola,
        colaYear,
        awi: toNumber(awiMatch[2]),
        awiYear: Number(awiMatch[1]),
        taxMax: toNumber(taxMaxMatch[1]),
        taxMaxYear: Number(taxMaxMatch[2]),
        bendPoints: [toNumber(bendMatch[2]), toNumber(bendMatch[3])],
        bendPointsYear: Number(bendMatch[1]),
        familyMaxBendPoints: [toNumber(familyMatch[2]), toNumber(familyMatch[3]), toNumber(familyMatch[4])],
        familyMaxBendPointsYear: Number(familyMatch[1]),
    };
    validateNotice(result);
    return result;
}

function validateNotice(n) {
    const problems = [];
    const expectYear = (actual, expected, what) => {
        if (actual !== expected) problems.push(`${what} is for ${actual}, expected ${expected}`);
    };
    expectYear(n.colaYear, n.year - 1, 'COLA');
    expectYear(n.awiYear, n.year - 2, 'AWI');
    expectYear(n.taxMaxYear, n.year, 'contribution and benefit base');
    expectYear(n.bendPointsYear, n.year, 'PIA bend points');
    expectYear(n.familyMaxBendPointsYear, n.year, 'family maximum bend points');

    const derive = (bases) => bases.map((b) => Math.round((b * n.awi) / AWI_1977));
    const pia = derive(PIA_BEND_BASES);
    const fam = derive(FAMILY_MAX_BEND_BASES);
    if (pia.join() !== n.bendPoints.join()) {
        problems.push(`PIA bend points ${n.bendPoints} don't match ${pia} derived from AWI ${n.awi}`);
    }
    if (fam.join() !== n.familyMaxBendPoints.join()) {
        problems.push(
            `family maximum bend points ${n.familyMaxBendPoints} don't match ${fam} derived from AWI ${n.awi}`,
        );
    }
    if (!(n.cola >= 0 && n.cola < 20)) problems.push(`implausible COLA ${n.cola}`);
    if (problems.length) {
        throw new Error(`The ${n.year} notice failed validation:\n  - ${problems.join('\n  - ')}`);
    }
}

// ---------------------------------------------------------------------------------------------
// src/wage-index.ts and src/constants.ts

export function parseWageIndexSource(source) {
    const [historicalPart, futurePart = ''] = source.split('export const wageIndexFuture');
    const entries = [
        ...historicalPart.matchAll(
            /"year":\s*(\d+),\s*"taxMax":\s*(\d+),\s*"cola":\s*([\d.]+),?\s*(?:\/\/[^\n]*)?\s*"awi":\s*([\d.]+)/g,
        ),
    ].map(([, year, taxMax, cola, awi]) => ({
        year: Number(year),
        taxMax: Number(taxMax),
        cola: Number(cola),
        awi: Number(awi),
    }));
    const future = [...futurePart.matchAll(/year:\s*(\d+),\s*awi:\s*([\d.]+)/g)].map(([, year, awi]) => ({
        year: Number(year),
        awi: Number(awi),
    }));
    if (entries.length === 0) {
        throw new Error('Could not parse any wageIndex entries from src/wage-index.ts');
    }
    return { entries, future };
}

export function renderWageIndexSource({ entries, future, cutoff, noticeYear, projectionSource }) {
    const fmt = (n) => String(Number(n.toFixed(2)));
    const blocks = entries.map((e) => {
        const projectedAwi = e.year > cutoff;
        const projectedCola = e.year >= noticeYear;
        const colaComment = projectedCola ? ` // projected (${projectionSource}); announced Oct ${e.year}` : '';
        const awiComment = projectedAwi
            ? ` // projected (${projectionSource}); final value published Oct ${e.year + 1}`
            : '';
        return [
            '        {',
            `          "year": ${e.year},`,
            `          "taxMax": ${e.taxMax},`,
            `          "cola": ${fmt(e.cola)},${colaComment}`,
            `          "awi": ${fmt(e.awi)}${awiComment}`,
            '        }',
        ].join('\n');
    });
    const futureLines = future.map((f) => `  { year: ${f.year}, awi: ${f.awi.toFixed(2)} }`);
    return `import type { WageIndex } from './model.js';

// Generated by tools/updateWageIndex.js from SSA's annual "Cost-of-Living Increase and Other
// Determinations" Federal Register notice; see also https://www.ssa.gov/OACT/COLA/awiseries.html
// Values for years after WAGE_INDEX_CUTOFF (AWI) and from ${noticeYear} on (COLA) are projections.
export const wageIndex: WageIndex[] = [
${blocks.join(',\n')}
      ];
// Projected AWI (${projectionSource})
export const wageIndexFuture: Partial<WageIndex>[] = [
${futureLines.join(',\n')}
];
`;
}

export function readCutoff(constantsSource) {
    const m = constantsSource.match(/export const WAGE_INDEX_CUTOFF = (\d{4});/);
    if (!m) throw new Error('Could not find WAGE_INDEX_CUTOFF in src/constants.ts');
    return Number(m[1]);
}

export function writeCutoff(constantsSource, cutoff) {
    return constantsSource.replace(
        /export const WAGE_INDEX_CUTOFF = \d{4};[^\n]*/,
        `export const WAGE_INDEX_CUTOFF = ${cutoff}; // latest year with a final (published) AWI`,
    );
}

/** True when the wage index already contains everything from the notice. */
export function isUpToDate(entries, cutoff, notice) {
    const byYear = new Map(entries.map((e) => [e.year, e]));
    return (
        cutoff >= notice.awiYear &&
        byYear.get(notice.awiYear)?.awi === notice.awi &&
        byYear.get(notice.colaYear)?.cola === notice.cola &&
        byYear.get(notice.taxMaxYear)?.taxMax === notice.taxMax
    );
}

/**
 * Applies the notice (final values) and projections to the entries.
 * `scrape` is the parsed Quick Calculator results file (or null).
 */
export function applyUpdate(entries, future, notice, scrape) {
    const byYear = new Map(entries.map((e) => [e.year, { ...e }]));
    const T = notice.year;
    const notes = [];

    // Projections from the Quick Calculator, if its data already reflects this notice
    const scrapeRows = new Map();
    for (const r of scrape ?? []) {
        for (const c of r.testResults?.commentData ?? []) scrapeRows.set(c.year, c);
    }
    const scrapeIsCurrent =
        scrapeRows.get(notice.awiYear)?.awi === notice.awi && scrapeRows.get(notice.colaYear)?.cola === notice.cola;
    const scrapedDate = scrape?.[0]?.scrapedDate;

    const ensure = (year) => {
        if (!byYear.has(year)) {
            const prev = byYear.get(year - 1);
            const prev2 = byYear.get(year - 2);
            if (!prev || !prev2) throw new Error(`Cannot create a wage index entry for ${year}`);
            byYear.set(year, {
                year,
                taxMax: prev.taxMax,
                cola: prev.cola,
                awi: Number(((prev.awi * prev.awi) / prev2.awi).toFixed(2)), // extrapolate recent growth
            });
            notes.push(`created ${year} entry (extrapolated AWI/COLA until projections are available)`);
        }
        return byYear.get(year);
    };

    for (let y = notice.awiYear; y <= T; y++) ensure(y);

    // Final values from the notice
    byYear.get(notice.awiYear).awi = notice.awi;
    byYear.get(notice.colaYear).cola = notice.cola;
    byYear.get(notice.taxMaxYear).taxMax = notice.taxMax;

    let projectionSource;
    let newFuture = future;
    if (scrapeIsCurrent) {
        for (let y = notice.awiYear + 1; y <= T; y++) {
            const row = scrapeRows.get(y);
            if (row?.awi) byYear.get(y).awi = row.awi;
        }
        const colaRow = scrapeRows.get(T);
        if (colaRow?.cola != null) byYear.get(T).cola = colaRow.cola;
        newFuture = [...scrapeRows.values()]
            .filter((c) => c.year > notice.awiYear && c.awi)
            .sort((a, b) => a.year - b.year)
            .map((c) => ({ year: c.year, awi: c.awi }));
        projectionSource = `SSA Quick Calculator, scraped ${scrapedDate}`;
    } else {
        notes.push(
            scrape
                ? `the Quick Calculator scrape (${scrapedDate}) predates this notice; kept existing projections. Re-run npm run test:scrape, then this tool`
                : 'no Quick Calculator scrape found; kept existing projections',
        );
        projectionSource = 'SSA Quick Calculator; not yet refreshed for this notice';
    }

    const updated = [...byYear.values()].sort((a, b) => a.year - b.year);
    return { entries: updated, future: newFuture, cutoff: notice.awiYear, projectionSource, scrapeIsCurrent, notes };
}

function defaultNoticeYear(now = new Date()) {
    // The notice for next year is published in late October / early November
    return now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear();
}

async function writeGithubOutput(values) {
    if (!process.env.GITHUB_OUTPUT) return;
    const lines = Object.entries(values)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n');
    await fs.appendFile(process.env.GITHUB_OUTPUT, `${lines}\n`);
}

async function main() {
    const args = minimist(process.argv.slice(2), { boolean: ['check', 'dry-run'], string: ['results'] });
    const year = args.year ? Number(args.year) : defaultNoticeYear();
    const resultsFile = args.results ? path.resolve(args.results) : DEFAULT_RESULTS_FILE;

    const [wageSource, constantsSource] = await Promise.all([
        fs.readFile(WAGE_INDEX_FILE, 'utf8'),
        fs.readFile(CONSTANTS_FILE, 'utf8'),
    ]);
    const { entries, future } = parseWageIndexSource(wageSource);
    const cutoff = readCutoff(constantsSource);

    console.log(`Looking up "${NOTICE_TITLE(year)}" in the Federal Register...`);
    const doc = await fetchNotice(year);
    if (!doc) {
        console.log(`Not published yet.`);
        await writeGithubOutput({ year, published: false, needed: false });
        return;
    }
    console.log(`Found ${doc.document_number}, published ${doc.publication_date}: ${doc.html_url}`);
    const notice = parseNotice(doc.text, year);
    console.log(`  COLA (Dec ${notice.colaYear}): ${notice.cola}%`);
    console.log(`  AWI ${notice.awiYear}: ${notice.awi}`);
    console.log(`  Tax max ${notice.taxMaxYear}: ${notice.taxMax}`);
    console.log(
        `  Bend points ${notice.year}: ${notice.bendPoints.join(' / ')}; family max: ${notice.familyMaxBendPoints.join(' / ')} (verified against AWI)`,
    );

    if (args.check) {
        const needed = !isUpToDate(entries, cutoff, notice);
        console.log(needed ? 'Update needed.' : 'Wage index is up to date.');
        await writeGithubOutput({ year, published: true, needed });
        return;
    }

    let scrape = null;
    try {
        scrape = JSON.parse(await fs.readFile(resultsFile, 'utf8'));
    } catch {
        // no scrape available
    }
    const update = applyUpdate(entries, future, notice, scrape);
    for (const note of update.notes) console.warn(`Note: ${note}`);

    const newWageSource = renderWageIndexSource({ ...update, noticeYear: year });
    const newConstantsSource = writeCutoff(constantsSource, update.cutoff);
    const changed = newWageSource !== wageSource || newConstantsSource !== constantsSource;

    if (args['dry-run']) {
        console.log(changed ? 'Dry run: files would change.' : 'Dry run: no changes.');
        for (const e of update.entries.filter((e) => e.year >= year - 3)) console.log('  ', JSON.stringify(e));
        console.log(`   WAGE_INDEX_CUTOFF = ${update.cutoff}`);
        return;
    }
    await fs.writeFile(WAGE_INDEX_FILE, newWageSource);
    await fs.writeFile(CONSTANTS_FILE, newConstantsSource);
    console.log(changed ? 'Updated src/wage-index.ts and src/constants.ts.' : 'No changes needed.');
    await writeGithubOutput({ year, published: true, needed: changed, projections_current: update.scrapeIsCurrent });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main().catch((err) => {
        console.error(err.message ?? err);
        process.exit(1);
    });
}
