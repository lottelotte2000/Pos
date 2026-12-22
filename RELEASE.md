# คู่มือปล่อยเวอร์ชันใหม่ (Auto-Update ผ่าน GitHub Releases)

> ✅ **วิธีง่ายสุด (ไม่ต้อง build บนเครื่อง):** อัปเวอร์ชัน + เขียน release notes แล้ว push ขึ้น `main`
> จากนั้นไปที่แท็บ **Actions → Release → Run workflow** — GitHub จะสร้างตัวติดตั้งบน Windows
> อัปขึ้น Releases และใส่ release notes จาก `docs/release-notes/vX.Y.Z.md` ให้เอง
> (ไม่ติ๊ก "ปล่อยให้ลูกค้าทันที" = ได้ Draft ไว้ตรวจก่อน แล้วค่อยกด Publish)
>
> วิธีด้านล่าง (`npm run release` บนเครื่องตัวเอง) ยังใช้ได้เหมือนเดิม

ระบบอัปเดตอัตโนมัติของแอปใช้ **electron-updater** ดึงไฟล์จาก **GitHub Releases**
ของ repo **`lottelotte2000/pos-releases`** (public, มีแค่ไฟล์ติดตั้ง — ซอร์สโค้ดใน `Pos` เป็น private ได้)

> ⚠️ **repo `pos-releases` ต้องเป็น Public เสมอ** ไม่งั้นแอปลูกค้าจะเจอ 404 และอัปเดตไม่ได้
>
> **ตั้งครั้งเดียวสำหรับ GitHub Actions:** สร้าง secret ชื่อ `RELEASES_TOKEN` ใน repo `Pos`
> (Settings → Secrets and variables → Actions) เป็น Fine-grained token ที่มีสิทธิ์
> *Contents: Read and write* บน repo `pos-releases` — workflow จะอัปไฟล์ขึ้นทั้ง `pos-releases` และ `Pos`
> (ฝั่ง `Pos` ไว้ให้เครื่องที่ยังเป็น v1.2.13 หรือเก่ากว่า ซึ่งยังหาอัปเดตจาก `Pos`)

---

## ✅ ชุดทดสอบ (รันก่อนปล่อยทุกครั้ง — workflow Release รันให้อัตโนมัติ)

```bash
npm test          # ตัวหาส่วนที่เปลี่ยน + ตัวบันทึกแบบเรียงคิว (src/lib/changeset.js)
npm run test:db   # การบันทึกลง SQLite จริง (electron/db.js) — รันผ่าน Electron
```

ระบบบันทึกข้อมูล (ตั้งแต่ v1.3.0): หน้าจอบันทึก "เฉพาะส่วนที่เปลี่ยน" ทันทีผ่าน IPC `apply-changes`
(transaction เดียว, `synchronous = FULL`) — ห้ามกลับไปใช้แบบรอแล้วบันทึกทั้งก้อน

---

## 🔑 ตั้งครั้งเดียว: สร้าง GitHub Token

Token นี้ใช้ตอน **build เท่านั้น** (สำหรับอัปไฟล์ขึ้น Release) **ไม่ได้ฝังลงในแอป**

1. ไปที่ <https://github.com/settings/tokens> → **Tokens (classic)** → **Generate new token (classic)**
2. ตั้งชื่อ เช่น `pos-release` → เลือก scope **`repo`** → Generate → **คัดลอก token เก็บไว้**
3. ตั้งเป็น environment variable บนเครื่องที่ใช้ build:

   **แบบถาวร (แนะนำ)** — เปิด PowerShell แล้วรัน (จากนั้น **ปิด-เปิด terminal ใหม่**):
   ```powershell
   setx GH_TOKEN "ghp_xxxxxxxxxxxxxxxxxxxx"
   ```

   **แบบเฉพาะรอบนี้** — ใช้ชั่วคราวในหน้าต่างปัจจุบัน:
   ```powershell
   $env:GH_TOKEN = "ghp_xxxxxxxxxxxxxxxxxxxx"
   ```

> ⚠️ อย่า commit token ลง git เด็ดขาด

---

## 🚀 ทุกครั้งที่จะปล่อยเวอร์ชันใหม่ (3 ขั้นตอน)

### 1) เพิ่มเลขเวอร์ชัน
แก้ `version` ใน `package.json` เช่น `4.5.0` → `4.5.1`
หรือใช้คำสั่ง:
```powershell
npm version patch --no-git-tag-version    # 4.5.0 -> 4.5.1
npm version minor --no-git-tag-version    # 4.5.0 -> 4.6.0
```

> ⚠️ **สำคัญมาก:** ถ้าไม่เพิ่มเลขเวอร์ชัน แอปที่ติดตั้งอยู่จะ **ไม่เห็นอัปเดต**
> (electron-updater อัปเดตเฉพาะเมื่อเวอร์ชันใหม่ **สูงกว่า** ที่ติดตั้งอยู่)

### 1.5) เขียน Release notes
- `resources/release-notes.md` — ข้อความสั้นสำหรับลูกค้า electron-builder จะใส่ลง `latest.yml`
  แล้วแอปจะโชว์ในป๊อปอัป "พบเวอร์ชันใหม่" ก่อนลูกค้ากดติดตั้ง (เขียนเป็นข้อความล้วน ใช้ • แทน markdown)
- `docs/release-notes/vX.Y.Z.md` — ฉบับเต็มสำหรับหน้า GitHub Release (electron-builder **ไม่**ใส่ body ให้ ต้องคัดลอกไปวางเอง)
- `src/components/common/WhatsNew.tsx` — หน้าต่าง "มีอะไรใหม่" ที่โชว์หลังอัปเดตเสร็จ (แก้ `WHATS_NEW_VERSION` ด้วย)

### 2) Build + อัปขึ้น GitHub อัตโนมัติ
```powershell
npm run release
```
คำสั่งนี้จะ: build หน้าเว็บ → สร้าง installer → **อัปโหลดขึ้น GitHub Releases ให้เอง**
โดยอัป 3 ไฟล์ที่ระบบอัปเดตต้องใช้:
- `POS System Setup X.Y.Z.exe`
- `POS System Setup X.Y.Z.exe.blockmap`
- `latest.yml` ← ไฟล์ที่บอกว่าเวอร์ชันล่าสุดคืออะไร

### 3) กด Publish ที่ GitHub (คลิกเดียว)
ไปที่ <https://github.com/lottelotte2000/Pos/releases> → จะเห็น release ใหม่เป็น **Draft**
→ กด **Edit** → **Publish release**

> ตราบใดที่ยังเป็น Draft **ลูกค้าจะยังไม่เห็นอัปเดต** (ถือเป็นจุดตรวจก่อนปล่อยจริง)
>
> ถ้าอยากให้ปล่อยอัตโนมัติโดยไม่ต้องกดเอง: แก้ `package.json` →
> `build.publish.releaseType` จาก `"draft"` เป็น `"release"`

---

## 🧪 วิธีทดสอบว่าอัปเดตทำงาน

1. ติดตั้งแอปเวอร์ชันเก่ากว่าไว้ในเครื่อง (เช่น 4.5.0)
2. ปล่อยเวอร์ชันใหม่ตามขั้นตอนข้างบน (เช่น 4.5.1) และกด Publish แล้ว
3. เปิดแอป → ระบบจะเช็คอัตโนมัติ หรือกดปุ่ม **"ตรวจสอบอัปเดต"** ในหน้า **ตั้งค่าระบบ**
4. จะเห็นกล่องแจ้งเตือนมุมขวาล่าง + แถบดาวน์โหลด → กด **"อัปเดตและรีสตาร์ททันที"**
   (ระบบจะ **สำรองฐานข้อมูลอัตโนมัติ** ก่อนติดตั้ง)

---

## ⚠️ เครื่องที่ติดตั้งเวอร์ชันเก่าไว้แล้ว (สำคัญ)

แอปจะ "จำ" ที่อยู่เซิร์ฟเวอร์อัปเดตตั้งแต่ตอน build ดังนั้น:

- เครื่องที่ติดตั้ง **4.2.0 / 4.3.0 / 4.5.0 (build เดิม)** → ยังเช็คอัปเดตจาก **Netlify** อยู่
- เครื่องที่ติดตั้งเวอร์ชันที่ build **หลังจากเปลี่ยน config นี้** → เช็คจาก **GitHub Releases**

**วิธีย้ายเครื่องเก่ามาใช้ GitHub (ทำครั้งเดียว):**
1. `npm run release` สร้างเวอร์ชันใหม่ (เช่น 4.5.1) — ตัวนี้ฝัง config GitHub ไว้แล้ว
2. เอา 3 ไฟล์จาก `dist_electron/` (exe, blockmap, latest.yml) **อัปขึ้น Netlify อีกครั้งเดียว**
3. เครื่องเก่าจะอัปเดตเป็น 4.5.1 ผ่าน Netlify → หลังจากนั้นมันจะเช็ค GitHub เองทุกรอบถัดไป

> ถ้ายังไม่เคยเอาไปติดตั้งที่ร้านจริง ข้ามขั้นตอนนี้ได้เลย

---

## 🧰 คำสั่งที่เกี่ยวข้อง

| คำสั่ง | ทำอะไร |
|---|---|
| `npm run electron:dev` | รันโหมดพัฒนา |
| `npm run electron:build` | build installer **อย่างเดียว** (ไม่อัปขึ้น GitHub) |
| `npm run release` | build **+ อัปขึ้น GitHub Releases** |

---

## 🩺 แก้ปัญหาที่พบบ่อย

| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| `Error: GitHub Personal Access Token is not set` | ยังไม่ได้ตั้ง `GH_TOKEN` หรือยังไม่ได้เปิด terminal ใหม่หลัง `setx` |
| แอปไม่เห็นอัปเดต | ยังไม่ได้กด **Publish** (ยังเป็น Draft) / ลืมเพิ่มเลขเวอร์ชัน |
| `Update ... is not available (latest version: X)` | เวอร์ชันบนเซิร์ฟเวอร์ยังเก่ากว่าที่ติดตั้ง — ตรวจว่า `latest.yml` อัปขึ้นแล้ว |
| ติดตั้งแล้วเปิดไม่ขึ้น / จอขาว | ต้อง build ด้วยเครื่องที่มี binary ของ better-sqlite3 ตรงกับ Electron (`npm install` จะรัน `postinstall` ให้อัตโนมัติ) |
| Windows เตือน "ผู้พัฒนาไม่รู้จัก" | ยังไม่ได้ทำ code signing — กด **More info → Run anyway** (ไม่กระทบ auto-update) |
