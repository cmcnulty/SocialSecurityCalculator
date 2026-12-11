import type { Earnings } from '../model.js';
import { wageIndex } from '../wage-index.js';
import { getEnglishCommonLawDate } from '../index.js';
const YOUTH_FACTOR = 8;
const YOUTH_FACTOR_AGE = 21;
const WORK_START_AGE = 18;
/** The yearly earnings growth above the average wage index the SSA Quick Calculator assumes for past years */
const QUICK_CALCULATOR_GROWTH_RATE = 0.02;

export interface EstimatedEarningsOptions {
    /** The last year with earnings, if work has stopped; leave it out while still working */
    lastYear?: number;
    /** Yearly earnings growth above the average wage index, for estimating past years (default 2%, as SSA does) */
    earningGrowthRate?: number;
    /** The date the estimate is made "as of" (default now); its year is the current year */
    asOf?: Date;
}

/**
 * The earnings record the SSA Quick Calculator uses, from one year's earnings: past years estimated backwards by the
 * national average wage index, then, while still working, the same earnings each year until benefits start. Each year
 * is limited to its taxable maximum, and the years through this one are rounded to $100, as the Quick Calculator shows
 * them. Years after this one are in today's dollars, so they're limited to this year's maximum.
 * @param earnings This year's earnings, or the last year's if work has stopped
 * @param benefitsStart When benefits start: future earnings run through the year before
 */
export function getEstimatedEarnings(
    birthDate: Date,
    earnings: number,
    benefitsStart: Date,
    {
        lastYear: lastYearWorked,
        earningGrowthRate = QUICK_CALCULATOR_GROWTH_RATE,
        asOf = new Date(),
    }: EstimatedEarningsOptions = {},
): Earnings {
    if (!(asOf instanceof Date) || isNaN(asOf.getTime())) {
        throw new Error('asOf must be a valid Date');
    }
    if (!(benefitsStart instanceof Date) || isNaN(benefitsStart.getTime())) {
        throw new Error('benefitsStart must be a valid Date');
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

    // Past years, from the last one back: each is the next year's, scaled by the change in the average wage index
    const past: Earnings = [];
    let amount = earnings;
    for (let year = lastYear; year >= workStartYear; year--) {
        if (year < lastYear) {
            // one-time age adjustment for youth
            const youthAdjustment = year === yearTurned22 ? YOUTH_FACTOR : 1;
            amount = (amount * getReductionFactor(year, currentYear)) / (1 + earningGrowthRate) / youthAdjustment;
        }
        past.push({ year, earnings: amount });
    }

    // While still working, the same earnings each year until benefits start
    const future: Earnings = [];
    if (lastYearWorked === undefined) {
        for (let year = currentYear + 1; year < benefitsStart.getFullYear(); year++) {
            future.push({ year, earnings });
        }
    }

    // The Quick Calculator rounds the years through this one to $100, but keeps future earnings as given
    const thisYearsMaximum = getWageIndexEntry(currentYear).taxMax;
    return [
        ...past.reverse().map(({ year, earnings }) => ({
            year,
            earnings: Math.min(Math.round(Math.round(earnings) / 100) * 100, getWageIndexEntry(year).taxMax),
        })),
        ...future.map(({ year, earnings }) => ({ year, earnings: Math.min(earnings, thisYearsMaximum) })),
    ];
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
