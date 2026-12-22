// ============================================================
//  ระบบบันทึกข้อมูลทันที (write-through)
//  - หาเฉพาะส่วนที่เปลี่ยนจากครั้งที่บันทึกล่าสุด (เทียบ reference ของ object — React สร้าง object ใหม่ทุกครั้งที่แก้)
//  - ส่งไปบันทึกทันทีเป็นก้อนเดียว (main ทำเป็น SQLite transaction เดียว) ไม่มีการรอ 1.5 วินาทีแบบเดิม
//  - บันทึกเรียงลำดับทีละก้อน ถ้าพลาดจะลองใหม่อัตโนมัติ และไม่ถือว่าบันทึกแล้วจนกว่าจะสำเร็จจริง
//  ไฟล์นี้เป็น JavaScript ล้วน (ไม่พึ่ง React/Electron) เพื่อให้ทดสอบด้วย node --test ได้ตรงๆ
// ============================================================

export const SETTING_KEYS = ['receiptSettings', 'customerDisplaySettings', 'soundSettings', 'posSettings'];

const byId = (list) => {
  const m = new Map();
  for (const item of list || []) if (item && item.id != null) m.set(item.id, item);
  return m;
};

/** สร้างจุดอ้างอิง "สิ่งที่อยู่ในฐานข้อมูลแล้ว" จากข้อมูลที่เพิ่งโหลดมา */
export function createSnapshot(data) {
  const settings = {};
  for (const k of SETTING_KEYS) settings[k] = data[k];
  return {
    productsRef: data.products,
    transactionsRef: data.transactions,
    products: byId(data.products),
    transactions: byId(data.transactions),
    settings,
  };
}

/** เทียบข้อมูลปัจจุบันกับ snapshot → คืนก้อนการเปลี่ยนแปลง หรือ null ถ้าไม่มีอะไรเปลี่ยน */
export function computeChanges(snapshot, data) {
  const changes = {};

  if (data.products !== snapshot.productsRef) {
    const upserts = [];
    const seen = new Set();
    for (const p of data.products || []) {
      seen.add(p.id);
      if (snapshot.products.get(p.id) !== p) upserts.push(p);
    }
    const deletes = [];
    for (const id of snapshot.products.keys()) if (!seen.has(id)) deletes.push(id);
    if (upserts.length) changes.productsUpsert = upserts;
    if (deletes.length) changes.productIdsDelete = deletes;
  }

  // บิลไม่เคยถูกลบ (แค่ทำเครื่องหมายยกเลิก) จึงมีแต่เพิ่ม/แก้
  if (data.transactions !== snapshot.transactionsRef) {
    const upserts = [];
    for (const t of data.transactions || []) {
      if (snapshot.transactions.get(t.id) !== t) upserts.push(t);
    }
    if (upserts.length) changes.transactionsUpsert = upserts;
  }

  const settings = {};
  for (const k of SETTING_KEYS) {
    if (data[k] !== undefined && data[k] !== snapshot.settings[k]) settings[k] = data[k];
  }
  if (Object.keys(settings).length) changes.settings = settings;

  return Object.keys(changes).length ? changes : null;
}

/** หลังบันทึกสำเร็จ: ขยับ snapshot ให้ตรงกับสิ่งที่บันทึกไปแล้ว */
export function commitChanges(snapshot, data, changes) {
  for (const p of changes.productsUpsert || []) snapshot.products.set(p.id, p);
  for (const id of changes.productIdsDelete || []) snapshot.products.delete(id);
  for (const t of changes.transactionsUpsert || []) snapshot.transactions.set(t.id, t);
  for (const [k, v] of Object.entries(changes.settings || {})) snapshot.settings[k] = v;
  // จำ reference ของ array ไว้เฉพาะเมื่อบันทึกครบทุกส่วนของ array นั้นแล้ว (ใช้เป็นทางลัดครั้งถัดไป)
  snapshot.productsRef = data.products;
  snapshot.transactionsRef = data.transactions;
}

/**
 * ตัวบันทึกแบบเรียงคิว
 *   getData(): คืนข้อมูลล่าสุดของหน้าจอ
 *   apply(changes): ส่งไปบันทึก → { success, error? }
 *   onError(message): แจ้งเตือนเมื่อบันทึกไม่สำเร็จ (จะลองใหม่เองทุก retryMs)
 */
export function createSyncer({ getData, apply, onError, onSaved, retryMs = 2000 }) {
  let snapshot = null;
  let running = null;
  let again = false;
  let retryTimer = null;

  async function loop() {
    do {
      again = false;
      const data = getData();
      const changes = computeChanges(snapshot, data);
      if (!changes) continue;
      let result;
      try {
        result = await apply(changes);
      } catch (e) {
        result = { success: false, error: String((e && e.message) || e) };
      }
      if (!result || result.success === false) {
        if (onError) onError((result && result.error) || 'บันทึกข้อมูลไม่สำเร็จ');
        again = false; // อย่าวนลองใหม่ทันที — รอตามเวลา retryMs
        if (!retryTimer) {
          retryTimer = setTimeout(() => { retryTimer = null; sync(); }, retryMs);
          // ใน Node (ชุดทดสอบ) ไม่ให้ตัวจับเวลาลองใหม่ค้างโปรเซสไว้ — ในหน้าจอโปรแกรมไม่มีผล
          if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref();
        }
        return;
      }
      commitChanges(snapshot, data, changes);
      if (onSaved) onSaved(changes);
    } while (again);
  }

  function sync() {
    if (!snapshot) return Promise.resolve();
    if (running) { again = true; return running; }
    running = loop().finally(() => {
      running = null;
      if (again) sync();
    });
    return running;
  }

  return {
    /** เริ่มทำงานหลังโหลดข้อมูลสำเร็จเท่านั้น (ก่อนหน้านั้นจะไม่บันทึกอะไรเลย) */
    init(data) { snapshot = createSnapshot(data); },
    isReady() { return snapshot !== null; },
    sync,
    /** รอจนบันทึกครบทุกอย่าง (ใช้ตอนปิดโปรแกรม/ก่อนอัปเดต) */
    async flush() {
      if (!snapshot) return;
      await sync();
      while (running) await running;
    },
    hasPending() { return snapshot !== null && computeChanges(snapshot, getData()) !== null; },
  };
}
