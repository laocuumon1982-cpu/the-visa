// Phần lõi chạy ngay trên iPhone: cùng cách tính và cùng tập lệnh với bản PC (logic.go, store.go, fixed.go, sync.go).
(() => {
'use strict';
const KEY = 'qltv', MAX = 1e12, enc = new TextEncoder(), dec = new TextDecoder();
const fail = m => { throw Error(m) };
let D, unlocked = false, gen = 0, err = '', cloud = null, lastId = 0;

// ---- ngày và kỳ ----
const p2 = n => String(n).padStart(2, '0');
const today = () => window.TEST_TODAY || (d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()))(new Date());
const cStr = c => String(Math.floor(c / 12)).padStart(4, '0') + '-' + p2(c % 12 + 1);
const cNum = s => { const m = /^(\d{4})-(\d\d)$/.exec(s); if (!m || +m[2] < 1 || +m[2] > 12) fail('kỳ không hợp lệ'); return +m[1] * 12 + +m[2] - 1 };
const dayIn = (c, d) => { const y = Math.floor(c / 12), m = c % 12 + 1; return cStr(c) + '-' + p2(Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate())) };
const addDay = (s, n) => new Date(Date.parse(s) + n * 864e5).toISOString().slice(0, 10);
const okDate = s => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) && new Date(Date.parse(s)).toISOString().slice(0, 10) === s && s >= '2000' && s < '2101';
const closeD = (k, c) => dayIn(c, k.statementDay), dueD = (k, c) => dayIn(k.dueDay > k.statementDay ? c : c + 1, k.dueDay);
const cycleOf = (k, s) => { const c = cNum(s.slice(0, 7)); return s > closeD(k, c) ? c + 1 : c };

function span(i) {
  const from = cNum(i.start); let to = from + i.months;
  if (i.settled) { const s = cNum(i.settled); if (s < to) to = Math.max(s, from) }
  return [from, to];
}
function build(k, txs, insts, pays, banks, now) {
  const open = cycleOf(k, now); let lo = open - 1, hi = open;
  const grow = c => { lo = Math.min(lo, c); hi = Math.max(hi, c) };
  const v = { ...k, rows: [], txs, insts, open: cStr(open), next: '', debt: 0, spendYear: 0, spendAll: 0 };
  const spend = {}, parts = {}, payBy = {}, done = new Set();
  for (const t of txs) {
    const c = cycleOf(k, t.date); grow(c); spend[c] = (spend[c] || 0) + t.amount;
    t.cycle = cStr(c); t.due = dueD(k, c); v.spendAll += t.amount;
    if (t.date.slice(0, 4) === now.slice(0, 4)) v.spendYear += t.amount;
  }
  for (const i of insts) { const [a, b] = span(i); for (let c = a; c < b; c++) { grow(c); (parts[c] ||= []).push({ name: i.name, no: i.before + c - a + 1, of: i.before + i.months, amount: i.monthly }) } }
  for (const p of pays) { const c = cNum(p.cycle); grow(c); (payBy[c] ||= []).push(p) }
  for (const c in banks) grow(+c);
  let carry = 0; const sum = l => l.reduce((a, x) => a + x.amount, 0);
  for (let c = lo; c <= hi; c++) {
    const r = { cycle: cStr(c), from: addDay(closeD(k, c - 1), 1), close: closeD(k, c), due: dueD(k, c), daysLeft: 0, spend: spend[c] || 0, inst: 0, parts: parts[c] || [], computed: 0, bank: null, total: 0, credit: carry, paid: 0, pays: payBy[c] || [], remain: 0, status: '' };
    r.daysLeft = Math.round((Date.parse(r.due) - Date.parse(now)) / 864e5);
    r.inst = sum(r.parts); r.paid = sum(r.pays); r.total = r.computed = r.spend + r.inst;
    if (c in banks) { r.bank = r.total = banks[c]; r.credit = 0 }
    const bal = r.total - r.credit - r.paid; r.remain = Math.max(bal, 0); carry = Math.max(-bal, 0);
    r.status = c > open ? 'future' : c === open ? 'open' : r.remain === 0 ? 'paid' : r.daysLeft < 0 ? 'overdue' : 'due';
    if (c < open && (r.remain === 0 && (r.total !== 0 || r.paid !== 0) || r.daysLeft < 0)) done.add(c);
    if (!v.next && (c < open && r.remain > 0 || c === open)) v.next = r.cycle;
    v.debt += r.remain; v.rows.push(r);
  }
  for (const i of insts) {
    const [a, b] = span(i); i.firstDue = dueD(k, a); i.lastDue = dueD(k, Math.max(b - 1, a)); i.left = i.leftSum = i.settle = 0;
    for (let c = a; c < b; c++) { if (!done.has(c)) { i.left++; i.leftSum += i.monthly } if (c >= open) i.settle += i.monthly }
  }
  v.insts = [...insts.filter(i => i.left > 0), ...insts.filter(i => !i.left)];
  return v;
}

// ---- kho dữ liệu: recs[uid] = [mốc sửa, đã xóa, dữ liệu], giống hệt gói đồng bộ ----
const COLS = {
  tx: ['card', 'date', 'note', 'amount'], inst: ['card', 'name', 'monthly', 'months', 'start', 'settled', 'before'],
  pay: ['card', 'cycle', 'date', 'amount'], fix: ['name', 'amount', 'day', 'start', 'ended'], fm: ['amount', 'note', 'state', 'date'], bank: ['amount'],
};
const save = d => { try { localStorage.setItem(KEY, JSON.stringify(d)) } catch (e) { fail('Máy hết chỗ lưu, chưa ghi được.') } D = d };
const clone = () => ({ ...D, recs: { ...D.recs } });
const put = (d, u, data) => { const o = d.recs[u]; d.recs[u] = [Math.max(Date.now(), o ? o[0] + 1 : 0), data === null, data] };
const live = u => { const r = D.recs[u]; return r && !r[1] ? r[2] : null };
const newId = () => lastId = Math.max(Date.now() * 1000 + Math.floor(Math.random() * 1000), lastId + 1);
function list(kind) {
  const out = [], cols = COLS[kind], pre = kind + ':';
  for (const u in D.recs) if (u.startsWith(pre) && !D.recs[u][1]) {
    const key = u.slice(pre.length), i = key.lastIndexOf(':'), o = {}; cols.forEach((c, n) => o[c] = D.recs[u][2][n]);
    if (kind === 'fm') { o.id = +key.slice(0, i); o.month = key.slice(i + 1) }
    else if (kind === 'bank') { o.card = key.slice(0, i); o.cycle = key.slice(i + 1) }
    else o.id = +key;
    out.push(o);
  }
  return out.sort((a, b) => a.id - b.id);
}
function cards() {
  const l = Object.keys(D.recs).filter(u => u.startsWith('card:') && !D.recs[u][1]).map(u => { const [name, statementDay, dueDay, limit] = D.recs[u][2]; return { id: u.slice(5), name, statementDay, dueDay, limit } });
  const o = live('cfg:order') || [], pos = c => { const i = o.indexOf(c.id); return i < 0 ? o.length : i };
  return l.sort((a, b) => pos(a) - pos(b) || (a.id < b.id ? -1 : 1));
}
function init() {
  const s = localStorage.getItem(KEY);
  if (s) { D = JSON.parse(s); return }
  // Dữ liệu mẫu có mốc 0: nối đồng bộ vào kho đã có dữ liệu thì tự bỏ.
  const recs = { 'card:sacombank': [0, false, ['Sacombank', 23, 16, 0]], 'cfg:order': [0, false, ['sacombank']] };
  ['Điện', 'Nước', 'Internet', 'Nạp điện thoại', 'Khám bệnh', 'Học phí', 'Học thêm'].forEach((n, i) => recs['fix:' + (i + 1)] = [0, false, [n, 0, 0, today().slice(0, 7), '']]);
  save({ recs, pass: '', sync: null, last: 0 });
}

// ---- mật khẩu và mã hóa ----
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array(s.match(/../g).map(x => parseInt(x, 16)));
async function pbk(pass, salt, iter, len) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: iter }, k, len * 8);
}
const hashPass = async (p, salt) => salt + ':' + hex(await pbk(p, salt, 200000, 32));
const newPass = async p => { if ([...p].length < 4) fail('Mật khẩu phải có ít nhất 4 ký tự.'); return hashPass(p, hex(crypto.getRandomValues(new Uint8Array(8)))) };
const okPass = async p => await hashPass(p, D.pass.split(':')[0]) === D.pass;
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s) };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const aes = key => crypto.subtle.importKey('raw', unhex(key).slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);

// ---- đồng bộ ----
async function call(url, body) {
  let t, j;
  const c = new AbortController(), h = setTimeout(() => c.abort(), 45000);
  try { t = await (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: c.signal })).text() }
  catch (e) { fail(navigator.onLine === false ? 'đang mất mạng' : 'không kết nối được Google, kiểm tra mạng hoặc quyền Anyone của Apps Script') }
  finally { clearTimeout(h) }
  try { j = JSON.parse(t) } catch (e) { fail('link Apps Script không trả lời đúng. Kiểm tra lại bước triển khai: Who has access phải là Anyone') }
  if (j.error) fail(j.error === 'auth' ? 'mật khẩu đồng bộ chưa đúng' : 'Apps Script báo lỗi: ' + j.error);
  return j;
}
async function getCloud(s, known) {
  const r = await call(s.url, { a: 'get', token: s.key.slice(64), rev: known });
  if (r.same) return null;
  if (!r.blob) return { rev: r.rev, recs: {} };
  const raw = unb64(r.blob); let p;
  try { p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await aes(s.key), raw.slice(12)) } catch (e) { fail('không giải mã được dữ liệu trên Drive') }
  return { rev: r.rev, recs: JSON.parse(dec.decode(p)) };
}
function merge() {
  const d = clone(), R = cloud.recs; let took = false, need = false;
  for (const u in R) {
    const r = R[u], l = d.recs[u];
    if (!l || r[0] > l[0] || r[0] === l[0] && (r[1] !== l[1] || JSON.stringify(r[2]) !== JSON.stringify(l[2]))) { d.recs[u] = r; took = true }
  }
  for (const u in d.recs) if (!R[u] || d.recs[u][0] > R[u][0]) need = true;
  if (!Object.keys(d.recs).some(u => u.startsWith('card:') && !d.recs[u][1])) { // 2 máy cùng xóa thẻ: giữ lại 1 thẻ
    const c = cards()[0]; if (c) { put(d, 'card:' + c.id, [c.name, c.statementDay, c.dueDay, c.limit]); need = took = true }
  }
  if (took) { save(d); gen++ }
  return need;
}
let running = null, again = false;
async function once() {
  try {
    for (let t = 0; t < 6; t++) {
      const s = D.sync; if (!s) return;
      const c = await getCloud(s, cloud ? cloud.rev : -1); if (D.sync !== s) return;
      if (c) cloud = c;
      if (merge()) {
        const recs = D.recs, iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(s.key), enc.encode(JSON.stringify(recs))));
        const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
        const w = await call(s.url, { a: 'put', token: s.key.slice(64), rev: cloud.rev, blob: b64(all) }); if (D.sync !== s) return;
        if (w.conflict) { cloud = null; continue }
        cloud = { rev: w.rev, recs };
      }
      err = ''; save({ ...D, last: Date.now() }); return;
    }
    fail('hai máy đang ghi cùng lúc, lát nữa tự thử lại');
  } catch (e) { err = e.message; throw e }
}
function sync() { // mỗi lúc chỉ 1 lượt; có thay đổi giữa chừng thì chạy thêm lượt nữa
  if (running) { again = true; return running }
  return running = (async () => { try { do { again = false; await once() } while (again) } finally { running = null } })();
}
let timer;
const kick = (ms = 700) => { if (D.sync) { clearTimeout(timer); timer = setTimeout(() => sync().catch(() => {}), ms) } };
async function connect(q) {
  const url = (q.url || '').trim();
  if (!/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(url)) fail('link phải có dạng https://script.google.com/macros/s/.../exec');
  if ([...q.pass].length < 8) fail('mật khẩu đồng bộ phải có ít nhất 8 ký tự');
  const h = await call(url, { a: 'hello' }); if (!h.salt) fail('link này không phải script đồng bộ của tool');
  const s = { url, key: hex(await pbk(q.pass, 'QLTV|' + h.salt, 300000, 64)) };
  const c = await getCloud(s, -1), d = clone(), has = Object.keys(c.recs).length > 0;
  for (const u in d.recs) {
    if (has && d.recs[u][0] === 0 && !c.recs[u]) delete d.recs[u]; // dữ liệu mẫu chưa đụng tới
    else d.recs[u] = [1, d.recs[u][1], d.recs[u][2]];              // dữ liệu có sẵn trên mây được ưu tiên
  }
  d.sync = s; cloud = null; save(d); await sync();
}
const info = () => ({ on: !!D.sync, url: D.sync ? D.sync.url : '', last: D.last || 0, err, gen });

// ---- lệnh ----
function act(a, q) {
  const d = clone(), t = today(), name = (q.name || '').trim(), amt = q.amount || 0, id = q.id;
  const nCycle = () => { const c = cNum(q.cycle); if (c < 24000 || c > 25200) fail('kỳ không hợp lệ') };
  const nAmt = () => { if (!(amt > 0 && amt <= MAX)) fail('số tiền phải lớn hơn 0') };
  const nDate = () => { if (!okDate(q.date)) fail('ngày không hợp lệ') };
  const order = l => put(d, 'cfg:order', l);
  if (a === 'card.save') {
    const c = [name, q.statementDay, q.dueDay, q.limit || 0];
    if (!name) fail('chưa nhập tên thẻ');
    if (!(c[1] >= 1 && c[1] <= 31 && c[2] >= 1 && c[2] <= 31)) fail('ngày sao kê và hạn đóng phải từ 1 đến 31');
    if (c[1] === c[2]) fail('ngày sao kê và hạn đóng không được trùng nhau');
    if (c[3] < 0 || c[3] > MAX) fail('hạn mức không hợp lệ');
    const cid = q.card || 'the-' + Date.now(); if (q.card && !live('card:' + cid)) fail('không tìm thấy thẻ');
    if (!q.card) order([...cards().map(x => x.id), cid]);
    put(d, 'card:' + cid, c); return save(d);
  }
  if (a.startsWith('fixed.')) {
    cNum(q.cycle); if (amt < 0 || amt > MAX) fail('số tiền không hợp lệ');
    const f = id ? live('fix:' + id) : null; if (id && !f) fail('không tìm thấy khoản này');
    if (a === 'fixed.save') {
      const u = q.dueDay || 0; if (!name) fail('chưa nhập tên khoản'); if (u < 0 || u > 31) fail('ngày đóng phải từ 1 đến 31, hoặc để trống');
      put(d, 'fix:' + (id || newId()), f ? [name, amt, u, f[3], f[4]] : [name, amt, u, q.cycle, '']);
    } else if (a === 'fixed.end') put(d, 'fix:' + id, [f[0], f[1], f[2], f[3], q.cycle]);
    else if (a === 'fixed.month') {
      if (!['', 'paid', 'skip'].includes(q.state)) fail('trạng thái không hợp lệ');
      if (q.state === 'paid' && !amt) fail('Nhập số tiền trước rồi mới đánh dấu đã trả');
      const u = 'fm:' + id + ':' + q.cycle, o = live(u);
      put(d, u, [amt, name, q.state, q.state === 'paid' ? (o && o[2] === 'paid' ? o[3] : t) : '']);
    } else fail('lệnh không hợp lệ: ' + a);
    return save(d);
  }
  const c = cards(), k = c.find(x => x.id === q.card); if (!k) fail('không tìm thấy thẻ');
  const own = (kind, i) => { const r = live(kind + ':' + i); if (!r || r[0] !== k.id) fail('không tìm thấy dòng này, có thể máy kia vừa xóa'); return r };
  if (a === 'card.first') order([k.id, ...c.filter(x => x !== k).map(x => x.id)]);
  else if (a === 'card.delete') {
    if (c.length === 1) fail('phải giữ lại ít nhất 1 thẻ');
    for (const kind of ['tx', 'inst', 'pay']) for (const x of list(kind)) if (x.card === k.id) put(d, kind + ':' + x.id, null);
    for (const x of list('bank')) if (x.card === k.id) put(d, 'bank:' + k.id + ':' + x.cycle, null);
    put(d, 'card:' + k.id, null); order(c.filter(x => x !== k).map(x => x.id));
  } else if (a === 'tx.save') {
    nDate(); if (!amt || Math.abs(amt) > MAX) fail('chưa nhập số tiền'); if (id) own('tx', id);
    put(d, 'tx:' + (id || newId()), [k.id, q.date, name || (amt < 0 ? 'Hoàn tiền' : 'Chi tiêu'), amt]);
  } else if (a === 'inst.save') {
    if (!name) fail('chưa nhập tên món trả góp'); nAmt(); nCycle(); const b = q.before || 0;
    if (!(b >= 0 && q.months >= 1 && b + q.months <= 120)) fail('kỳ hiện tại không được lớn hơn tổng số kỳ (tối đa 120)');
    const o = id ? own('inst', id) : null;
    put(d, 'inst:' + (id || newId()), [k.id, name, amt, q.months, q.cycle, o ? o[5] : '', b]);
  } else if (a === 'inst.settle') {
    nAmt(); const o = own('inst', id); if (o[5]) fail('món này đã tất toán rồi');
    put(d, 'inst:' + id, [...o.slice(0, 5), cStr(cycleOf(k, t)), o[6]]);
    put(d, 'tx:' + newId(), [k.id, t, 'Tất toán trả góp: ' + o[1], amt]);
  } else if (a === 'pay.add') { nDate(); nAmt(); nCycle(); put(d, 'pay:' + newId(), [k.id, q.cycle, q.date, amt]) }
  else if (a === 'bank.set') {
    nCycle(); const u = 'bank:' + k.id + ':' + q.cycle;
    if (amt) { nAmt(); put(d, u, [amt]) } else if (live(u)) put(d, u, null);
  } else if (/^(tx|inst|pay)\.delete$/.test(a)) { const kind = a.split('.')[0]; if (live(kind + ':' + id)) { own(kind, id); put(d, kind + ':' + id, null) } }
  else fail('lệnh không hợp lệ: ' + a);
  save(d);
}
function state() {
  const t = today(), tx = list('tx').sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id), ins = list('inst'), pay = list('pay').sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id), bk = list('bank');
  const of = (l, k) => l.filter(x => x.card === k.id).map(({ card, ...x }) => x);
  return { today: t, sync: info(), fixed: list('fix'), months: list('fm').sort((a, b) => a.month < b.month ? -1 : a.month > b.month ? 1 : 0),
    cards: cards().map(k => build(k, of(tx, k), of(ins, k), of(pay, k), Object.fromEntries(of(bk, k).map(b => [cNum(b.cycle), b.amount])), t)) };
}
window.LOCAL = async (a, q) => {
  if (!D) init();
  if (a === 'lock') unlocked = false;
  else if (a === 'unlock') {
    if (!D.pass) { const h = await newPass(q.pass); save({ ...D, pass: h }); navigator.storage?.persist?.().catch(() => {}) }
    else if (!await okPass(q.pass)) fail('Mật khẩu chưa đúng.');
    unlocked = true; kick(0);
  }
  if (!unlocked) return { locked: true, fresh: !D.pass };
  if (a === 'gen') return info();
  if (a === 'sync.kick') { kick(0); return info() }
  if (a === 'sync.now') await sync();
  else if (a === 'sync.connect') await connect(q);
  else if (a === 'sync.off') { cloud = null; err = ''; save({ ...D, sync: null }) }
  else if (a === 'pass.set') { if (!await okPass(q.pass)) fail('mật khẩu hiện tại chưa đúng'); const h = await newPass(q.newPass); save({ ...D, pass: h }) }
  else if (a !== 'state' && a !== 'unlock' && a !== 'lock') { act(a, q); kick() }
  return state();
};
setInterval(() => { if (!document.hidden && unlocked) kick(0) }, 60000);
// Rời app quá 5 phút thì khóa lại.
let hid = 0;
document.addEventListener('visibilitychange', () => { if (document.hidden) hid = Date.now(); else if (hid && Date.now() - hid > 3e5 && unlocked) { unlocked = false; location.reload() } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
})();
