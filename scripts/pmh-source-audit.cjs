// Read-only migration rehearsal. Never prints PINs, IMEIs, employee rows or keys.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ts = require('typescript');
const { google } = require('googleapis');
require('@next/env').loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
const loaded = new Map();
function load(file) {
  if (loaded.has(file)) return loaded.get(file);
  const m = { exports: {} };
  new Function('require', 'module', 'exports', ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib', file + '.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(name => load(name.replace(/^\.\//, '')), m, m.exports);
  loaded.set(file, m.exports); return m.exports;
}
const { assertPmhSourceHeaders, auditPmhSource } = load('pmh-source-audit');
const { planPmhImport } = load('pmh-import-plan');
const spreadsheetId = '1AzRRPdXR6RMk5Ej9T0GRdozn4jaC13XORBM0eHIkrK8';

async function main() {
  const email = process.env.GOOGLE_CLIENT_EMAIL, key = process.env.GOOGLE_PRIVATE_KEY;
  if (!email || !key) throw new Error('PMH_CREDENTIALS_MISSING');
  const auth = new google.auth.GoogleAuth({ credentials: { client_email: email, private_key: key.replace(/\\n/g, '\n') }, scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] });
  const sheets = google.sheets({ version: 'v4', auth });
  const metadata = (await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties' })).data;
  const tabs = metadata.sheets.map(x => x.properties);
  const bounded = async (title, lastColumn, pageSize = 1000) => {
    const tab = tabs.find(x => x.title === title);
    if (!tab) throw new Error('PMH_TAB_MISSING');
    const records = [];
    // Read within known grid bounds; an empty middle page is not end-of-data.
    for (let start = 1; start <= tab.gridProperties.rowCount; start += pageSize) {
      const end = Math.min(tab.gridProperties.rowCount, start + pageSize - 1);
      const result = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${title}'!A${start}:${lastColumn}${end}`, valueRenderOption: 'FORMATTED_VALUE' });
      const rows = result.data.values || [];
      for (let i = 0; i <= end - start; i++) records.push(rows[i] || []);
    }
    return records;
  };
  const requests = await bounded('Data', 'Z');
  assertPmhSourceHeaders(requests[0]);
  const pins = await bounded('PMH', 'C');
  if (String(pins[0]?.[0]).toLowerCase() !== 'pincode' || String(pins[0]?.[1]).toLowerCase() !== 'status' || String(pins[0]?.[2]) !== 'Mệnh giá') throw new Error('PMH_INVENTORY_HEADERS_CHANGED');
  const plan = planPmhImport(requests, pins);
  const report = { observedAt: new Date().toISOString(), mode: 'READ_ONLY_REHEARSAL', spreadsheetId, snapshotDigest: crypto.createHash('sha256').update(JSON.stringify({ requests, pins })).digest('hex'), ...auditPmhSource(requests.slice(1), pins.slice(1)), plan: { summary: plan.summary, blockers: plan.blockers, readyForAutomaticImport: plan.readyForAutomaticImport } };
  const directory = path.resolve('.codex-run/pmh-migration');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'source-audit.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
  if (process.argv.includes('--snapshot')) {
    fs.writeFileSync(path.join(directory, 'source.snapshot.json'), JSON.stringify({ observedAt: report.observedAt, spreadsheetId, requests, pins }), { mode: 0o600 });
    fs.writeFileSync(path.join(directory, 'import.plan.json'), JSON.stringify(plan), { mode: 0o600 });
  }
  console.log(JSON.stringify({ requests: report.summary.requests, codes: report.summary.codes, statuses: report.summary.statuses, findings: report.findings.map(({ type, count }) => ({ type, count })), importPlan: report.plan }, null, 2));
}
main().catch(error => { console.error('PMH_SOURCE_AUDIT_FAILED: ' + (/^PMH_|^Cột hồ sơ/.test(error.message || '') ? error.message : String(error.code || 'READ_FAILED'))); process.exitCode = 1; });
