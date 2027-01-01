// Keeps Eco's split of expenses into categories independent of the company the data comes from.
// One copy for the Mac (node), for GitHub and for the phone, so nothing here may use files or names of real people or shops.
//   learn()    reads months already sorted by RiseUp and remembers where each merchant goes
//   classify() gives one plain transaction its Eco category
//   budget()   turns plain transactions of any provider into the month the screens already read
// The method in words: CATEGORIES.md
export const FIXED = 'קבועות', OTHER = 'משתנות אחרות', OUT = 'מחוץ לתזרים', SAVING = 'השקעה וחיסכון', LOANS = 'הלוואות', INCOME = 'הכנסות';
// RiseUp keeps these two outside its own fixed total; the same rule lives in cashflowRows (connected.jsx).
const OWN_LINE = { 'הלוואה': LOANS, 'השקעה וחיסכון': SAVING };
// Words another company may use for the same thing. Used only when the merchant itself is not known.
const WORDS = [
  ['סופר', /סופר|מכולת|כלכלה|מזון|groceries|supermarket/i],
  ['אוכל בחוץ', /מסעד|אוכל בחוץ|בתי קפה|קפה|משלוחי|restaurant|dining|coffee/i],
  ['תחבורה ציבורית', /תחבורה ציבורית|רכבת|אוטובוס|מונית|public transport|transit/i],
  ['רכב', /רכב|דלק|חני|חנייה|fuel|parking|\bcar\b/i],
  ['פארמה וטיפוח', /פארמ|טיפוח|קוסמטיקה|pharm|beauty/i],
  ['ביגוד והנעלה', /ביגוד|הנעלה|אופנה|cloth|fashion|shoes/i],
  [FIXED, /ביטוח|תקשורת|ארנונה|חשמל|מים|גז|משכנתא|דיגיטל|מנוי|insurance|utilities|mortgage|subscription/i],
];
const OWN_MONEY = /פקדון|פיקדון|ני.?ע|העברה (?:לח\.?נוסף|מהחשבון|מיידית)|החזרת? (?:חיוב|עמלת)/;

// One spelling per merchant: no quotes, no running numbers, no branch or order codes.
export const name = text => String(text || '').replace(/["'״׳`”“?]/g, '').toLowerCase()
  .replace(/(?<![a-zא-ת])[a-z]*\d[\p{L}\p{N}_-]*/gu, ' ').replace(/[\s,.\-*()|:]+/g, ' ').trim();
export const money = t => (t.billingAmount || 0) - (t.incomeAmount || 0);
// The family's own money coming back: a deposit that was withdrawn, or a transfer from one of their own names.
// A name counts with its surname, or when two of them appear together. Banks cut the last letter of long texts. Mirrors ecoOwnMoney in eco-budget.jsx.
const DEPOSIT = /(?:משיכת|פי?רעון|פדיון) פי?קדון/, REAL_INCOME = /שיק|צ.?ק|משכורת|קצב|מזומן/;
export function ownName(text, family = []) {
  text = String(text || '').replace(/[\s\d.,-]+$/, ''); const seen = family.map(full => String(full).split(/\s+/)).filter(([first]) => first.length > 2 && (text.includes(first) || (first.length > 3 && text.endsWith(first.slice(0, -1)))));
  return seen.length > 1 || seen.some(full => full.length > 1 && text.includes(full.at(-1)));
}
// RiseUp lists money returned to a credit card as income. It is a refund of a purchase.
export const refund = (t, category) => category === INCOME && t.sourceType === 'creditCard';
const count = list => { const seen = new Map(); for (const item of list) seen.set(item, (seen.get(item) || 0) + 1); return [...seen].sort((a, b) => b[1] - a[1]); };

// The category the screens show for a transaction that RiseUp already placed. Mirrors cashflowRows in connected.jsx.
function place(envelope, t) {
  const tracking = envelope.details?.trackingCategory?.name;
  if (tracking) return { 'כלכלה': 'סופר', '__saving-hidden-category__': SAVING }[tracking] || tracking;
  return envelope.type === 'fixed' ? OWN_LINE[t.expense] || FIXED : OTHER;
}
// [transaction, category] for a whole month, including income and what stays outside the cash flow.
export const rows = month => [
  ...(month.envelopes || []).flatMap(e => (e.actuals || []).map(t => [t, e.type === 'variableIncome' || (e.originalAmount || 0) < 0 ? INCOME : place(e, t)])),
  ...(month.excluded || []).map(t => [t, OUT])];

// Some merchants go to two categories by size (fuel against a snack at the same station).
function split(list) {
  const seen = [...list].sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)), n = seen.length; let best = [0, null]; if (n < 8) return null;
  const plain = count(seen.map(s => s[1]))[0][1] / n;
  for (let i = 3; i < n - 2; i++) {
    const [low, high] = [seen.slice(0, i), seen.slice(i)].map(part => count(part.map(s => s[1]))[0]), score = (low[1] + high[1]) / n;
    if (low[0] !== high[0] && seen[i - 1][0] < seen[i][0] && score > best[0]) best = [score, [Math.round((seen[i - 1][0] + seen[i][0]) * 50) / 100, low[0], high[0]]];
  }
  return best[0] >= Math.max(.75, plain + .05) ? best[1] : null;
}
export function rule(seen) {
  const top = count(seen.map(s => s[1])), [category, times] = top.find(c => c[1] === top[0][1] && c[0] !== OUT) || top[0], bySize = split(seen);
  return { category, sure: Math.round(times / seen.length * 100) / 100, times: seen.length, ...(bySize ? { bySize } : {}) };
}
export function learn(budgets) {
  const merchants = new Map(), groups = new Map(), add = (map, key, item) => map.set(key, [...(map.get(key) || []), item]);
  for (const [t, category] of budgets.flatMap(rows)) { if (refund(t, category)) continue; add(merchants, name(t.businessName), [Math.abs(money(t)), category]); if (category !== INCOME && t.expense) add(groups, t.expense, category); }
  return { version: 1, merchants: Object.fromEntries([...merchants].map(([key, seen]) => [key, rule(seen)])),
    groups: Object.fromEntries([...groups].map(([key, list]) => [key, count(list)[0], list.length]).filter(([, top, all]) => top[1] >= .6 * all).map(([key, top]) => [key, top[0]])) };
}

// t: businessName, billingAmount or incomeAmount; if known also expense (the company's own label), hint (an Eco category for that label) and isInstallment.
export function classify(t, rules) {
  if (money(t) < 0 && (DEPOSIT.test(t.businessName) || ownName(t.businessName, rules.family))) return OUT;
  const category = find(t, rules);
  // A loan that was received, or a deposit that was withdrawn, is the family's own money and not a smaller payment.
  return money(t) < 0 && [LOANS, SAVING].includes(category) ? OUT : category;
}
function find(t, rules) {
  const known = rules.merchants[name(t.businessName + ' ' + (t.details || ''))] || rules.merchants[name(t.businessName)], label = String(t.expense || '');
  if (t.isInstallment) return FIXED;
  const sure = known?.bySize ? known.bySize[Math.abs(money(t)) < known.bySize[0] ? 1 : 2] : known?.category, coming = money(t) < 0;
  if (sure && (coming || sure !== INCOME)) return sure;
  if ((OWN_MONEY.test(String(t.businessName || '')) && !(coming && /ריבית/.test(t.businessName))) || (!coming && ownName(t.businessName, rules.family))) return OUT;
  const found = t.hint || rules.groups[label] || WORDS.find(([, words]) => words.test(label))?.[0] || OTHER;
  if (!coming) return found === INCOME ? OTHER : found;
  // Money coming in from an unknown source is income, unless it returns to a credit card or belongs to a spending category (then it is a refund).
  return t.sourceType !== 'creditCard' && [OTHER, FIXED, OUT].includes(found) ? INCOME : found;
}
// The same sum leaving one of the family's accounts and entering another within 3 days is not an expense.
function ownTransfers(list) {
  const found = new Set(), ins = list.filter(t => t.incomeAmount && t.hint !== INCOME && !REAL_INCOME.test(t.businessName)), day = t => Number(t.transactionDate.slice(8, 10));
  for (const out of list) {
    if (!out.billingAmount || out.sourceType === 'creditCard') continue;
    const back = ins.find(t => !found.has(t.transactionId) && t.source !== out.source && Math.abs(t.incomeAmount - out.billingAmount) < .01 && t.transactionDate.slice(0, 7) === out.transactionDate.slice(0, 7) && Math.abs(day(t) - day(out)) <= 3);
    if (back) { found.add(back.transactionId); found.add(out.transactionId); }
  }
  return found;
}
export function budget(list, rules, month, updated = null) {
  const moved = ownTransfers(list), groups = new Map(), excluded = [];
  for (const t of list) { const category = t.out || moved.has(t.transactionId) ? OUT : classify(t, rules); if (category === OUT) excluded.push(t); else groups.set(category, [...(groups.get(category) || []), t]); }
  const label = { [LOANS]: 'הלוואה', [SAVING]: 'השקעה וחיסכון' };
  const envelope = ([category, actuals]) => category === INCOME ? { type: 'variableIncome', actuals } : category === OTHER ? { type: 'variable', actuals }
    : [FIXED, LOANS, SAVING].includes(category) ? { type: 'fixed', originalAmount: Math.max(0, actuals.reduce((n, t) => n + money(t), 0)), actuals: actuals.map(t => ({ ...t, expense: label[category] || (OWN_LINE[t.expense] ? '' : t.expense) })) }
      : { type: 'trackingCategory', originalAmount: 0, details: { trackingCategory: { name: category, trackingCategoryType: 'custom' } }, actuals };
  return { budgetDate: month, lastUpdatedAt: updated, excluded, envelopes: [...groups].map(envelope) };
}
