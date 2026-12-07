# ตั้งค่าระบบแจ้งเตือนเข้าอีเมล (Google Apps Script)

สคริปต์ใน `Code.gs` ทำหน้าที่ส่งอีเมลเข้า `nonthaphathr@gmail.com` ทุกครั้งที่มีผู้ตอบแบบสอบถาม และจะเช็กโควต้าส่งอีเมลรายวันของ Gmail (`MailApp.getRemainingDailyQuota()`) อัตโนมัติ หากโควต้าคงเหลือต่ำกว่าหรือเท่ากับเกณฑ์ที่กำหนด (ค่าเริ่มต้น `15` ฉบับ) ระบบจะส่งอีเมลแจ้งเปลี่ยนโหมด 1 ครั้ง แล้วเก็บคำตอบที่เหลือของวันเข้าคิวเพื่อส่งเป็น **สรุปรายวัน 1 ฉบับ** แทน

## ขั้นตอนติดตั้ง (ทำครั้งเดียว)

1. เปิด [Google Apps Script](https://script.google.com/) ด้วยบัญชี `nonthaphathr@gmail.com` แล้วกด **New project**
2. ลบโค้ดเดิมทั้งหมดใน `Code.gs` แล้วคัดลอกโค้ดจากไฟล์ [`Code.gs`](./Code.gs) ไปวางทั้งหมด จากนั้นกดบันทึก
3. **Deploy เป็น Web App**
   - กด **Deploy** → **New deployment**
   - เลือกประเภท **Web app**
   - **Execute as:** `Me` (`nonthaphathr@gmail.com`)
   - **Who has access:** `Anyone`
   - กด **Deploy** และอนุญาตสิทธิ์ (Authorize access) สำหรับการส่งอีเมล
   - คัดลอก **Web app URL** ที่ได้ (`https://script.google.com/macros/s/.../exec`)
4. **ตั้งเวลาส่งสรุปรายวัน (Trigger)**
   - ในหน้า Apps Script กดเมนูซ้าย **Triggers** (รูปนาฬิกา) → **Add Trigger**
   - Choose which function to run: `sendDailySummary`
   - Select event source: `Time-driven`
   - Select type of time based trigger: `Day timer`
   - Select time of day: เลือกช่วงเวลาที่ต้องการรับสรุป เช่น `8pm to 9pm` (20:00–21:00 น.)
   - กด **Save** (ถ้าวันไหนไม่มีรายการค้างในคิว ระบบจะไม่ส่งเมลเปล่า)
5. **เปิดใช้งานในหน้าผู้ดูแลของแบบสอบถาม**
   - เปิดหน้าแบบสอบถาม → กด **ผู้ดูแลระบบ** → เข้าแท็บ **ตั้งค่า**
   - เปิดสวิตช์ **แจ้งเตือนทางอีเมลเมื่อมีคำตอบใหม่**
   - วาง **Web app URL** จากข้อ 3 ลงในช่อง URL และตั้งจำนวนโควต้าสำรอง (ค่าเริ่มต้น `15` ฉบับ)
   - กด **บันทึกการตั้งค่า** แล้วกด **ทดสอบส่งอีเมล** เพื่อยืนยัน
