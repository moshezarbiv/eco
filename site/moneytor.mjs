// Reads Moneytor (api v1, read only) and turns it into what Eco's screens already know.
// Runs on the Mac, on GitHub (pull only) and on the phone (toEco only). Field meanings: https://moneytor.ai/help/ai-api/api-data-coverage
import { budget, name, learn, refund, rule, rows, money, FIXED, LOANS, OUT, INCOME } from './categories.mjs';

// Moneytor's codes: [the label shown, the Eco category]. Without a category, Eco decides by the merchant.
const CODES = {
  GROCERIES: ['מצרכים', 'סופר'], RESTAURANT: ['מסעדה', 'אוכל בחוץ'], 'COFFEE_&_SNACKS': ['קפה ונשנושים', 'אוכל בחוץ'], 'FOOD_&_DRINKS': ['אוכל ושתיה', 'אוכל בחוץ'],
  'CAR_&_FUEL': ['רכב ודלק', 'רכב'], PUBLIC_TRANSPORT: ['תחבורה ציבורית', 'תחבורה ציבורית'], TAXI: ['מונית', 'תחבורה ציבורית'],
  'CLOTHES_&_ACCESSORIES': ['ביגוד ואביזרים', 'ביגוד והנעלה'], PHARMACY: ['בית מרקחת', 'פארמה וטיפוח'], COSMETICS: ['קוסמטיקה', 'פארמה וטיפוח'], 'CULTURE_&_EVENTS': ['תרבות ואירועים', 'פנאי'],
  RENT: ['שכירות', FIXED], MORTGAGE: ['משכנתא', FIXED], COMMUNICATIONS: ['תקשורת', FIXED], 'INSURANCE_&_FEES': ['ביטוח ודמי שירות', FIXED], LOANS: ['הלוואה', LOANS],
  SALARY: ['משכורת', INCOME], SHOPPING: ['קניות'], ELECTRONICS: ['מוצרי חשמל'], 'BOOKS_&_GAMES': ['ספרים ומשחקים'], VACATION: ['תיירות'], FLIGHTS: ['תיירות'], EDUCATION: ['חינוך'], HEALTHCARE: ['בריאות'],
  GIFTS: ['מתנות'], CHARITY: ['תרומה'], BANK_TRANSFER: ['העברות'], BIT_PAYBOX: ['העברות'], CASH_WITHDRAWALS: ['מזומן'], CREDIT_CARD_CHECKING: ['כרטיס אשראי'], CREDIT_CARD_EXPENSES: ['כרטיס אשראי'], OTHER: ['כללי'], UNCATEGORIZED: ['כללי'],
};
const BANKS = [['12', 'poalim', /פועלים|hapoalim/i], ['31', 'benleumi', /בינלאומי|fibi/i], ['10', 'leumi', /לאומי|leumi/i], ['11', 'discount', /דיסקונט|discount/i], ['20', 'mizrahi', /מזרחי|mizrahi/i], ['14', 'otsar', /אוצר החייל|otsar/i]];
const bankOf = a => { const text = [a.bank, a.name].map(v => typeof v === 'object' ? v?.name || v?.value : v).filter(Boolean).join(' '); return (BANKS.find(b => b[0] === String(Number(a.bankNumber) || '')) || BANKS.find(b => b[2].test(text)))?.[1] || text || 'חשבון בנק'; };
const last4 = value => String(value || '').replace(/\D/g, '').slice(-4), number = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const shiftMonth = (month, by) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5, code = a => typeof a.currency === 'object' ? a.currency?.value || 'ILS' : a.currency || 'ILS';

// ---------- Reading. Only what Eco uses is kept: no full account numbers, and nothing about pensions or insurance ----------
export async function pull(token, { from, url = 'https://app.moneytor.co.il' } = {}) {
  const get = async path => {
    const answer = await fetch(url + '/api/v1/' + path, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(25000) });
    if (!answer.ok) throw Error({ 401: 'auth', 403: 'scope', 429: 'rate_limit' }[answer.status] || 'unavailable');
    const data = await answer.json(); if (!data.ok) throw Error('unavailable'); return data;
  };
  const { assets } = await get('assets'), transactions = [];
  for (let offset = 0, pages = 0; offset !== null; pages++) {
    if (pages > 9) throw Error('unavailable');
    const page = await get(`transactions?limit=2000&offset=${offset}` + (from ? '&from=' + from : ''));
    transactions.push(...page.transactions); offset = page.hasMore && page.nextOffset > offset ? page.nextOffset : null;
  }
  return slim({ at: new Date().toISOString(), from, assets, transactions });
}
export const slim = ({ at, from, assets, transactions }) => ({ at, from,
  assets: assets.filter(a => ['bank', 'share', 'debt'].includes(a.form)).map(a => ({ id: a.id, form: a.form, name: a.name, bank: bankOf(a), account: last4(a.accountNumber), currency: code(a), amount: a.amount ?? a.balanceInBaseCurrency, updatedAt: a.updatedAt, kind: a.accountType?.value, interest: a.interest, startDate: a.startDate, endDate: a.maturityDate, debtType: a.debtType,
    routes: a.routesData?.map(r => ({ remainder: r.remainder, interest: r.interest, originalSum: r.originalSum, months: r.debtPeriodInMonths, pay: r.monthlyRepayment })), stocks: a.stocksData?.map(s => ({ name: s.stockName, amount: s.amount, currency: code(s), price: s.purchasePrice, worth: s.totalWorth, shekels: s.totalWorthInBaseCurrency })) })),
  transactions: transactions.map(t => ({ id: t.id, made: t.transactionDate, booked: t.bookingDate || t.date, charged: t.valueDate, amount: t.amount, currency: t.currency, text: t.description, more: t.extra_info, code: t.category, account: last4(t.accountNumber), type: t.type })) });

// ---------- One transaction ----------
function plain(t, banks) {
  const card = t.type === 'CARD' || t.type === 'CREDIT', amount = number(t.amount), made = String(t.made || t.booked || t.charged).slice(0, 10), charged = String(t.charged || t.booked || made).slice(0, 10);
  const parts = card && String(t.more || '').match(/תשלו(?:ם|מים)|מתוך/) ? String(t.more).match(/(\d+)\s*(?:מתוך|\/)\s*(\d+)/) || [] : null, [label, hint] = CODES[t.code] || [String(t.code || 'כללי').replace(/_/g, ' ').toLowerCase()];
  let month = made.slice(0, 7);
  // A payment of an older purchase belongs to the month before its charge, where the other purchases of that bill are.
  if (parts && shiftMonth(charged.slice(0, 7), -1) > month) month = shiftMonth(charged.slice(0, 7), -1);
  // A salary of the last two days belongs to the next month, as RiseUp counted it.
  const end = new Date(Date.UTC(Number(made.slice(0, 4)), Number(made.slice(5, 7)), 0)).getUTCDate();
  if (!card && amount > 0 && end - Number(made.slice(8, 10)) < 2 && (hint === INCOME || /משכורת|שיק|צ.?ק|מזומן/.test(t.text || ''))) month = shiftMonth(month, 1);
  return { transactionId: String(t.id), transactionDate: made + 'T00:00:00.000Z', billingDate: charged + 'T00:00:00.000Z', businessName: String(t.text || t.more || 'ללא תיאור'), details: t.more || null, billingAmount: amount < 0 ? -amount : null, incomeAmount: amount > 0 ? amount : null, isIncome: amount > 0,
    isInstallment: Boolean(parts), paymentNumber: number(parts?.[1]) || null, totalNumberOfPayments: number(parts?.[2]) || null, accountNumberHash: t.account, expense: label, hint, sourceType: card ? 'creditCard' : 'checkingAccount', source: card ? 'כרטיס ' + t.account : banks[t.account] || t.account || 'בנק', month, lump: !card && /^CREDIT_CARD/.test(t.code || ''), foreign: Boolean(t.currency && t.currency !== 'ILS') };
}
// The bank also shows the whole card bill as one row. It is left out only when the purchases behind it are here too.
function covered(list) {
  const bills = new Map(), cards = new Set();
  for (const t of list) if (t.sourceType === 'creditCard') { cards.add(t.accountNumberHash); for (const key of [t.source, 'all']) { const id = key + t.billingDate.slice(0, 10); bills.set(id, { day: t.billingDate, sum: (bills.get(id)?.sum || 0) + money(t) }); } }
  return t => [...cards].some(c => c && (t.accountNumberHash === c || (t.businessName + ' ' + (t.details || '')).includes(c))) || [...bills.values()].some(b => days(b.day, t.billingDate) <= 3 && Math.abs(b.sum - money(t)) <= Math.max(50, Math.abs(money(t)) * .05));
}
// A merchant that RiseUp knew keeps its name and label, so the forecast and the insights still recognise it.
const keysOf = t => [name(t.businessName + ' ' + (t.details || '')), name(t.businessName)];
function prepare(raw, rules) {
  const banks = Object.fromEntries(raw.assets.filter(a => a.form === 'bank' && a.account).map(a => [a.account, a.bank])), list = raw.transactions.map(t => plain(t, banks)).filter(t => money(t)), known = covered(list);
  return list.map(({ lump, foreign, ...t }) => {
    const seen = keysOf(t).map(key => rules?.names?.[key]).find(Boolean), same = lump && known(t);
    return { ...t, ...(seen && !lump ? { businessName: seen.name, expense: seen.label ?? t.expense } : {}), out: same || foreign, note: foreign ? 'foreign' : lump && !same ? 'card' : null };
  });
}

// ---------- The whole family file. A month that was read only from its middle is left out ----------
export function toEco(raw, rules, since = '') {
  const at = raw.at, entry = data => ({ data, syncedAt: at, attemptedAt: at, error: null }), assets = raw.assets, months = new Map(), budgets = {};
  for (const { month, note, ...t } of prepare(raw, rules)) { const m = months.get(month) || { list: [], notes: {} }; months.set(month, m); m.list.push(t); if (note) m.notes[note] = (m.notes[note] || 0) + 1; }
  for (const [month, { list, notes }] of months) if (month >= since && month + '-01' >= (raw.from || '')) budgets[month] = entry({ ...budget(list, rules, month, at), provider: 'moneytor', notes });
  const sum = (list, key) => list.reduce((n, r) => n + number(r[key]), 0), day = value => value ? String(value).slice(0, 10) : null;
  const loans = assets.filter(a => a.form === 'debt' && a.debtType !== 'mortgage' && !(a.routes || []).every(r => !number(r.interest) && number(r.months) <= 1)).map(a => {
    const left = sum(a.routes, 'remainder'), longest = Math.max(...a.routes.map(r => number(r.months))), start = day(a.startDate);
    return { id: String(a.id), type: 'LOAN', bankIdentifier: a.bank, name: a.name, product: a.name, startDate: start, endDate: start && longest ? shiftMonth(start.slice(0, 7), longest) + start.slice(7) : null, originalAmount: sum(a.routes, 'originalSum'), currentBalance: left, balanceCurrency: a.currency, balanceReferenceDate: a.updatedAt,
      combinedRate: left ? a.routes.reduce((n, r) => n + number(r.interest) * number(r.remainder), 0) / left : number(a.routes[0].interest), nextPaymentAmount: sum(a.routes, 'pay') || null };
  });
  const bank = assets.filter(a => a.form === 'bank'), saving = a => a.kind === 'saving';
  return { budgets, sections: {
    balances: entry({ balances: bank.filter(a => !saving(a)).map(a => ({ source: a.bank, accountNickname: null, accountNumberHash: a.account, balance: number(a.amount), currency: a.currency, lastUpdated: a.updatedAt, overdraftLimit: null, availableOverdraft: null })).filter(a => a.currency === 'ILS') }),
    loans: entry({ loans }),
    savings: entry({ savings: bank.filter(saving).map(a => ({ id: String(a.id), bankIdentifier: a.bank, name: a.name, product: a.name, startDate: day(a.startDate), endDate: day(a.endDate), combinedRate: number(a.interest), balanceAmount: number(a.amount), balanceCurrency: a.currency, balanceReferenceDate: a.updatedAt })) }),
    investments: entry({ investments: assets.filter(a => a.form === 'share').map(a => ({ bankIdentifier: a.bank, createdAt: a.updatedAt, investmentAccount: { id: String(a.id), name: a.name, balanceAmount: a.stocks?.length ? sum(a.stocks, 'shekels') : number(a.amount), balanceCurrency: 'ILS', balanceReferenceDate: a.updatedAt },
      positions: (a.stocks || []).map(s => ({ name: s.name, unitsNumber: number(s.amount), externalIdentifier: '', averageBuyingPrice: { amount: s.price, currency: s.currency }, estimatedCurrentValue: { amount: { amount: number(s.worth), currency: s.currency }, evaluationDate: a.updatedAt } })) })) }) } };
}

// ---------- Before the switch: both companies hold the same months, so Moneytor's spelling is learned from RiseUp's answers ----------
export function compare(raw, sorted, from = '') {
  const open = prepare(raw, null).filter(t => !t.out && !t.note), pairs = [], missing = [];
  for (const [t, category] of sorted.filter(([month]) => month >= from).flatMap(([, month]) => rows(month))) {
    const at = open.map((o, i) => [days(o.transactionDate, t.transactionDate), i]).filter(([gap, i]) => gap <= 3 && Math.abs(money(open[i]) - money(t)) < .01).sort((a, b) => a[0] - b[0])[0];
    if (at) pairs.push([open.splice(at[1], 1)[0], t, category]); else missing.push([t, category]);
  }
  return { pairs, missing, extra: open };
}
export function adapt(pairs, sorted) {
  const rules = learn(sorted.map(([, month]) => month)), seen = new Map(), names = {};
  for (const [mine, theirs, category] of pairs) for (const key of new Set(keysOf(mine))) seen.set(key, [...(seen.get(key) || []), [Math.abs(money(mine)), category, theirs]]);
  for (const [key, list] of seen) {
    const top = new Map(); for (const [, , t] of list) { const k = name(t.businessName); top.set(k, [...(top.get(k) || []), t]); }
    const best = [...top.values()].sort((a, b) => b.length - a.length)[0];
    // One merchant behind this spelling: use its name. Several (a plain "transfer"): only the category is learned.
    if (best.length >= .8 * list.length) names[key] = { name: best[0].businessName, label: best[0].expense };
    const taught = list.filter(([, category, t]) => !refund(t, category)); if (!rules.merchants[key] && taught.length) rules.merchants[key] = rule(taught);
  }
  return { ...rules, names };
}
