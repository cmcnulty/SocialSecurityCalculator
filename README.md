# social-security-calculator

[![CI](https://github.com/cmcnulty/SocialSecurityCalculator/actions/workflows/ci.yml/badge.svg)](https://github.com/cmcnulty/SocialSecurityCalculator/actions/workflows/ci.yml)
[![Coverage](https://cmcnulty.github.io/SocialSecurityCalculator/coverage/badges/lines.svg)](https://cmcnulty.github.io/SocialSecurityCalculator/coverage/)
[![npm](https://img.shields.io/npm/v/social-security-calculator)](https://www.npmjs.com/package/social-security-calculator)
[![License](https://img.shields.io/npm/l/social-security-calculator)](https://www.npmjs.com/package/social-security-calculator)

A TypeScript library for calculating Social Security retirement benefits based on official SSA formulas. This calculator handles Average Indexed Monthly Earnings (AIME), Primary Insurance Amount (PIA), and adjustments for early or delayed retirement.

**[Try the demo](https://cmcnulty.github.io/SocialSecurityCalculator/)**

## Credits

This project is forked from [Ryan Antkowiak's SocialSecurityCalculator](https://github.com/antkowiak/SocialSecurityCalculator) python implementation. The original implementation has been refactored with COLA adjustments to bring it into alignment with SSA's Quick Calculator.

## Features

- Calculate Average Indexed Monthly Earnings (AIME) based on earnings history
- Determine Primary Insurance Amount (PIA) using current bend points
- Apply Cost of Living Adjustments (COLA)
- Handle early retirement reductions
- Calculate delayed retirement credits
- Full TypeScript support with comprehensive type definitions

## Installation

```bash
npm install social-security-calculator
```

## Usage

### Quick Start

```typescript
import { calc } from 'social-security-calculator';

const result = calc(
    new Date(1960, 0, 15), // Birthday: January 15, 1960
    new Date(2027, 0, 15), // Retirement: January 15, 2027
    [
        { year: 1982, earnings: 12000 },
        { year: 1983, earnings: 15000 },
        // ... add more years of earnings
        { year: 2025, earnings: 87000 },
    ],
);

console.log(`Monthly benefit: ${result.NormalMonthlyBenefit}`);
```

### From one salary, as the Quick Calculator does

The SSA Quick Calculator asks only for this year's earnings. It estimates the past years from them, and assumes the
same earnings each year until benefits start. This reproduces its results:

```typescript
import { calc } from 'social-security-calculator';
import { getEstimatedEarnings } from 'social-security-calculator/estimatedEarnings';

const birthday = new Date(1975, 5, 15);
const past = getEstimatedEarnings(birthday, 75000, undefined, 0.02).map(({ year, earnings }) => ({
    year,
    earnings: Math.round(earnings / 100) * 100, // the Quick Calculator rounds its estimates to $100
}));
const future = [];
for (let year = 2027; year < 2042; year++) {
    future.push({ year, earnings: 75000 });
}

const { NormalMonthlyBenefit } = calc(birthday, new Date(2042, 6, 1), [...past, ...future]);
```

`calc` counts each year's earnings only up to its taxable maximum, so pass them uncapped. Like the Quick Calculator,
it treats years after this one as today's dollars, and limits them to this year's maximum.

### Early Retirement Example

```typescript
const birthDate = new Date(1965, 5, 1); // June 1, 1965
const earlyRetirement = new Date(2027, 5, 1); // June 1, 2027 (at age 62)

const result = calc(birthDate, earlyRetirement, earnings);
// Benefits will be reduced for early retirement
```

### Delayed Retirement Example

```typescript
const birthDate = new Date(1955, 2, 15); // March 15, 1955
const delayedRetirement = new Date(2025, 2, 15); // March 15, 2025 (at age 70)

const result = calc(birthDate, delayedRetirement, earnings);
// Benefits will include delayed retirement credits
```

## API Reference

### Main Functions

#### `calc(birthday: Date, retirementDate: Date, earnings: Earnings, asOf?: Date): BenefitCalculationResult`

Calculates Social Security retirement, disability and survivor benefits.

**Parameters:**

- `birthday`: Date of birth
- `retirementDate`: Planned retirement date (also used as the disability/death date for the disability and survivor estimates)
- `earnings`: Array of yearly earnings records
- `asOf` (optional): The date the estimate is made "as of"; defaults to now. It determines which cost-of-living adjustments have taken effect (the COLA announced for year Y applies from January Y+1), so passing a fixed date makes results reproducible.

#### `getEstimatedEarnings(birthDate: Date, lastWage: number, lastYearWorked?: number, earningGrowthRate?: number, asOf?: Date): Earnings`

Estimates a past earnings history from a single current (or last) wage by scaling backwards with the national average wage index, as the SSA Quick Calculator does. Import it from `social-security-calculator/estimatedEarnings`. `lastYearWorked` defaults to the `asOf` year, and `asOf` defaults to now.

**Returns:**

- `BenefitCalculationResult` object containing:
    - `AIME`: Average Indexed Monthly Earnings
    - `NormalMonthlyBenefit`: Monthly benefit amount (in dollars)

#### `calculatePIA(AIME: number, baseYear?: number): number`

Calculates the Primary Insurance Amount based on AIME.

**Parameters:**

- `AIME`: Average Indexed Monthly Earnings
- `baseYear`: Optional base year for calculations (defaults to 2023)

#### `calculateAIME(earnings: Earnings, baseYear?: number): number`

Calculates Average Indexed Monthly Earnings from earnings history.

**Parameters:**

- `earnings`: Array of yearly earnings
- `baseYear`: Optional base year for wage indexing

### Type Definitions

```typescript
interface Wage {
    year: number;
    earnings: number;
}

type Earnings = Wage[];

interface BenefitCalculationResult {
    AIME: number;
    NormalMonthlyBenefit: number;
}
```

## How It Works

1. **AIME Calculation**: The calculator indexes historical earnings to account for wage inflation, selects the highest 35 years of indexed earnings, and computes the monthly average.

2. **PIA Calculation**: Applies SSA bend points to determine the Primary Insurance Amount from the AIME.

3. **Retirement Age Adjustments**:
    - Early retirement (age 62-66): Benefits are reduced by 5/9 of 1% for each of the first 36 months and 5/12 of 1% for additional months
    - Delayed retirement (age 67-70): Benefits increase by 2/3 of 1% per month (8% per year) for those born after 1943

4. **COLA Adjustments**: Annual Cost of Living Adjustments are applied starting at age 62.

## Important Notes

- The calculator uses the most recent wage indexes as published by the SSA, currently the figures announced in October 2026 for 2027 (final 2025 average wage index, 3.6% COLA for December 2026, $192,300 taxable maximum for 2027)
- It is designed and tested to exactly align with the [SSA Quick Calculator](https://www.ssa.gov/OACT/quickcalc/index.html)
- It always uses current dollar value, and does not predict future inflation amounts

## Annual data updates

Each October, SSA announces the cost-of-living adjustment, the final average wage index for two years earlier, and the next year's taxable maximum and bend points. It then publishes them in the Federal Register notice _"Cost-of-Living Increase and Other Determinations for {year}"_. To update:

```bash
npm run test:scrape        # re-scrape SSA Quick Calculator results (needs: npx playwright install chromium)
npm run update:wageIndex   # apply the Federal Register notice to src/wage-index.ts and WAGE_INDEX_CUTOFF
npm test
```

`update:wageIndex` reads the notice through the public [Federal Register API](https://www.federalregister.gov/developers/documentation/api/v1). It checks the published bend points against the average wage index, and takes projected values for future years from the Quick Calculator scrape. Pass `--check` to only report whether an update is needed, or `--year 2028` to choose the notice.

The `Update SSA wage index` GitHub workflow runs these steps weekly from October through December and opens a pull request once the notice is published. The data-freshness tests fail from December onward if next year's figures are missing, and the `Data freshness` workflow runs them every Monday in December. This matters because estimating earnings for a year with no wage index entry throws an error.

## Development

```bash
npm test               # run the tests
npm run test:coverage  # with coverage
npm run lint           # ESLint and Prettier
npm run typecheck      # type-check the library, tests and demo
npm run demo:dev       # run the demo locally
```

The tests check every case in `test/data/inputData.results.json` against the Quick Calculator's results. To run one,
filter by its name: `npx vitest run -t "60,000 income"`.

### Releasing

```bash
npm run release:patch  # or release:minor, release:major
```

Run it on an up-to-date `main`. It checks lint, types and tests, bumps the version, and pushes the commit and tag.
The tag starts the [publish workflow](.github/workflows/publish.yml), which stages the release on npm with
provenance and creates the GitHub Release. To put it live, approve it with 2FA in the package's Staged Packages tab
on npmjs.com (or `npm stage approve <id>`). Don't run `npm publish` yourself.

## License

This project maintains the same license as the original repository. Please refer to the LICENSE file for details.
