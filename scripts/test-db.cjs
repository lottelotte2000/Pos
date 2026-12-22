// รันชุดทดสอบฐานข้อมูลด้วย Electron ในโหมด Node
// (better-sqlite3 ในโปรเจกต์ถูก build สำหรับ Electron ไม่ใช่ Node ธรรมดา)
const { spawnSync } = require('child_process');
const path = require('path');

const electron = require('electron'); // คืน path ของไฟล์ electron
const file = path.join(__dirname, '..', 'tests', 'db.test.mjs');
const r = spawnSync(electron, [file], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
if (r.error) { console.error(r.error); process.exit(1); }
process.exit(r.status ?? 1);
