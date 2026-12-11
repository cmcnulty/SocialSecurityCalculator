import { describe, expect, it } from 'vitest';
import { calc } from '../src/index.js';
import { getEstimatedEarnings } from '../src/estimatedEarnings/index.js';
import { wageIndex } from '../src/wage-index.js';

// Born 1960: eligible (age 62) in 2022, so COLAs from 2022 onward apply once they take effect.
const birthDate = new Date(1960, 5, 15);
const retirementDate = new Date(2027, 5, 15);
const asOf2026 = new Date(2026, 11, 8);
const asOf2027 = new Date(2027, 5, 1);
const earnings = getEstimatedEarnings(birthDate, 60000, retirementDate, { lastYear: 2025, asOf: asOf2026 });

describe('asOf', () => {
    it('applies the COLA for year Y only once asOf reaches Y+1', () => {
        const cola2026 = wageIndex.find((w) => w.year === 2026)!.cola;
        const before = calc(birthDate, retirementDate, earnings, asOf2026);
        const after = calc(birthDate, retirementDate, earnings, asOf2027);
        expect(after.NormalMonthlyBenefit / before.NormalMonthlyBenefit).toBeCloseTo(1 + cola2026 / 100, 2);
        expect(after.PIA).toEqual(before.PIA); // the PIA itself is not COLA-adjusted
    });

    it('is reproducible for a fixed asOf', () => {
        const a = calc(birthDate, retirementDate, earnings, new Date(asOf2026));
        const b = calc(birthDate, retirementDate, earnings, new Date(asOf2026));
        expect(a).toEqual(b);
    });

    it('defaults to the current date', () => {
        expect(calc(birthDate, retirementDate, earnings)).toEqual(
            calc(birthDate, retirementDate, earnings, new Date()),
        );
    });

    it('rejects an invalid asOf', () => {
        expect(() => calc(birthDate, retirementDate, earnings, new Date('not a date'))).toThrow('asOf');
        expect(() => getEstimatedEarnings(birthDate, 60000, retirementDate, { asOf: new Date('not a date') })).toThrow(
            'asOf',
        );
    });

    it('uses the asOf year as the current year when estimating earnings', () => {
        const est2026 = getEstimatedEarnings(birthDate, 60000, retirementDate, { asOf: asOf2026 });
        const est2027 = getEstimatedEarnings(birthDate, 60000, retirementDate, { asOf: asOf2027 });
        expect(est2026.at(-1)).toEqual({ year: 2026, earnings: 60000 });
        expect(est2027.at(-1)).toEqual({ year: 2027, earnings: 60000 });
        expect(() =>
            getEstimatedEarnings(birthDate, 60000, retirementDate, { lastYear: 2027, asOf: asOf2026 }),
        ).toThrow('future');
    });
});
