import { BarController, BarElement, CategoryScale, Chart, LinearScale, Tooltip } from 'chart.js';
import { chart2text } from 'chart2text';
import { calc, type Earnings } from '../src/index.js';
import { getEstimatedEarnings } from '../src/estimatedEarnings/index.js';
import { wageIndex } from '../src/wage-index.js';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip, chart2text);

const form = document.querySelector<HTMLFormElement>('#inputs')!;
const $ = (id: string) => document.getElementById(id)!;
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const today = new Date();
const thisYear = today.getFullYear();
const AGES = [62, 63, 64, 65, 66, 67, 68, 69, 70];

$('version').textContent = `v${__VERSION__}`;
$('dataYear').textContent = String(Math.max(...wageIndex.map((entry) => entry.year)));

interface Inputs {
    birthday: Date;
    earnings: number;
    /** The last year with earnings, or undefined while still working */
    lastYear?: number;
    age: number;
}

function read(): Inputs | string {
    const data = new FormData(form);
    const [year, month, day] = String(data.get('birthday')).split('-').map(Number);
    if (!year || !month || !day) {
        return 'Enter a date of birth.';
    }
    if (year < 1940 || thisYear - year < 22) {
        return `Enter a date of birth from 1940 to ${thisYear - 22}.`;
    }
    const lastYear = Number(data.get('lastYear')) || undefined;
    if (lastYear !== undefined && (lastYear > thisYear || lastYear < year + 18)) {
        return `The last year with earnings must be from ${year + 18} to ${thisYear}.`;
    }
    return {
        birthday: new Date(year, month - 1, day),
        earnings: Math.max(0, Number(data.get('earnings')) || 0),
        lastYear,
        age: Number(data.get('age')),
    };
}

/** Benefits start the month after the birthday the claiming age is reached on */
const startDate = (birthday: Date, age: number) => new Date(birthday.getFullYear() + age, birthday.getMonth() + 1, 1);

/** The earnings record the SSA Quick Calculator uses, for benefits starting on the given date */
function earningsRecord({ birthday, earnings, lastYear }: Inputs, start: Date): Earnings {
    return getEstimatedEarnings(birthday, earnings, start, { lastYear, asOf: today });
}

/**
 * Disability and survivor benefits if it happened today, as the Quick Calculator works them out: disability counts
 * earnings before this year; survivors also count this year's, for the months worked so far.
 */
function ifToday(inputs: Inputs) {
    const past = earningsRecord(inputs, today);
    const before = past.filter((row) => row.year < thisYear);
    const disability = before.length > 0 ? calc(inputs.birthday, today, before, today).DisabilityEarnings : 0;

    const thisYearsRow = past.find((row) => row.year === thisYear);
    const survivorRecord =
        thisYearsRow && inputs.lastYear === undefined
            ? [...before, { year: thisYear, earnings: (inputs.earnings * today.getMonth()) / 12 }]
            : before;
    const survivors = survivorRecord.filter((row) => row.earnings > 0);
    return {
        disability,
        survivors: survivors.length > 0 ? calc(inputs.birthday, today, survivors, today).SurvivorBenefits : undefined,
    };
}

function code(inputs: Inputs, start: Date): string {
    const { birthday, earnings, lastYear } = inputs;
    const options = lastYear === undefined ? '' : `, { lastYear: ${lastYear} }`;
    const lines = [
        `import { calc } from 'social-security-calculator';`,
        `import { getEstimatedEarnings } from 'social-security-calculator/estimatedEarnings';`,
        '',
        `const birthday = new Date(${birthday.getFullYear()}, ${birthday.getMonth()}, ${birthday.getDate()});`,
        `const start = new Date(${start.getFullYear()}, ${start.getMonth()}, 1);`,
        `// The earnings record the SSA Quick Calculator estimates from ${lastYear === undefined ? "this year's" : `${lastYear}'s`} earnings`,
        `const earnings = getEstimatedEarnings(birthday, ${earnings}, start${options});`,
        '',
        `const { NormalMonthlyBenefit, AIME, PIA } = calc(birthday, start, earnings);`,
    ];
    return lines.join('\n');
}

/** chart2text's trend wording, with the change per year of delay rather than "per age" */
const delayTemplates = {
    firstSegment: {
        increasing:
            'Starting at {startY} at {xUnit} {startX}, it rises by about {changeRate} for each year benefits are delayed, to {endY} at {xUnit} {endX}.',
    },
    subsequentSegment: {
        increasing:
            'It then rises by about {changeRate} a year, from {startY} at {xUnit} {startX} to {endY} at {xUnit} {endX}.',
    },
    finalSegment: {
        increasing:
            'Finally, it rises by about {changeRate} a year, from {startY} at {xUnit} {startX} to {endY} at {xUnit} {endX}.',
    },
};

let chart: Chart<'bar'> | undefined;

function drawChart(benefits: number[], age: number) {
    const colors = AGES.map((a) => (a === age ? css('--series-2') : css('--series-1')));
    if (chart) {
        chart.data.datasets[0].data = benefits;
        chart.data.datasets[0].backgroundColor = colors;
        chart.update();
        return;
    }
    chart = new Chart($('chart') as HTMLCanvasElement, {
        type: 'bar',
        data: {
            labels: AGES.map(String),
            datasets: [{ label: 'Monthly benefit', data: benefits, backgroundColor: colors }],
        },
        options: {
            maintainAspectRatio: false,
            animation: false,
            scales: {
                x: { title: { display: true, text: 'Age benefits start' }, grid: { display: false } },
                y: { ticks: { callback: (v) => money.format(Number(v)) } },
            },
            plugins: {
                tooltip: { callbacks: { label: (c) => money.format(c.parsed.y ?? 0) } },
                chart2text: {
                    descriptionElement: $('chartDescription'),
                    descriptor: 'trend',
                    introduction: false,
                    xUnit: 'age',
                    yAxisCurrency: 'USD',
                    variationStrategy: 'sequential',
                    templates: delayTemplates,
                },
            },
        },
    });
}

function show(id: string, value: string) {
    $(id).textContent = value;
}

function render() {
    const inputs = read();
    const error = $('error');
    (form.elements.namedItem('ageShown') as HTMLOutputElement).value = String(Number(new FormData(form).get('age')));
    const results = $('results');
    const fail = (message: string) => {
        error.textContent = message;
        error.hidden = false;
        results.classList.add('failed');
    };
    if (typeof inputs === 'string') {
        fail(inputs);
        return;
    }
    error.hidden = true;
    results.classList.remove('failed');

    try {
        const byAge = AGES.map((age) => {
            const start = startDate(inputs.birthday, age);
            const record = earningsRecord(inputs, start);
            return { age, start, record, result: calc(inputs.birthday, start, record, today) };
        });
        const chosen = byAge.find((r) => r.age === inputs.age)!;
        const { disability, survivors } = ifToday(inputs);

        show('claimAge', String(inputs.age));
        show('codeAge', String(inputs.age));
        show('benefit', money.format(chosen.result.NormalMonthlyBenefit));
        show('aime', money.format(chosen.result.AIME));
        show('pia', cents.format(chosen.result.PIA));
        show('disability', money.format(disability));
        show('child', money.format(survivors?.survivingChild ?? 0));
        show('familyMax', money.format(survivors?.familyMaximum ?? 0));
        show('code', code(inputs, chosen.start));
        $('table').innerHTML = chosen.record
            .map(
                ({ year, earnings }) =>
                    `<tr><td>${year}</td><td>${money.format(earnings)}</td><td>${year > thisYear ? 'projected' : year === thisYear ? 'this year' : 'estimated'}</td></tr>`,
            )
            .join('');
        drawChart(
            byAge.map((r) => r.result.NormalMonthlyBenefit),
            inputs.age,
        );
    } catch (e) {
        fail(e instanceof Error ? e.message : String(e));
    }
}

form.addEventListener('input', render);
render();
