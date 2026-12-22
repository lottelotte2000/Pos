// ทดสอบการบันทึกลงฐานข้อมูล SQLite จริง (electron/db.js)
// better-sqlite3 ต้องถูก build ให้ตรงกับตัวที่รัน:
//   - รันด้วย Electron (แนะนำ): npm run test:db
//   - รันด้วย Node: ต้องมี better-sqlite3 สำหรับ Node (npm rebuild better-sqlite3)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as db from '../electron/db.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-db-test-'));
db.initDb(dir);
test.after(() => { db.closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

const prod = (id, stock = 10) => ({ id, barcode: 'B' + id, name: 'สินค้า ' + id, price: 20, cost: 15, stock });
const tx = (id, extra = {}) => ({
  id, date: new Date().toISOString(), totalAmount: 40, paymentMethod: 'cash', cashierId: 'u1', cashierName: 'สมชาย',
  cashReceived: 100, changeAmount: 60, items: [{ id: 'p1', name: 'สินค้า p1', price: 20, cost: 15, quantity: 2 }], ...extra,
});
const stockOf = (id) => db.getAppData().products.find(p => p.id === id)?.stock;

test('เขียนลงดิสก์แบบ FULL (ไฟดับไม่หาย)', () => {
  // ตรวจผ่านไฟล์ฐานข้อมูลอีกการเชื่อมต่อไม่ได้ จึงตรวจค่าที่ตั้งไว้ในโค้ด
  const src = fs.readFileSync(new URL('../electron/db.js', import.meta.url), 'utf8');
  assert.match(src, /synchronous = FULL/);
});

test('เพิ่มสินค้า → อยู่ในฐานข้อมูลทันที', () => {
  assert.deepEqual(db.applyChanges({ productsUpsert: [prod('p1'), prod('p2'), prod('p3')] }), { success: true });
  assert.equal(db.countProducts(), 3);
});

test('ขาย: สต็อกลด + บิลใหม่ บันทึกในก้อนเดียว', () => {
  const r = db.applyChanges({ productsUpsert: [prod('p1', 8)], transactionsUpsert: [tx('t1')] });
  assert.equal(r.success, true);
  assert.equal(stockOf('p1'), 8);
  const saved = db.getAppData().transactions.find(t => t.id === 't1');
  assert.equal(saved.totalAmount, 40);
  assert.equal(saved.items[0].quantity, 2);
  assert.equal(saved.voided, false);
});

test('ยกเลิกบิล: ทำเครื่องหมายยกเลิก + คืนสต็อก', () => {
  db.applyChanges({ productsUpsert: [prod('p1', 10)], transactionsUpsert: [tx('t1', { voided: true, voidedAt: new Date().toISOString(), voidedBy: 'admin' })] });
  const saved = db.getAppData().transactions.find(t => t.id === 't1');
  assert.equal(saved.voided, true);
  assert.equal(saved.voidedBy, 'admin');
  assert.equal(stockOf('p1'), 10);
});

test('บันทึกไม่สำเร็จกลางก้อน → ไม่มีอะไรถูกบันทึกเลย (ไม่ค้างครึ่งๆ)', () => {
  const r = db.applyChanges({
    productsUpsert: [prod('p2', 1)],
    transactionsUpsert: [tx('t-bad')],
    settings: { notARealSetting: 1 },
  });
  assert.equal(r.success, false);
  assert.equal(stockOf('p2'), 10, 'สต็อกต้องไม่เปลี่ยน');
  assert.equal(db.getAppData().transactions.some(t => t.id === 't-bad'), false, 'บิลต้องไม่ถูกบันทึก');
});

test('ส่งบางส่วน → ส่วนอื่นไม่ถูกแตะ (ไม่ลบสินค้าที่ไม่ได้ส่งมา)', () => {
  db.applyChanges({ transactionsUpsert: [tx('t2')] });
  assert.equal(db.countProducts(), 3);
  assert.equal(db.getAppData().transactions.length, 2);
});

test('ลบสินค้า', () => {
  db.applyChanges({ productIdsDelete: ['p3'] });
  assert.equal(db.countProducts(), 2);
});

test('บันทึกการตั้งค่า', () => {
  db.applyChanges({ settings: { receiptSettings: { storeName: 'ร้านทดสอบ' } } });
  assert.equal(db.getAppData().receiptSettings.storeName, 'ร้านทดสอบ');
});

test('ผู้ใช้: ลบผู้ดูแลระบบคนสุดท้ายไม่ได้ แต่ลบแคชเชียร์ได้', () => {
  db.saveUser({ id: 'u-admin', username: 'boss', password: '$2b$10$x', role: 'admin' });
  db.saveUser({ id: 'u-cash', username: 'cash1', password: '$2b$10$y', role: 'cashier' });
  assert.equal(db.deleteUser('u-admin').success, false);
  assert.equal(db.deleteUser('u-cash').success, true);
  assert.deepEqual(db.getUsers().map(u => u.id), ['u-admin']);
});
