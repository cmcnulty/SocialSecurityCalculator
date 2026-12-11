import type { Earnings } from '../model.js';
import { wageIndex } from '../wage-index.js';
import { getEnglishCommonLawDate } from '../index.js';
const YOUTH_FACTOR = 8;
const YOUTH_FACTOR_AGE = 21;
const WORK_START_AGE = 18;

/**
 * Estimates a past earnings history from a single (current or last) wage, scaling backwards
 * by the national average wage index the way the SSA Quick Calculator does.
 * @param lastYearWorked Last year with earnings (defaults to the asOf year)
 * @param asOf The date the estimate is made "as of" (defaults to now); its year is the current year
 */
export function getEstimatedEarnings(
    birthDate: Date,
    lastWage: number,
    lastYearWorked?: number,
    earningGrowthRate: number = 0,
    asOf: Date = new Date(),
) {
    if (!(asOf instanceof Date) || isNaN(asOf.getTime())) {
        throw new Error('asOf must be a valid Date');
    }
    const currentYear = asOf.getFullYear();
    const lastYear = lastYearWorked ?? currentYear;
    const birthDateMinusOneDay = getEnglishCommonLawDate(birthDate);
    const age = currentYear - birthDateMinusOneDay.getFullYear();
    if (lastYear > currentYear) {
        throw new Error('Last year worked cannot be in the future');
    }
    const workStartYear = currentYear - age + WORK_START_AGE;
    const yearTurned22 = currentYear - age + YOUTH_FACTOR_AGE;

    const wageResults: Earnings = [];
    for (let i = lastYear; i >= workStartYear; i--) {
        const year = i;
        const nextYear = i + 1;
        // one-time age adjustment for youth
        const youthAdjustment = i === yearTurned22 ? YOUTH_FACTOR : 1;

        wageResults.push({
            year,
            earnings:
                i === lastYear
                    ? lastWage
                    : ((wageResults.find((entry) => entry.year === nextYear)?.earnings as number) *
                          getReductionFactor(i, currentYear)) /
                      (1 + earningGrowthRate) /
                      youthAdjustment,
        });
    }

    // Cap wages at taxable maximum
    wageResults.forEach((result) => {
        result.earnings = Math.min(result.earnings, getWageIndexEntry(result.year).taxMax);
    });

    return wageResults;
}

function getReductionFactor(year: number, currentYear: number): number {
    if (year === currentYear) {
        return 1;
    }
    return getWageIndexEntry(year).awi / getWageIndexEntry(year + 1).awi;
}

function getWageIndexEntry(year: number) {
    const entry = wageIndex.find((e) => e.year === year);
    if (!entry) {
        throw new Error(`No wage index data for ${year}; the wage index needs updating (see tools/updateWageIndex.js)`);
    }
    return entry;
}
