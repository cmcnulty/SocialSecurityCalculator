import { readFileSync } from 'fs';

// The calculator reads the current date (COLA application, estimated-earnings "current year").
// Pin the test clock to the date the SSA results were scraped so the suite keeps passing
// after a year boundary until the data is re-scraped.
const testData = JSON.parse(readFileSync(new URL('./test/data/inputData.results.json', import.meta.url), 'utf8'));
const scrapedDate = testData[0]?.scrapedDate;

export default {
    preset: 'ts-jest',
    testEnvironment: 'node',
    extensionsToTreatAsEsm: ['.ts'],
    fakeTimers: scrapedDate
        ? { enableGlobally: true, now: new Date(`${scrapedDate}T12:00:00`).getTime() }
        : undefined,
    // Source uses Node ESM-style '.js' import specifiers; map them back to the .ts sources.
    moduleNameMapper: {
        '^(\\.{1,2}/.*)\\.js$': '$1',
    },
    transform: {
        '^.+\\.tsx?$': [
            'ts-jest',
            {
                useESM: true,
                tsconfig: './test/tsconfig.jest.json',
            },
        ],
    },
};
