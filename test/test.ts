import { calc } from '../src/index.js';
import { default as testData } from './data/inputData.results.json' with { type: 'json' };
import { getEstimatedEarnings } from '../src/estimatedEarnings/index.js';
import minimist from 'minimist';

interface CommandLineArgs {
    name: string;
}

function getTestParams(): { name: string[] | undefined } {
    const args = minimist(process.argv.slice(2)) as unknown as CommandLineArgs;
    const { name } = { ...args } as { name: string | string[] };
    const nameArr: string[] | undefined = Array.isArray(name) ? name : name ? [name] : undefined;
    return { name: nameArr };
}

function asOfDate(scrapedDate: string): Date {
    return new Date(`${scrapedDate}T12:00:00`);
}

describe('Test calc', function () {

    // filter based on test name if provided as cli argument
    const {name} = getTestParams();
    for (const {testInput, testResults, scrapedDate} of testData) {

        // skip tests if it's a partial match of the testName
        if (name && name.find((n) => testInput.testName.includes(n)) === undefined) {
            continue; // skip this test if name filter is applied and does not match
        }

        const earnings = testResults.commentData.map((row) => ({
            year: row.year,
            earnings: row.earnings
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
            const result = await calc(
                birthDate,
                retirementDate,
                earnings,
                testDate
            );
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
            expect(disabilityCalc.DisabilityEarnings).toEqual(parseInt((testResults.survivorBenefits.disability || '0').toString().replace(/[^0-9.-]/g, ''), 10));
        });

        it(`Test survivor earnings for ${testInput.testName}`, async () => {
            // SSA's survivor estimate assumes death "today" and counts earnings in the year of
            // death: the (uncapped) current earnings prorated by completed months (e.g. 11/12 in
            // December), then capped at that year's taxable maximum.
            const survivorDate = testDate;
            const completedMonths = testDate.getMonth();
            const currentYearRow = testResults.commentData.find((row) => row.year === testYear);
            const survivorEarnings = earnings
                .filter((row) => row.year <= testYear)
                .map((row) => (row.year === testYear && currentYearRow)
                    ? { ...row, earnings: Math.min(testInput.earnings * completedMonths / 12, currentYearRow.taxMax) }
                    : row)
                .filter((row) => !(row.year === testYear && (testInput.currentlyRetired || row.earnings <= 0)));

            const survivorCalc = calc(birthDate, survivorDate, survivorEarnings, testDate);
            expect(survivorCalc.SurvivorBenefits.survivingChild).toEqual(parseInt((testResults.survivorBenefits.survivingChild || '0').toString().replace(/[^0-9.-]/g, ''), 10));
            expect(survivorCalc.SurvivorBenefits.familyMaximum).toEqual(parseFloat((testResults.survivorBenefits.familyMaximum || '0').toString().replace(/[^0-9.-]/g, '')));
            expect(survivorCalc.SurvivorBenefits.careGivingSpouse).toEqual(parseInt((testResults.survivorBenefits.careGivingSpouse || '0').toString().replace(/[^0-9.-]/g, ''), 10));
            expect(survivorCalc.SurvivorBenefits.normalRetirementSpouse).toEqual(parseInt((testResults.survivorBenefits.normalRetirementSpouse || '0').toString().replace(/[^0-9.-]/g, ''), 10));
        });
    }
});


describe('Test estimated previous earnings', function () {
    const {name} = getTestParams();
    for (const {testInput, testResults, scrapedDate} of testData) {

        if (name && !name.includes(testInput.testName)) {
            continue; // skip this test if name filter is applied and does not match
        }

        it(`Test ${testInput.testName}`, async () => {
            const birthDate = new Date(testInput.birthDate);
            const asOf = asOfDate(scrapedDate);
            const testYear = asOf.getFullYear();
            const expected = getEstimatedEarnings(birthDate, testInput.earnings, testInput.lastYear || undefined, .02, asOf);
            const actual = testResults.commentData.map((row) => ({
                year: row.year,
                earnings: row.earnings
            })).filter((row) => row.year <= (testInput.lastYear || testYear));

            const sortedActual = actual.sort((a, b) => b.year - a.year);

            // round expected to nearest hundred, i.e 105371.63 => 105400
            const roundedExpected = expected.map((row) => ({
                year: row.year,
                earnings: Math.round(Math.round(row.earnings) / 100) * 100
            }));

            expect(roundedExpected).toEqual(sortedActual);
        });
    }
});
