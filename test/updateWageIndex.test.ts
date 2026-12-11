import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
// @ts-expect-error -- a plain JS tool module, with no type declarations
import * as tool from '../tools/updateWageIndex.js';

const fixture = (name: string) => fs.readFileSync(path.join(process.cwd(), 'test/data', name), 'utf8');
const wageSource = fs.readFileSync(path.join(process.cwd(), 'src/wage-index.ts'), 'utf8');
const constantsSource = fs.readFileSync(path.join(process.cwd(), 'src/constants.ts'), 'utf8');

describe('updateWageIndex: parseNotice', () => {
    it('parses the 2027 notice', () => {
        expect(tool.parseNotice(fixture('fr-notice-2027.txt'), 2027)).toEqual({
            year: 2027,
            cola: 3.6,
            colaYear: 2026,
            awi: 72800.33,
            awiYear: 2025,
            taxMax: 192300,
            taxMaxYear: 2027,
            bendPoints: [1340, 8077],
            bendPointsYear: 2027,
            familyMaxBendPoints: [1712, 2471, 3223],
            familyMaxBendPointsYear: 2027,
        });
    });

    it('parses a zero-COLA year with older wording and page markers (2016)', () => {
        const n = tool.parseNotice(fixture('fr-notice-2016.txt'), 2016);
        expect(n).toMatchObject({
            cola: 0,
            colaYear: 2015,
            awi: 46481.52,
            awiYear: 2014,
            taxMax: 118500,
            bendPoints: [856, 5157],
        });
    });

    it('rejects bend points inconsistent with the AWI', () => {
        const tampered = fixture('fr-notice-2027.txt').replace('$1,340 and $8,077', '$1,341 and $8,077');
        expect(() => tool.parseNotice(tampered, 2027)).toThrow('PIA bend points');
    });

    it('rejects a notice for a different year', () => {
        expect(() => tool.parseNotice(fixture('fr-notice-2027.txt'), 2028)).toThrow('expected');
    });
});

describe('updateWageIndex: wage index source', () => {
    const { entries, future } = tool.parseWageIndexSource(wageSource);
    const cutoff = tool.readCutoff(constantsSource);
    const notice2027 = tool.parseNotice(fixture('fr-notice-2027.txt'), 2027);

    it('reads every entry, including commented projections', () => {
        expect(entries[0].year).toBe(1951);
        expect(entries.at(-1)).toEqual({ year: 2027, taxMax: 192300, cola: 2.4, awi: 79129.58 });
        expect(future.length).toBeGreaterThan(0);
    });

    it('round-trips through render and parse', () => {
        const rendered = tool.renderWageIndexSource({
            entries,
            future,
            cutoff,
            noticeYear: 2027,
            projectionSource: 'test',
        });
        expect(tool.parseWageIndexSource(rendered)).toEqual({ entries, future });
    });

    it('reports the current data as up to date with the 2027 notice', () => {
        expect(tool.isUpToDate(entries, cutoff, notice2027)).toBe(true);
    });

    it('updates the cutoff constant', () => {
        expect(tool.readCutoff(tool.writeCutoff(constantsSource, 2026))).toBe(2026);
    });

    // A hypothetical 2028 notice: final 2026 AWI, Dec 2027 COLA, 2028 tax max.
    const awi2026 = 76200.0;
    const notice2028 = {
        year: 2028,
        cola: 2.6,
        colaYear: 2027,
        awi: awi2026,
        awiYear: 2026,
        taxMax: 201000,
        taxMaxYear: 2028,
        bendPoints: [],
        bendPointsYear: 2028,
        familyMaxBendPoints: [],
        familyMaxBendPointsYear: 2028,
    };

    it('applies a new notice without a fresh scrape (extrapolating next year)', () => {
        expect(tool.isUpToDate(entries, cutoff, notice2028)).toBe(false);
        const update = tool.applyUpdate(entries, future, notice2028, null);
        const by = new Map<number, { awi: number }>(
            update.entries.map((e: { year: number; awi: number }) => [e.year, e]),
        );
        expect(update.cutoff).toBe(2026);
        expect(by.get(2026)).toMatchObject({ awi: awi2026 });
        expect(by.get(2027)).toMatchObject({ cola: 2.6 });
        expect(by.get(2028)).toMatchObject({ taxMax: 201000 });
        expect(by.get(2028)!.awi).toBeGreaterThan(by.get(2027)!.awi);
        expect(update.scrapeIsCurrent).toBe(false);
        expect(update.notes.join(' ')).toMatch(/created 2028 entry/);
        expect(tool.isUpToDate(update.entries, update.cutoff, notice2028)).toBe(true);
        // previous entries are untouched
        expect(update.entries.filter((e: { year: number }) => e.year < 2026)).toEqual(
            entries.filter((e: { year: number }) => e.year < 2026),
        );
    });

    it('takes projections from a scrape that reflects the notice', () => {
        const scrape = [
            {
                scrapedDate: '2027-11-15',
                testResults: {
                    commentData: [
                        { year: 2026, awi: awi2026, cola: 3.6 },
                        { year: 2027, awi: 79500.5, cola: 2.6 },
                        { year: 2028, awi: 82700.25, cola: 2.4 },
                        { year: 2029, awi: 86000, cola: 2.4 },
                    ],
                },
            },
        ];
        const update = tool.applyUpdate(entries, future, notice2028, scrape);
        const by = new Map<number, { awi: number }>(
            update.entries.map((e: { year: number; awi: number }) => [e.year, e]),
        );
        expect(update.scrapeIsCurrent).toBe(true);
        expect(by.get(2027)).toMatchObject({ awi: 79500.5, cola: 2.6 });
        expect(by.get(2028)).toMatchObject({ awi: 82700.25, cola: 2.4, taxMax: 201000 });
        expect(update.future).toEqual([
            { year: 2027, awi: 79500.5 },
            { year: 2028, awi: 82700.25 },
            { year: 2029, awi: 86000 },
        ]);
    });
});
