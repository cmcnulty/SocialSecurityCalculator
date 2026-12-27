// Birthdays around the end of a month, where full retirement age can fall in a month too short for the day.
// The amounts are worked out by hand from SSA's rules, and SSA's Detailed Calculator gives the same.
import { describe, expect, it } from 'vitest';
import { calc } from '../src/index.js';

const earnings = Array.from({ length: 36 }, (_, i) => ({ year: 1990 + i, earnings: 40000 }));
const benefit = (birthday: Date, start: Date) =>
    calc(birthday, start, earnings, new Date(2026, 5, 15)).NormalMonthlyBenefit;

// An age is reached the day before the birthday (20 CFR 404.102). Benefits that start before the month full retirement
// age is reached are reduced by 5/9 of 1% for each month (20 CFR 404.410).
describe('Full retirement month', () => {
    // birthday, first month without a reduction, benefit from that month on, benefit from the month before
    const cases: [string, string, number, number][] = [
        // 66 and 6 months, reached on June 30, and 66 and 8 months, on September 1
        ['1/1/1958', '6/1/2024', 2656, 2641],
        ['1/2/1958', '9/1/2024', 2700, 2685],
        // 66 and 10 months, reached on February 28, and by the last on March 1
        ['4/29/1959', '2/1/2026', 2756, 2741],
        ['4/30/1959', '2/1/2026', 2756, 2741],
        ['5/1/1959', '2/1/2026', 2756, 2741],
        ['5/2/1959', '3/1/2026', 2756, 2741],
        // 67, born around a leap day: also reached on February 28, and by the last on March 1
        ['2/29/1960', '2/1/2027', 2671, 2656],
        ['3/1/1960', '2/1/2027', 2671, 2656],
        ['3/2/1960', '3/1/2027', 2671, 2656],
    ];
    for (const [birthday, fullRetirement, full, reduced] of cases) {
        it(`Born ${birthday}: full benefits from ${fullRetirement}`, () => {
            const start = new Date(fullRetirement);
            const monthBefore = new Date(start.getFullYear(), start.getMonth() - 1, 1);
            expect(benefit(new Date(birthday), start)).toBe(full);
            expect(benefit(new Date(birthday), monthBefore)).toBe(reduced);
        });
    }

    it('Born 3/1/1960: 36 months of delayed credit at 70, and no more after', () => {
        const birthday = new Date('3/1/1960');
        // 70 is reached on February 28, 2030. 2,671.60 plus 35 times 2/3 of 1%, then plus 36 times
        expect(benefit(birthday, new Date('1/1/2030'))).toBe(3294);
        expect(benefit(birthday, new Date('2/1/2030'))).toBe(3312);
        expect(benefit(birthday, new Date('3/1/2030'))).toBe(3312);
        expect(benefit(birthday, new Date('1/1/2031'))).toBe(3312);
    });
});
