import type { BenefitCalculationResult, RetirementDates, WageIndex, Earnings } from './model.js';
import { wageIndex } from './wage-index.js';
import {
    EARLY_RETIREMENT_AGE,
    WAGE_INDEX_CUTOFF,
    MAX_RETIREMENT_AGE,
    MAX_DROP_OUT_YEARS,
    DROP_OUT_YEARS_DIVISOR,
    BEND_POINT_DIVISOR,
    FIRST_BEND_POINT_MULTIPLIER,
    SECOND_BEND_POINT_MULTIPLIER,
    PIA_PERCENTAGES,
    EARLY_RETIREMENT_REDUCTION,
    ELAPSED_YEARS_START_AGE,
    LOOKBACK_YEARS,
    CHILD_SURVIVOR_BENEFIT_PERCENTAGE,
    FAM_MAX_BASES,
    DISABILITY_LAST_EARNINGS_YEARS_THRESHOLD,
} from './constants.js';

// Core calculation context that holds common data
interface CalculationContext {
    birthday: Date;
    retirementDate: Date;
    earnings: Earnings;
    dates: RetirementDates;
    yearAge60: number;
    // Earnings-indexing year for disability/survivor computations: eligibility is the earlier of
    // the year the worker attains 62 and the year of the event (disability/death), and earnings
    // are indexed to the AWI two years before eligibility. Bend points still come from yearAge60
    // (capped at WAGE_INDEX_CUTOFF), matching the SSA Quick Calculator's "today's dollars" output.
    eventIndexYear: number;
    /** Elapsed years: the years after the worker attains 21, up to the year before the event or attaining 62 */
    totalYears: number;
}

export type { BenefitCalculationResult, RetirementDates, WageIndex, Earnings };

/**
 * Main entry point.
 * @param asOf The date the estimate is made "as of" (defaults to now). It determines which
 *   cost-of-living adjustments have taken effect, so results are reproducible for a fixed asOf.
 */
export function calc(
    birthday: Date,
    retirementDate: Date,
    earnings: Earnings,
    asOf: Date = new Date(),
): BenefitCalculationResult {
    validateAsOf(asOf);
    const retirementCalc = calcRetirement(birthday, retirementDate, earnings, asOf);
    const survivorCalc = calcSurvivor(birthday, retirementDate, earnings, asOf);

    retirementCalc.SurvivorBenefits = survivorCalc;
    return retirementCalc as BenefitCalculationResult;
}

// Benefit calculation pipeline
interface BenefitCalculation {
    aime: number;
    pia: number;
    colaAdjustedPIA: number;
}

// Core retirement calculation
export function calcRetirement(
    birthday: Date,
    retirementDate: Date,
    earnings: Earnings,
    asOf: Date = new Date(),
): Partial<BenefitCalculationResult> {
    validateAsOf(asOf);
    const context = createCalculationContext(birthday, retirementDate, earnings, asOf);

    const regularBenefit = calculateBenefitPipeline(
        context.earnings,
        context.yearAge60,
        context.yearAge60,
        getLookbackYears(context.totalYears),
        asOf,
    );
    const disabilityBenefit = calculateBenefitPipeline(
        context.earnings,
        context.eventIndexYear,
        context.yearAge60,
        getLookbackYearsDisability(context.totalYears),
        asOf,
    );

    const monthlyBenefit = retirementDateAdjustedPayment(context.dates, regularBenefit.colaAdjustedPIA);

    // Apply disability 5-year rule: if disability date is more than 5 years after last earnings year, benefit is zero
    let disabilityPIAFloored = 0;
    if (
        context.retirementDate <= context.dates.fullRetirement &&
        !isDisabilityDateBeyondFiveYearRule(retirementDate, context.earnings)
    ) {
        disabilityPIAFloored = Math.floor(disabilityBenefit.colaAdjustedPIA);
    }

    return {
        AIME: regularBenefit.aime,
        PIA: regularBenefit.pia,
        NormalMonthlyBenefit: monthlyBenefit,
        DisabilityEarnings: disabilityPIAFloored,
    };
}

// Reusable benefit calculation pipeline
function calculateBenefitPipeline(
    earnings: Earnings,
    earningsIndexYear: number,
    yearAge60: number,
    lookbackYears: number,
    asOf: Date,
): BenefitCalculation {
    const aime = calculateAIME(earnings, lookbackYears, earningsIndexYear);
    const pia = calculatePIA(aime, yearAge60);
    const colaAdjustedPIA = calculateCOLAAdjustments(pia, yearAge60 + 2, asOf);

    return { aime, pia, colaAdjustedPIA };
}

// Survivor benefits calculation
function calcSurvivor(birthday: Date, retirementDate: Date, earnings: Earnings, asOf: Date) {
    const context = createCalculationContext(birthday, retirementDate, earnings, asOf);
    const benefit = calculateBenefitPipeline(
        context.earnings,
        context.eventIndexYear,
        context.yearAge60,
        getLookbackYears(context.totalYears),
        asOf,
    );
    const survivorPIA = Math.floor(benefit.colaAdjustedPIA * CHILD_SURVIVOR_BENEFIT_PERCENTAGE);
    const effectiveYear = Math.min(context.yearAge60, WAGE_INDEX_CUTOFF);
    const wageIndexEntry = getWageIndexEntry(effectiveYear);
    const wageIndexLastYear = wageIndexEntry.awi;
    const familyMax = calculateFamilyMaximum(benefit.pia, getFamilyMaxBendPoints(wageIndexLastYear));
    const colaAdjustedFamMax = calculateCOLAAdjustments(familyMax, context.yearAge60 + 2, asOf);

    return {
        survivingChild: survivorPIA,
        careGivingSpouse: survivorPIA,
        normalRetirementSpouse: Math.floor(benefit.colaAdjustedPIA),
        familyMaximum: colaAdjustedFamMax,
    };
}

// Create shared calculation context to avoid duplication
function createCalculationContext(
    birthday: Date,
    retirementDate: Date,
    earnings: Earnings,
    asOf: Date,
): CalculationContext {
    validateInputs(birthday, retirementDate, earnings);
    const dates = calculateRetirementDates(birthday, retirementDate);
    // SSA attains an age the day before the birthday (English common law), so a Jan 1
    // birthday attains 60 in the prior calendar year.
    const yearAge60 = dates.eclBirthDate.getFullYear() + 60;
    const eventIndexYear = Math.min(yearAge60, retirementDate.getFullYear() - 2);
    // Elapsed years are whole calendar years, counted from the year after the worker attains 21 to the year before
    // the event (disability, death or retirement) or the year they attain 62, whichever is earlier
    const birthYear = dates.eclBirthDate.getFullYear();
    const yearAttains21 = birthYear + ELAPSED_YEARS_START_AGE - 1;
    const elapsedYears = Math.min(birthYear + EARLY_RETIREMENT_AGE, retirementDate.getFullYear()) - yearAttains21 - 1;
    const totalYears = Math.min(LOOKBACK_YEARS, elapsedYears);

    return {
        birthday,
        retirementDate,
        earnings: capAtTaxableMaximum(earnings, asOf),
        dates,
        yearAge60,
        eventIndexYear,
        totalYears,
    };
}

/**
 * Counts each year's earnings only up to that year's taxable maximum, as SSA does. Years after asOf's are in today's
 * dollars, so like the SSA Quick Calculator they're limited to this year's maximum, even where a later one is known.
 */
function capAtTaxableMaximum(earnings: Earnings, asOf: Date): Earnings {
    const thisYear = asOf.getFullYear();
    const known = wageIndex.filter((entry) => entry.year <= thisYear);
    const thisYearsMaximum = (known.length > 0 ? known[known.length - 1] : wageIndex[0]).taxMax;
    return earnings.map((row) => {
        const maximum =
            row.year > thisYear ? thisYearsMaximum : wageIndex.find((entry) => entry.year === row.year)?.taxMax;
        return maximum === undefined ? row : { ...row, earnings: Math.min(row.earnings, maximum) };
    });
}

// Extracted validation logic
function validateInputs(birthday: Date, retirementDate: Date, earnings: Earnings): void {
    if (!birthday || !retirementDate) {
        throw new Error('Birthday and retirement date are required');
    }

    if (!earnings || earnings.length === 0) {
        throw new Error('Earnings history cannot be empty');
    }

    if (retirementDate < birthday) {
        throw new Error('Retirement date cannot be before birthday');
    }
}

// Retirement date calculations
function calculateRetirementDates(birthday: Date, retirementDate: Date): RetirementDates {
    const eclBirthDate = getEnglishCommonLawDate(birthday);
    const earliestRetirement = getDateAttained(eclBirthDate, EARLY_RETIREMENT_AGE * 12);
    const fullRetirement = getDateAttained(eclBirthDate, getFullRetirementMonths(eclBirthDate));
    const maxRetirement = getDateAttained(eclBirthDate, MAX_RETIREMENT_AGE * 12);

    const adjusted = retirementDate > maxRetirement ? maxRetirement : retirementDate;

    return {
        earliestRetirement,
        fullRetirement,
        maxRetirement,
        adjusted,
        eclBirthDate,
        retirementDate,
    };
}

// Benefit amount calculations
function retirementDateAdjustedPayment(dates: RetirementDates, colaAdjustedPIA: number): number {
    const earlyRetireMonths = monthsDifference(dates.adjusted, dates.fullRetirement);
    let adjustedBenefits = colaAdjustedPIA;

    if (dates.retirementDate < dates.earliestRetirement) {
        adjustedBenefits = 0;
    } else if (earlyRetireMonths < 0) {
        adjustedBenefits = calculateEarlyRetirementReduction(colaAdjustedPIA, Math.abs(earlyRetireMonths));
    } else if (earlyRetireMonths > 0) {
        adjustedBenefits = calculateDelayedRetirementIncrease(dates.eclBirthDate, colaAdjustedPIA, earlyRetireMonths);
    }

    // Like SSA, down to ten cents and then to a dollar
    return Math.floor(roundToFloorTenCents(adjustedBenefits));
}

// COLA adjustments: the COLA for year Y (effective December Y, first paid in January Y+1)
// applies only once asOf is in Y+1 or later.
function calculateCOLAAdjustments(PIA: number, startYear: number, asOf: Date): number {
    const currentYear = asOf.getFullYear();
    const colaRates = wageIndex
        .filter((wage) => wage.year >= startYear && wage.year < currentYear)
        .map((wage) => wage.cola);

    return colaRates.reduce((adjustedAmount, rate) => {
        const multiplier = 1 + rate / 100;
        return roundToFloorTenCents(adjustedAmount * multiplier);
    }, PIA);
}

// PIA calculation
export function calculatePIA(AIME: number, baseYear?: number): number {
    const effectiveYear = baseYear ? Math.min(baseYear, WAGE_INDEX_CUTOFF) : WAGE_INDEX_CUTOFF;
    const wageIndexEntry = getWageIndexEntry(effectiveYear);
    const wageIndexLastYear = wageIndexEntry.awi;

    // Calculate bend points (rounded to nearest dollar per SSA rules)
    const firstBendPoint = Math.round((FIRST_BEND_POINT_MULTIPLIER * wageIndexLastYear) / BEND_POINT_DIVISOR);
    const secondBendPoint = Math.round((SECOND_BEND_POINT_MULTIPLIER * wageIndexLastYear) / BEND_POINT_DIVISOR);

    let monthlyBenefit: number;

    if (AIME <= firstBendPoint) {
        monthlyBenefit = PIA_PERCENTAGES.FIRST_BRACKET * AIME;
    } else if (AIME <= secondBendPoint) {
        monthlyBenefit =
            PIA_PERCENTAGES.FIRST_BRACKET * firstBendPoint + PIA_PERCENTAGES.SECOND_BRACKET * (AIME - firstBendPoint);
    } else {
        monthlyBenefit =
            PIA_PERCENTAGES.FIRST_BRACKET * firstBendPoint +
            PIA_PERCENTAGES.SECOND_BRACKET * (secondBendPoint - firstBendPoint) +
            PIA_PERCENTAGES.THIRD_BRACKET * (AIME - secondBendPoint);
    }

    return roundToFloorTenCents(monthlyBenefit);
}

// AIME calculation
export function calculateAIME(earnings: Earnings, lookbackYears: number, baseYear?: number): number {
    if (!earnings || earnings.length === 0) {
        return 0;
    }
    const effectiveYear = baseYear ? Math.min(baseYear, WAGE_INDEX_CUTOFF) : WAGE_INDEX_CUTOFF;
    const wageIndexEntry = getWageIndexEntry(effectiveYear);
    const wageIndexLastYear = wageIndexEntry.awi;
    const futureYearsFactor = 1;

    // Calculate wage index factors
    const wageIndexFactors = wageIndex.reduce(
        (acc, { year, awi }) => {
            acc[year] = 1 + Math.max(0, wageIndexLastYear - awi) / awi;
            return acc;
        },
        {} as Record<number, number>,
    );

    // Adjust earnings according to wage index factor
    const adjustedEarnings = earnings.reduce(
        (acc, { year, earnings }) => {
            acc[year] = earnings * (wageIndexFactors[year] || futureYearsFactor);
            return acc;
        },
        {} as Record<number, number>,
    );

    // Get top years of earnings based on lookback period
    const topYearsEarningsArr = Object.values(adjustedEarnings)
        .sort((a, b) => b - a)
        .slice(0, lookbackYears);

    const totalEarnings = topYearsEarningsArr.reduce((sum, earnings) => sum + earnings, 0);

    // Calculate AIME (rounded down to next lower dollar)
    return Math.floor(totalEarnings / (12 * lookbackYears));
}

// Lookback year calculations
function getLookbackYears(elapsedYears: number): number {
    const minComputationYears = 2;
    const adjustedLookbackYears = Math.floor(elapsedYears) - 5;
    return Math.max(minComputationYears, adjustedLookbackYears);
}

function getLookbackYearsDisability(elapsedYears: number): number {
    const minComputationYears = 2;
    const wholeElapsedYears = Math.floor(elapsedYears);
    const dropOutYears = Math.min(Math.floor(wholeElapsedYears / DROP_OUT_YEARS_DIVISOR), MAX_DROP_OUT_YEARS);
    const adjustedLookbackYears = wholeElapsedYears - dropOutYears;
    return Math.max(minComputationYears, adjustedLookbackYears);
}

// Early retirement reduction
function calculateEarlyRetirementReduction(amount: number, months: number): number {
    if (months <= 0) return amount;

    let reduction: number;

    if (months <= EARLY_RETIREMENT_REDUCTION.FIRST_MONTHS) {
        reduction = months * EARLY_RETIREMENT_REDUCTION.FIRST_MONTHS_RATE;
    } else {
        reduction =
            EARLY_RETIREMENT_REDUCTION.FIRST_MONTHS * EARLY_RETIREMENT_REDUCTION.FIRST_MONTHS_RATE +
            (months - EARLY_RETIREMENT_REDUCTION.FIRST_MONTHS) * EARLY_RETIREMENT_REDUCTION.ADDITIONAL_MONTHS_RATE;
    }

    return amount * (1 - reduction);
}

// Delayed retirement increase
function calculateDelayedRetirementIncrease(birthday: Date, initialAmount: number, numberOfMonths: number): number {
    if (numberOfMonths <= 0) return initialAmount;

    const birthYear = birthday.getFullYear();
    const monthlyRate = getDelayedRetirementRate(birthYear);
    const totalIncrease = monthlyRate * numberOfMonths;

    return initialAmount * (1 + totalIncrease);
}

// Delayed retirement rate lookup
function getDelayedRetirementRate(birthYear: number): number {
    if (birthYear < 1933) {
        throw new Error(`Invalid birth year for delayed retirement: ${birthYear}`);
    }

    if (birthYear <= 1934) return 11 / 24 / 100; // 11/24 of 1%
    if (birthYear <= 1936) return 0.005; // 1/2 of 1%
    if (birthYear <= 1938) return 13 / 24 / 100; // 13/24 of 1%
    if (birthYear <= 1940) return 7 / 12 / 100; // 7/12 of 1%
    if (birthYear <= 1942) return 5 / 8 / 100; // 5/8 of 1%
    return 2 / 3 / 100; // 2/3 of 1%
}

// Full retirement age calculation
function getFullRetirementMonths(commonLawBirthDate: Date): number {
    const year = commonLawBirthDate.getFullYear();

    if (year <= 1937) {
        return 65 * 12;
    } else if (year <= 1942) {
        return (year - 1937) * 2 + 65 * 12;
    } else if (year <= 1954) {
        return 66 * 12;
    } else if (year <= 1959) {
        return (year - 1954) * 2 + 66 * 12;
    } else if (year >= 1960) {
        return 67 * 12;
    } else {
        throw new Error(`Invalid birth year: ${year}`);
    }
}

/** Compute Family-Max bend points for an eligibility year given AWI_{year-2}. */
function getFamilyMaxBendPoints(baseYear: number): [number, number, number] {
    const [f1, f2, f3] = FAM_MAX_BASES.map((b) => Math.round((b * baseYear) / BEND_POINT_DIVISOR));
    return [f1, f2, f3];
}

/** Apply the family-maximum formula to a PIA using already-computed bend points. */
function calculateFamilyMaximum(pia: number, [bp1, bp2, bp3]: [number, number, number]): number {
    let max = 0;
    max += 1.5 * Math.min(pia, bp1);
    if (pia > bp1) max += 2.72 * (Math.min(pia, bp2) - bp1);
    if (pia > bp2) max += 1.34 * (Math.min(pia, bp3) - bp2);
    if (pia > bp3) max += 1.75 * (pia - bp3);
    // SSA: round total down to next lower $0.10
    return roundToFloorTenCents(max);
}

// Check if disability date violates the 5-year rule
function isDisabilityDateBeyondFiveYearRule(disabilityDate: Date, earnings: Earnings): boolean {
    if (!earnings || earnings.length === 0) {
        return true; // No earnings means no disability benefit
    }

    // Find the last year with non-zero earnings
    const earningsWithValue = earnings.filter((e) => e.earnings > 0);
    if (earningsWithValue.length === 0) {
        return true; // No non-zero earnings means no disability benefit
    }

    const lastEarningsYear = Math.max(...earningsWithValue.map((e) => e.year));

    // Last day of the last earnings year
    const lastDayOfLastEarningsYear = new Date(lastEarningsYear, 11, 31); // December 31st

    // Add exactly 5 years to the last day of last earnings year
    const fiveYearsLater = new Date(lastDayOfLastEarningsYear);
    fiveYearsLater.setFullYear(fiveYearsLater.getFullYear() + DISABILITY_LAST_EARNINGS_YEARS_THRESHOLD);

    // Disability date must be after the 5-year threshold
    return disabilityDate > fiveYearsLater;
}

// Utility functions
export function getEnglishCommonLawDate(date: Date): Date {
    const eclDate = new Date(date);
    eclDate.setDate(eclDate.getDate() - 1);
    return eclDate;
}

/**
 * The date an age, given in months, is attained. If the month has no such day it's the last day of the month: 66 years
 * and 10 months after April 30, 1959 is February 28, 2026 (a Date built from those parts would roll over to March 2).
 */
function getDateAttained(eclBirthDate: Date, ageInMonths: number): Date {
    const year = eclBirthDate.getFullYear();
    const month = eclBirthDate.getMonth() + ageInMonths;
    const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(eclBirthDate.getDate(), lastDayOfMonth));
}

function monthsDifference(date1: Date, date2: Date): number {
    const months1 = date1.getFullYear() * 12 + date1.getMonth();
    const months2 = date2.getFullYear() * 12 + date2.getMonth();
    return months1 - months2;
}

/**
 * Rounds down to a multiple of ten cents. An exact multiple can come out a hair lower in floating point (3,250.80 as
 * 3250.7999999999997): the tolerance keeps it, and is too small to round up an amount that really is lower.
 */
function roundToFloorTenCents(amount: number): number {
    return Math.floor(amount * 10 + 1e-6) / 10;
}

function validateAsOf(asOf: Date): void {
    if (!(asOf instanceof Date) || isNaN(asOf.getTime())) {
        throw new Error('asOf must be a valid Date');
    }
}

function getWageIndexEntry(effectiveYear: number): WageIndex {
    const wageIndexEntry = wageIndex.find((val) => val.year === effectiveYear);
    if (!wageIndexEntry) {
        throw new Error(`No wage index data found for year ${effectiveYear}`);
    }
    return wageIndexEntry;
}
