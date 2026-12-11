// Each case is checked against the SSA Quick Calculator's results for it (npm run test:scrape). To run one case,
// filter by its name: npx vitest run -t "Abraham"
import { describe, expect, it } from 'vitest';
import { calc } from '../src/index.js';
import { default as testData } from './data/inputData.results.json' with { type: 'json' };
import { getEstimatedEarnings } from '../src/estimatedEarnings/index.js';

function asOfDate(scrapedDate: string): Date {
    return new Date(`${scrapedDate}T12:00:00`);
}

describe('Test calc', function () {
    for (const { testInput, testResults, scrapedDate } of testData) {
        const earnings = testResults.commentData.map((row) => ({
            year: row.year,
            earnings: row.earnings,
        }));
        // The SSA results are "as of" the scrape date: it is the asOf date for every calculation
        // and the disability/death date for disability/survivor estimates. Parse it as local
        // noon so the calendar date doesn't shift with the time zone.
        const testDate = asOfDate(scrapedDate);
        const testYear = testDate.getFullYear();

        const birthDate = new Date(testInput.birthDate);
        const retirementDate = new Date(testInput.retirementDate);
        // if retirementDate is not a valid date, default it to January 1 of the scrape year
        if (isNaN(retirementDate.getTime())) {
            retirementDate.setFullYear(testYear, 0, 1);
        }

        it(`Test retirement: ${testInput.testName}`, async () => {
            const result = await calc(birthDate, retirementDate, earnings, testDate);
            expect(result).toBeDefined();
            expect(result).toHaveProperty('NormalMonthlyBenefit');

            // strip dollar signs, commas, etc from expected result
            const expectedResult = parseInt(testResults.totalResult.toString().replace(/[^0-9.-]/g, ''), 10);
            expect(result.NormalMonthlyBenefit).toEqual(expectedResult);
        });

        it(`Test Disability: ${testInput.testName}`, async () => {
            const disabilityDate = testDate;
            const disabilityEarnings = earnings.filter((row) => row.year < testYear);
            const disabilityCalc = calc(birthDate, disabilityDate, disabilityEarnings, testDate);
            expect(disabilityCalc.DisabilityEarnings).toEqual(
                parseInt((testResults.survivorBenefits.disability || '0').toString().replace(/[^0-9.-]/g, ''), 10),
            );
        });

        it(`Test survivor earnings for ${testInput.testName}`, async () => {
            // SSA's survivor estimate assumes death "today" and counts earnings in the year of
            // death: the (uncapped) current earnings prorated by completed months (e.g. 11/12 in
            // December). calc caps it at that year's taxable maximum.
            const survivorDate = testDate;
            const completedMonths = testDate.getMonth();
            const currentYearRow = testResults.commentData.find((row) => row.year === testYear);
            const survivorEarnings = earnings
                .filter((row) => row.year <= testYear)
                .map((row) =>
                    row.year === testYear && currentYearRow
                        ? {
                              ...row,
                              earnings: (testInput.earnings * completedMonths) / 12,
                          }
                        : row,
                )
                .filter((row) => !(row.year === testYear && (testInput.currentlyRetired || row.earnings <= 0)));

            const survivorCalc = calc(birthDate, survivorDate, survivorEarnings, testDate);
            expect(survivorCalc.SurvivorBenefits.survivingChild).toEqual(
                parseInt((testResults.survivorBenefits.survivingChild || '0').toString().replace(/[^0-9.-]/g, ''), 10),
            );
            expect(survivorCalc.SurvivorBenefits.familyMaximum).toEqual(
                parseFloat((testResults.survivorBenefits.familyMaximum || '0').toString().replace(/[^0-9.-]/g, '')),
            );
            expect(survivorCalc.SurvivorBenefits.careGivingSpouse).toEqual(
                parseInt(
                    (testResults.survivorBenefits.careGivingSpouse || '0').toString().replace(/[^0-9.-]/g, ''),
                    10,
                ),
            );
            expect(survivorCalc.SurvivorBenefits.normalRetirementSpouse).toEqual(
                parseInt(
                    (testResults.survivorBenefits.normalRetirementSpouse || '0').toString().replace(/[^0-9.-]/g, ''),
                    10,
                ),
            );
        });
    }
});

// The Quick Calculator's own inputs: the dates are "as of" the scrape date, and a blank retirement date means
// January 1 of that year
function quickCalculatorInputs({ testInput, scrapedDate }: (typeof testData)[number]) {
    const asOf = asOfDate(scrapedDate);
    const benefitsStart = new Date(testInput.retirementDate);
    if (isNaN(benefitsStart.getTime())) {
        benefitsStart.setFullYear(asOf.getFullYear(), 0, 1);
    }
    return {
        birthDate: new Date(testInput.birthDate),
        benefitsStart,
        options: { lastYear: testInput.currentlyRetired ? (testInput.lastYear ?? undefined) : undefined, asOf },
    };
}

describe("The Quick Calculator's earnings record", function () {
    for (const entry of testData) {
        it(`Test ${entry.testInput.testName}`, () => {
            const { birthDate, benefitsStart, options } = quickCalculatorInputs(entry);
            const expected = entry.testResults.commentData
                .filter((row) => row.earnings > 0)
                .map((row) => ({ year: row.year, earnings: row.earnings }));
            expect(getEstimatedEarnings(birthDate, entry.testInput.earnings, benefitsStart, options)).toEqual(expected);
        });
    }
});

// The whole calculation from the Quick Calculator's inputs alone, as a caller makes it
describe("From the Quick Calculator's inputs", function () {
    for (const entry of testData) {
        it(`Test retirement: ${entry.testInput.testName}`, () => {
            const { birthDate, benefitsStart, options } = quickCalculatorInputs(entry);
            const earnings = getEstimatedEarnings(birthDate, entry.testInput.earnings, benefitsStart, options);
            const result = calc(birthDate, benefitsStart, earnings, options.asOf);
            const expectedResult = parseInt(entry.testResults.totalResult.toString().replace(/[^0-9.-]/g, ''), 10);
            expect(result.NormalMonthlyBenefit).toEqual(expectedResult);
        });
    }
});
