// Runs on GitHub on a schedule: reads the cashflow (read only), encrypts it, and puts it next to the page.
// This log is public, so it prints only which parts worked, never what is in them.
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { seal } from './seal.mjs';
import { pull } from './site/moneytor.mjs';

const site = new URL('./site/data/', import.meta.url), [owner, repo] = (process.env.GITHUB_REPOSITORY || '/').split('/');
const live = process.env.SITE || `https://${owner.toLowerCase()}.github.io/${repo}/`;
const { open } = JSON.parse(await readFile(new URL('keys.json', site), 'utf8'));
const month = back => { const [y, m] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' }).format(new Date()).split('-').map(Number); return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7); };
const tasks = [['balances', 'get_current_bank_balances_data'], ['loans', 'get_loans_data'], ['investments', 'get_investments_data'], ['savings', 'get_savings_data'],
  ...[0, 1].map(back => ['budget-' + month(back), 'get_budget', { date: month(back) }])];
const strip = value => Array.isArray(value) ? value.map(strip) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== '_meta' && key !== 'customerId').map(([key, item]) => [key, strip(item)])) : value;
const reason = text => /403|scope|permission/i.test(text) ? 'scope' : /401|auth|expired|unauthoriz|invalid.*token/i.test(text) ? 'auth' : /429|rate.limit/i.test(text) ? 'rate_limit' : 'unavailable';

// What is published now stays published until a newer version of the same part arrives.
const before = async path => { try { const r = await fetch(live + 'data/' + path + '?at=' + Date.now()); return r.ok ? Buffer.from(await r.arrayBuffer()) : null; } catch { return null; } };
await mkdir(site, { recursive: true });
let old = {}; try { old = JSON.parse(await before('index.json')).files || {}; } catch {}
const files = {}, errors = {};

async function connect() {
  const [{ Client }, { StdioClientTransport }] = await Promise.all([import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/stdio.js')]);
  const client = new Client({ name: 'eco', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('./node_modules/@riseup-oss/mcp/dist/index.js', import.meta.url))], env: { PATH: process.env.PATH || '', HOME: process.env.HOME || '', RISEUP_PAT: process.env.RISEUP_PAT || '' }, stderr: 'ignore' }));
  const call = async (name, args) => { const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 25000 }); const text = (result.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n'); if (result.isError) throw Error(text); return JSON.parse(text); };
  call.close = () => client.close().catch(() => {});
  return call;
}
// With a Moneytor token this is the only source. Its answer is encrypted as it is: only the phone holds the rules that sort it.
const moneytor = Boolean(process.env.MONEYTOR_TOKEN);
if (moneytor) {
  const day = new Date(Date.parse(month(1) + '-01') - 10 * 864e5).toISOString().slice(0, 10);
  try { await writeFile(new URL('moneytor.enc', site), await seal('moneytor', await pull(process.env.MONEYTOR_TOKEN, { from: day, url: process.env.MONEYTOR_URL || undefined }), open)); files.moneytor = new Date().toISOString(); console.log('moneytor: ok'); }
  catch (error) { errors.moneytor = reason(String(error?.message)); console.log('moneytor: ' + errors.moneytor); }
}
let call = null; if (!moneytor) try { call = await connect(); } catch {}
for (const [name, tool, args = {}] of moneytor ? [] : tasks) {
  try {
    if (!call) throw Error('unavailable');
    const data = await call(tool, args);
    if (!data || data.error) throw Error(JSON.stringify(data?.error || 'unavailable'));
    await writeFile(new URL(name + '.enc', site), await seal(name, strip(data), open));
    files[name] = new Date().toISOString(); console.log(name + ': ok');
  } catch (error) { errors[name] = reason(String(error?.message)); console.log(name + ': ' + errors[name]); }
}
await call?.close?.();
const keep = Object.keys(old).filter(name => /^(moneytor|balances|loans|investments|savings|budget-20\d\d-\d\d)$/.test(name) && !files[name]).sort().slice(-20);
for (const name of keep) { const saved = await before(name + '.enc'); if (saved) { await writeFile(new URL(name + '.enc', site), saved); files[name] = old[name]; } }
await writeFile(new URL('index.json', site), JSON.stringify({ at: new Date().toISOString(), files, errors }));
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'failed=' + (Object.keys(errors).length > 0) + '\n');
