// ทดสอบตัวหาส่วนที่เปลี่ยน + ตัวบันทึกแบบเรียงคิว (ไม่ต้องใช้ฐานข้อมูล)
// รัน: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSnapshot, computeChanges, createSyncer } from '../src/lib/changeset.js';

const p = (id, extra = {}) => ({ id, barcode: id, name: 'สินค้า ' + id, price: 10, cost: 5, stock: 10, ...extra });
const t = (id, extra = {}) => ({ id, date: '2026-12-22T10:00:00Z', totalAmount: 10, items: [], ...extra });
const base = () => ({
  products: [p('a'), p('b'), p('c')],
  transactions: [t('t1'), t('t2')],
  receiptSettings: { storeName: 'ร้าน' },
  customerDisplaySettings: {},
  soundSettings: {},
  posSettings: {},
});

test('ไม่มีอะไรเปลี่ยน → ไม่ต้องบันทึก', () => {
  const d = base();
  assert.equal(computeChanges(createSnapshot(d), d), null);
});

test('สแกนสินค้า (สต็อกเปลี่ยน 1 รายการ) → ส่งไปแค่สินค้านั้น ไม่ส่งประวัติการขาย', () => {
  const d = base();
  const snap = createSnapshot(d);
  const next = { ...d, products: d.products.map(x => (x.id === 'b' ? { ...x, stock: 9 } : x)) };
  const ch = computeChanges(snap, next);
  assert.deepEqual(ch.productsUpsert.map(x => x.id), ['b']);
  assert.equal(ch.transactionsUpsert, undefined);
  assert.equal(ch.productIdsDelete, undefined);
});

test('ขายเสร็จ → ส่งเฉพาะบิลใหม่', () => {
  const d = base();
  const snap = createSnapshot(d);
  const ch = computeChanges(snap, { ...d, transactions: [...d.transactions, t('t3')] });
  assert.deepEqual(ch.transactionsUpsert.map(x => x.id), ['t3']);
});

test('ยกเลิกบิล → ส่งบิลที่แก้ + สินค้าที่คืนสต็อก ในก้อนเดียวกัน', () => {
  const d = base();
  const snap = createSnapshot(d);
  const next = {
    ...d,
    transactions: d.transactions.map(x => (x.id === 't1' ? { ...x, voided: true } : x)),
    products: d.products.map(x => (x.id === 'a' ? { ...x, stock: 11 } : x)),
  };
  const ch = computeChanges(snap, next);
  assert.deepEqual(ch.transactionsUpsert.map(x => x.id), ['t1']);
  assert.deepEqual(ch.productsUpsert.map(x => x.id), ['a']);
});

test('ลบสินค้า → ส่งรหัสที่ต้องลบ', () => {
  const d = base();
  const snap = createSnapshot(d);
  const ch = computeChanges(snap, { ...d, products: d.products.filter(x => x.id !== 'c') });
  assert.deepEqual(ch.productIdsDelete, ['c']);
  assert.equal(ch.productsUpsert, undefined);
});

test('เปลี่ยนการตั้งค่า → ส่งเฉพาะหมวดนั้น', () => {
  const d = base();
  const snap = createSnapshot(d);
  const ch = computeChanges(snap, { ...d, soundSettings: { volume: 1 } });
  assert.deepEqual(Object.keys(ch.settings), ['soundSettings']);
});

test('ตัวบันทึก: ยังไม่ init (โหลดข้อมูลไม่สำเร็จ) → ไม่บันทึกอะไรเลย', async () => {
  let calls = 0;
  const s = createSyncer({ getData: base, apply: async () => { calls++; return { success: true }; } });
  await s.sync();
  assert.equal(calls, 0);
});

test('ตัวบันทึก: บันทึกแล้วจะไม่ส่งซ้ำ', async () => {
  let data = base();
  const sent = [];
  const s = createSyncer({ getData: () => data, apply: async (ch) => { sent.push(ch); return { success: true }; } });
  s.init(data);
  data = { ...data, transactions: [...data.transactions, t('t3')] };
  await s.sync();
  await s.sync();
  assert.equal(sent.length, 1);
  assert.equal(s.hasPending(), false);
});

test('ตัวบันทึก: แก้หลายครั้งระหว่างกำลังบันทึก → ไม่มีอะไรตกหล่น และบันทึกเรียงลำดับ', async () => {
  let data = base();
  const sent = [];
  let release;
  const s = createSyncer({
    getData: () => data,
    apply: (ch) => new Promise((resolve) => { sent.push(ch); release = () => resolve({ success: true }); }),
  });
  s.init(data);
  data = { ...data, transactions: [...data.transactions, t('t3')] };
  const first = s.sync();
  // ระหว่างที่ก้อนแรกยังบันทึกไม่เสร็จ มีการขายอีก 2 บิล
  data = { ...data, transactions: [...data.transactions, t('t4')] };
  s.sync();
  data = { ...data, transactions: [...data.transactions, t('t5')] };
  s.sync();
  assert.equal(sent.length, 1, 'ต้องรอก้อนแรกเสร็จก่อน ไม่ส่งซ้อนกัน');
  release(); // ก้อนแรก (t3) เสร็จ → ระบบส่งก้อนถัดไปต่อเอง
  await new Promise(r => setImmediate(r));
  assert.equal(sent.length, 2, 'บิลที่ขายระหว่างรอ ถูกรวมเป็นก้อนถัดไป');
  release();
  await first;
  await s.flush();
  const ids = sent.flatMap(ch => (ch.transactionsUpsert || []).map(x => x.id));
  assert.deepEqual(ids, ['t3', 't4', 't5']);
  assert.equal(s.hasPending(), false);
});

test('ตัวบันทึก: บันทึกไม่สำเร็จ → แจ้งเตือน และลองใหม่จนสำเร็จ ข้อมูลไม่หาย', async () => {
  let data = base();
  let fail = true;
  const errors = [];
  const saved = [];
  const s = createSyncer({
    getData: () => data,
    apply: async (ch) => (fail ? { success: false, error: 'disk full' } : (saved.push(ch), { success: true })),
    onError: (m) => errors.push(m),
    retryMs: 10,
  });
  s.init(data);
  data = { ...data, transactions: [...data.transactions, t('t3')] };
  await s.sync();
  assert.deepEqual(errors, ['disk full']);
  assert.equal(s.hasPending(), true, 'ยังไม่ถือว่าบันทึกแล้ว');
  fail = false;
  await new Promise(r => setTimeout(r, 30));
  await s.flush();
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].transactionsUpsert.map(x => x.id), ['t3']);
  assert.equal(s.hasPending(), false);
});

test('ตัวบันทึก: apply โยน error → นับเป็นบันทึกไม่สำเร็จ ไม่ทำให้โปรแกรมพัง', async () => {
  let data = base();
  const errors = [];
  const s = createSyncer({
    getData: () => data,
    apply: async () => { throw new Error('ipc closed'); },
    onError: (m) => errors.push(m),
    retryMs: 100000,
  });
  s.init(data);
  data = { ...data, soundSettings: { x: 1 } };
  await s.sync();
  assert.deepEqual(errors, ['ipc closed']);
  assert.equal(s.hasPending(), true);
});
