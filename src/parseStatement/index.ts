import xml2js from 'xml2js';
import fs from 'fs/promises';
import type { Earnings } from '../model.js';

const NS = 'OSSS';
// strict false because attribute is unquoted: <osss:OnlineSocialSecurityStatementData xmlns:osss=http://ssa.gov/osss/schemas/2.0>
// could fix the XML, but better to keep file unchanged so that we can drop in relacement files from SSA
const parser = new xml2js.Parser({ strict: false });
const supportedVersion = 'http://ssa.gov/osss/schemas/2.0';

/** One year of the statement's earnings record, as xml2js reads it */
interface EarningsRecord {
    $: { STARTYEAR: string };
    'OSSS:FICAEARNINGS': [string];
}

async function getWages(fileName: string): Promise<Earnings> {
    const data = await fs.readFile(fileName);
    const result = await parser.parseStringPromise(data);
    const schema = result[`${NS}:ONLINESOCIALSECURITYSTATEMENTDATA`]['$'][`XMLNS:${NS}`];
    if (schema !== supportedVersion) {
        throw `${schema} is not supported (${supportedVersion})`;
    }
    const records: EarningsRecord[] =
        result[`${NS}:ONLINESOCIALSECURITYSTATEMENTDATA`][`${NS}:EARNINGSRECORD`][0][`${NS}:EARNINGS`];

    // -1 marks a year with no reported earnings
    const earnings: Earnings = records
        .filter((record) => record[`${NS}:FICAEARNINGS`][0] !== '-1')
        .map((record) => ({
            year: Number(record.$.STARTYEAR),
            earnings: parseInt(record[`${NS}:FICAEARNINGS`][0], 10),
        }));
    return earnings;
}

export default getWages;
