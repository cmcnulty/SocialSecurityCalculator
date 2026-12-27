// SSA rounds amounts down to ten cents, and the benefit then down to a dollar. One that is already a multiple of those
// stays as it is, even where floating point has it a hair lower. The amounts are worked out by hand.
import { describe, expect, it } from 'vitest';
import { calc, calculatePIA } from '../src/index.js';

// Born June 15, with the same earnings every year from 1990 until the year before turning 62. As of that year there is
// no cost-of-living increase yet.
function estimate(birthYear: number, earnings: number, start: Date, asOfYear = birthYear + 62) {
    const record = Array.from({ length: birthYear + 62 - 1990 }, (_, i) => ({ year: 1990 + i, earnings }));
    return calc(new Date(birthYear, 5, 15), start, record, new Date(asOfYear, 7, 15));
}

describe('Rounding down', () => {
    it('keeps a PIA that is a multiple of ten cents', () => {
        // 0.9 * 1,226 + 0.32 * (7,391 - 1,226) + 0.15 * (8,555 - 7,391) = 3,250.80
        expect(calculatePIA(8555, 2023)).toBe(3250.8);
        expect(calculatePIA(8235, 2023)).toBe(3202.8);
        expect(calculatePIA(8179, 2023)).toBe(3194.4);
        // With an AIME one dollar lower or higher, 3,250.65 and 3,250.95 are still rounded down
        expect(calculatePIA(8554, 2023)).toBe(3250.6);
        expect(calculatePIA(8556, 2023)).toBe(3250.9);
    });

    it('keeps a family maximum that is a multiple of ten cents', () => {
        // The PIA is below the first bend point: 1.5 * 736.80 = 1,105.20
        const { PIA, SurvivorBenefits } = estimate(1945, 20000, new Date(2007, 7, 1));
        expect(PIA).toBe(736.8);
        expect(SurvivorBenefits.familyMaximum).toBe(1105.2);
    });

    it('keeps a cost-of-living increase that comes to a multiple of ten cents', () => {
        // The 2.5% for 2024 on a family maximum: 4,164.00 * 1.025 = 4,268.10
        const start = new Date(2024, 7, 1);
        expect(estimate(1962, 33500, start).SurvivorBenefits.familyMaximum).toBe(4164);
        expect(estimate(1962, 33500, start, 2025).SurvivorBenefits.familyMaximum).toBe(4268.1);
    });

    it('keeps a reduced benefit that is a whole dollar', () => {
        // PIA: 0.9 * 1,226 + 0.32 * 6,165 + 0.15 * 1,892 = 3,360.00, unreduced from June 2030
        expect(estimate(1963, 61500, new Date(2030, 5, 1)).NormalMonthlyBenefit).toBe(3360);
        // 30 months early: 30 * 5/9 of 1%, which is a sixth, less
        expect(estimate(1963, 61500, new Date(2027, 11, 1)).NormalMonthlyBenefit).toBe(2800);
        // 58 months early: 36 * 5/9 of 1% and 22 * 5/12 of 1%, together 7/24, less
        expect(estimate(1963, 61500, new Date(2025, 7, 1)).NormalMonthlyBenefit).toBe(2380);
    });

    it('keeps a delayed benefit that is a whole dollar', () => {
        // PIA 2,962.50, unreduced from June 2027. 34 months late: 34 * 2/3 of 1%, which is 671.50, more
        expect(estimate(1960, 80500, new Date(2027, 5, 1)).PIA).toBe(2962.5);
        expect(estimate(1960, 80500, new Date(2030, 3, 1)).NormalMonthlyBenefit).toBe(3634);
    });
});
