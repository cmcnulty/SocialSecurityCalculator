// Guards against shipping stale SSA parameters. These tests use the real clock on purpose:
// they start failing in December if next year's figures (published by SSA each October in the
// "Cost-of-Living Increase and Other Determinations" notice) haven't been added yet.
// Fix with: npm run test:scrape && npm run update:wageIndex
import { describe, expect, it } from 'vitest';
import { wageIndex } from '../src/wage-index.js';
import { WAGE_INDEX_CUTOFF } from '../src/constants.js';
import { getEstimatedEarnings } from '../src/estimatedEarnings/index.js';

const now = new Date();
const currentYear = now.getFullYear();
// By December, SSA has announced next year's parameters (mid-October) and published them in the
// Federal Register (late October / early November).
const nextYearRequired = now.getMonth() === 11;
const requiredThroughYear = nextYearRequired ? currentYear + 1 : currentYear;
const hint = 'run `npm run test:scrape && npm run update:wageIndex`';

describe('wage index freshness', () => {
    it(`has tax max and AWI entries through ${requiredThroughYear}`, () => {
        for (let year = currentYear; year <= requiredThroughYear; year++) {
            const entry = wageIndex.find((w) => w.year === year);
            if (!entry) {
                throw new Error(`No wage index entry for ${year}; ${hint}`);
            }
            expect(entry!.taxMax).toBeGreaterThan(0);
            expect(entry!.awi).toBeGreaterThan(0);
        }
    });

    it(`uses the latest final AWI year (WAGE_INDEX_CUTOFF >= ${requiredThroughYear - 2})`, () => {
        if (WAGE_INDEX_CUTOFF < requiredThroughYear - 2) {
            throw new Error(
                `WAGE_INDEX_CUTOFF is ${WAGE_INDEX_CUTOFF} but the ${requiredThroughYear - 2} AWI should be final; ${hint}`,
            );
        }
    });

    it('can estimate earnings for the current year and the next', () => {
        const birthDate = new Date(currentYear - 40, 0, 15);
        const benefitsStart = new Date(currentYear + 27, 0, 15);
        expect(() => getEstimatedEarnings(birthDate, 60000, benefitsStart, { asOf: now })).not.toThrow();
        if (nextYearRequired) {
            expect(() =>
                getEstimatedEarnings(birthDate, 60000, benefitsStart, { asOf: new Date(currentYear + 1, 0, 2) }),
            ).not.toThrow();
        }
    });

    it('has a contiguous wage index with no duplicate years', () => {
        const years = wageIndex.map((w) => w.year);
        expect(years).toEqual(Array.from({ length: years.length }, (_, i) => years[0] + i));
    });
});
