/**
 * Google Apps Script สำหรับแจ้งเตือนคำตอบแบบสอบถามทางอีเมล
 * - ปกติ: ส่งอีเมลแจ้งเตือนทันทีทุกครั้งที่มีผู้ตอบแบบสอบถาม
 * - เมื่อโควต้าส่งอีเมลรายวันใกล้หมด (เหลือ <= QUOTA_RESERVE):
 *   สลับเป็นโหมดเก็บคิวและส่งอีเมลสรุปรายวันแทน (1 ฉบับ/วัน) เพื่อไม่ให้ชนโควต้า
 *
 * วิธีตั้งค่า: ดูที่ apps-script/README.md
 */

const CONFIG = {
  NOTIFY_EMAIL: 'nonthaphathr@gmail.com',
  PROJECT_ID: 'tryout-questionnaire-2569',
  DEFAULT_QUOTA_RESERVE: 15, // สลับเป็นสรุปรายวันเมื่อโควต้าคงเหลือ <= ค่านี้ (Gmail ฟรีมี 100 ฉบับ/วัน)
  TIMEZONE: 'Asia/Bangkok',
  FORM_TITLE: 'แบบสอบถามความฉลาดทางอารมณ์ของผู้บริหารกับการทำงานเป็นทีมของครู',
  SITE_URL: 'https://nonthaphathr.github.io/questionnaire-2569/'
};

const VALID_POSITIONS = ['ผู้บริหาร', 'ครู'];
const VALID_GENDERS = ['ชาย', 'หญิง'];
const VALID_SIZES = ['เล็ก', 'กลาง', 'ใหญ่', 'ใหญ่พิเศษ'];

const PROP_META = 'Q2569_META_V1';
const PROP_CHUNK_PREFIX = 'Q2569_Q_';
const MAX_CHUNK_CHARS = 7500;
const MAX_CHUNKS = 30;

function doGet() {
  return jsonOut_({
    ok: true,
    service: 'questionnaire-2569-notifier',
    remainingDailyQuota: MailApp.getRemainingDailyQuota()
  });
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);

    if (!payload || payload.projectId !== CONFIG.PROJECT_ID) {
      return jsonOut_({ ok: false, error: 'invalid_project' });
    }

    if (payload.type === 'test') {
      return handleTest_(payload);
    }

    if (payload.type === 'response') {
      return handleResponse_(payload);
    }

    return jsonOut_({ ok: false, error: 'unknown_type' });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function handleTest_(payload) {
  const quotaLeft = MailApp.getRemainingDailyQuota();
  const reserve = sanitizeReserve_(payload.quotaReserve);
  const mode = quotaLeft <= reserve ? 'daily_summary' : 'instant';

  if (quotaLeft <= 1) {
    return jsonOut_({
      ok: false,
      error: 'quota_exhausted',
      remainingDailyQuota: quotaLeft,
      mode: mode
    });
  }

  const nowStr = formatThaiDateTime_(new Date());
  const subject = '[ทดสอบ] ระบบแจ้งเตือนแบบสอบถาม 2569 พร้อมใช้งาน';
  const htmlBody = [
    '<div style="font-family:Sarabun,sans-serif;line-height:1.6;color:#1e293b">',
    '<h2 style="color:#0f766e;margin:0 0 8px">ทดสอบการแจ้งเตือนสำเร็จ</h2>',
    '<p>ระบบสามารถเชื่อมต่อกับ Google Apps Script และส่งอีเมลเข้าบัญชี <b>' + escHtml_(CONFIG.NOTIFY_EMAIL) + '</b> ได้เรียบร้อย</p>',
    '<ul>',
    '<li>เวลาทดสอบ: ' + escHtml_(nowStr) + '</li>',
    '<li>โควต้าส่งอีเมลคงเหลือวันนี้: <b>' + quotaLeft + '</b> ฉบับ</li>',
    '<li>เกณฑ์สลับเป็นสรุปรายวัน (สำรองไว้): <b>' + reserve + '</b> ฉบับ</li>',
    '<li>โหมดปัจจุบัน: <b>' + (mode === 'instant' ? 'แจ้งเตือนทันทีรายครั้ง' : 'สรุปรายวัน (โควต้าใกล้เต็ม)') + '</b></li>',
    '</ul>',
    '<p style="color:#64748b;font-size:13px">อย่าลืมตั้ง Time-driven Trigger ให้รันฟังก์ชัน <code>sendDailySummary</code> วันละ 1 ครั้ง</p>',
    '</div>'
  ].join('');

  MailApp.sendEmail({
    to: CONFIG.NOTIFY_EMAIL,
    subject: subject,
    htmlBody: htmlBody,
    body: 'ทดสอบระบบแจ้งเตือนแบบสอบถามสำเร็จ\nเวลา: ' + nowStr + '\nโควต้าคงเหลือวันนี้: ' + quotaLeft + ' ฉบับ'
  });

  return jsonOut_({
    ok: true,
    sent: 'test',
    remainingDailyQuota: MailApp.getRemainingDailyQuota(),
    mode: mode
  });
}

function handleResponse_(payload) {
  const entry = validateResponse_(payload);
  if (!entry) {
    return jsonOut_({ ok: false, error: 'invalid_response_payload' });
  }

  const reserve = sanitizeReserve_(payload.quotaReserve);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const props = PropertiesService.getScriptProperties();
    const today = todayKey_();
    let state = loadState_(props, today);

    // ตรวจสอบซ้ำจาก responseId ป้องกันการส่งซ้ำ
    if (entry.id && state.recentIds.indexOf(entry.id) !== -1) {
      return jsonOut_({ ok: true, duplicate: true, remainingDailyQuota: MailApp.getRemainingDailyQuota() });
    }
    if (entry.id) {
      state.recentIds.push(entry.id);
      if (state.recentIds.length > 100) state.recentIds = state.recentIds.slice(-100);
    }

    const quotaLeft = MailApp.getRemainingDailyQuota();
    const nearQuota = quotaLeft <= reserve;

    if (!nearQuota) {
      MailApp.sendEmail({
        to: CONFIG.NOTIFY_EMAIL,
        subject: buildInstantSubject_(entry),
        htmlBody: buildInstantHtml_(entry, quotaLeft, reserve),
        body: buildInstantText_(entry, quotaLeft, reserve)
      });

      state.instantSentToday += 1;
      saveState_(props, state);

      return jsonOut_({
        ok: true,
        mode: 'instant',
        remainingDailyQuota: MailApp.getRemainingDailyQuota()
      });
    }

    // โควต้าใกล้เต็ม -> เก็บเข้าคิวเพื่อส่งสรุปรายวัน
    appendQueueEntry_(props, state, entry);

    let switchedNoticeSent = false;
    if (!state.switchedNoticeDate || state.switchedNoticeDate !== today) {
      state.switchedNoticeDate = today;
      if (quotaLeft > 2) {
        MailApp.sendEmail({
          to: CONFIG.NOTIFY_EMAIL,
          subject: '[แบบสอบถาม 2569] โควต้าส่งเมลใกล้เต็ม — สลับเป็นแจ้งสรุปรายวันแล้ว',
          htmlBody: buildSwitchNoticeHtml_(quotaLeft, reserve),
          body: 'โควต้าส่งอีเมลวันนี้เหลือ ' + quotaLeft + ' ฉบับ (<= ' + reserve + ') ระบบเปลี่ยนไปเก็บคำตอบใหม่เข้าคิวเพื่อส่งสรุปรายวันแทน'
        });
        switchedNoticeSent = true;
      }
    }

    saveState_(props, state);

    return jsonOut_({
      ok: true,
      mode: 'daily_summary',
      queued: state.queuedCount,
      switchedNoticeSent: switchedNoticeSent,
      remainingDailyQuota: MailApp.getRemainingDailyQuota()
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * ฟังก์ชันสำหรับตั้ง Time-driven Trigger ให้รันทุกวัน (เช่น 20:00-21:00 น.)
 * จะส่งสรุปรายวันเฉพาะเมื่อมีคำตอบค้างอยู่ในคิว (กรณีสลับโหมดเพราะใกล้ชนโควต้า)
 */
function sendDailySummary() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    const props = PropertiesService.getScriptProperties();
    const today = todayKey_();
    const state = loadState_(props, today);
    const items = readQueueEntries_(props, state.chunkCount);

    if (items.length === 0 && state.queuedCount === 0) {
      return;
    }

    const quotaLeft = MailApp.getRemainingDailyQuota();
    if (quotaLeft <= 0) {
      return;
    }

    const totalQueued = Math.max(items.length, state.queuedCount);
    const subject = '[สรุปรายวัน] แบบสอบถาม 2569 มีคำตอบรอสรุป ' + totalQueued + ' ชุด (' + today + ')';
    const htmlBody = buildSummaryHtml_(state, items, quotaLeft);
    const textBody = buildSummaryText_(state, items, quotaLeft);

    MailApp.sendEmail({
      to: CONFIG.NOTIFY_EMAIL,
      subject: subject,
      htmlBody: htmlBody,
      body: textBody
    });

    clearQueue_(props, state);
    saveState_(props, state);
  } finally {
    lock.releaseLock();
  }
}

function validateResponse_(p) {
  if (!p || VALID_POSITIONS.indexOf(p.position) === -1) return null;
  if (VALID_GENDERS.indexOf(p.gender) === -1) return null;
  if (VALID_SIZES.indexOf(p.schoolSize) === -1) return null;

  const eiAvg = Number(p.eiAvg);
  const twAvg = Number(p.twAvg);
  const allAvg = Number(p.allAvg);

  return {
    id: String(p.responseId || '').slice(0, 64),
    at: String(p.submittedAt || new Date().toISOString()).slice(0, 40),
    position: p.position,
    gender: p.gender,
    age: String(p.age || '-').slice(0, 40),
    education: String(p.education || '-').slice(0, 40),
    experience: String(p.experience || '-').slice(0, 40),
    schoolSize: p.schoolSize,
    eiAvg: isFinite(eiAvg) ? eiAvg.toFixed(2) : '-',
    twAvg: isFinite(twAvg) ? twAvg.toFixed(2) : '-',
    allAvg: isFinite(allAvg) ? allAvg.toFixed(2) : '-'
  };
}

function sanitizeReserve_(v) {
  const n = Number(v);
  if (!isFinite(n)) return CONFIG.DEFAULT_QUOTA_RESERVE;
  return Math.max(2, Math.min(90, Math.round(n)));
}

function todayKey_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
}

function formatThaiDateTime_(dateObj) {
  return Utilities.formatDate(dateObj, CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss') + ' น.';
}

function loadState_(props, today) {
  const raw = props.getProperty(PROP_META);
  let s = null;
  try {
    s = raw ? JSON.parse(raw) : null;
  } catch (e) {
    s = null;
  }

  if (!s || typeof s !== 'object') {
    s = {
      date: today,
      instantSentToday: 0,
      queuedCount: 0,
      chunkCount: 0,
      switchedNoticeDate: '',
      recentIds: [],
      stats: emptyStats_()
    };
  }

  if (s.date !== today) {
    // ข้ามวันใหม่: รีเซ็ตตัวนับ instant ของวัน แต่ยังคงคิวที่ยังไม่ถูกสรุปไว้จนกว่า sendDailySummary จะส่ง
    s.date = today;
    s.instantSentToday = 0;
  }

  if (!s.stats) s.stats = emptyStats_();
  if (!Array.isArray(s.recentIds)) s.recentIds = [];
  return s;
}

function emptyStats_() {
  return {
    positions: {},
    schoolSizes: {},
    genders: {},
    eiSum: 0,
    twSum: 0,
    n: 0
  };
}

function saveState_(props, state) {
  props.setProperty(PROP_META, JSON.stringify(state));
}

function appendQueueEntry_(props, state, entry) {
  state.queuedCount += 1;
  state.stats.n += 1;
  state.stats.positions[entry.position] = (state.stats.positions[entry.position] || 0) + 1;
  state.stats.schoolSizes[entry.schoolSize] = (state.stats.schoolSizes[entry.schoolSize] || 0) + 1;
  state.stats.genders[entry.gender] = (state.stats.genders[entry.gender] || 0) + 1;
  const ei = parseFloat(entry.eiAvg);
  const tw = parseFloat(entry.twAvg);
  if (isFinite(ei)) state.stats.eiSum += ei;
  if (isFinite(tw)) state.stats.twSum += tw;

  const compact = [
    entry.at,
    entry.position,
    entry.gender,
    entry.age,
    entry.education,
    entry.experience,
    entry.schoolSize,
    entry.eiAvg,
    entry.twAvg
  ];

  let idx = Math.max(0, state.chunkCount - 1);
  let arr = [];
  if (state.chunkCount > 0) {
    try {
      arr = JSON.parse(props.getProperty(PROP_CHUNK_PREFIX + idx) || '[]');
    } catch (e) {
      arr = [];
    }
  } else {
    state.chunkCount = 1;
  }

  arr.push(compact);
  let encoded = JSON.stringify(arr);

  if (encoded.length > MAX_CHUNK_CHARS) {
    arr.pop();
    if (arr.length > 0) {
      props.setProperty(PROP_CHUNK_PREFIX + idx, JSON.stringify(arr));
    }
    if (state.chunkCount < MAX_CHUNKS) {
      idx = state.chunkCount;
      state.chunkCount += 1;
      props.setProperty(PROP_CHUNK_PREFIX + idx, JSON.stringify([compact]));
    }
  } else {
    props.setProperty(PROP_CHUNK_PREFIX + idx, encoded);
  }
}

function readQueueEntries_(props, chunkCount) {
  const out = [];
  for (let i = 0; i < chunkCount; i++) {
    const raw = props.getProperty(PROP_CHUNK_PREFIX + i);
    if (!raw) continue;
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        for (let j = 0; j < arr.length; j++) out.push(arr[j]);
      }
    } catch (e) {}
  }
  return out;
}

function clearQueue_(props, state) {
  for (let i = 0; i < state.chunkCount; i++) {
    props.deleteProperty(PROP_CHUNK_PREFIX + i);
  }
  state.chunkCount = 0;
  state.queuedCount = 0;
  state.stats = emptyStats_();
}

function buildInstantSubject_(entry) {
  return '[แบบสอบถาม 2569] มีผู้ตอบใหม่: ' + entry.position + ' · ร.ร.ขนาด' + entry.schoolSize;
}

function buildInstantText_(entry, quotaLeft, reserve) {
  const timeStr = formatThaiDateTime_(new Date(entry.at));
  return [
    'มีผู้ตอบแบบสอบถามใหม่',
    'เวลา: ' + timeStr,
    'ตำแหน่ง: ' + entry.position,
    'เพศ: ' + entry.gender + ' | อายุ: ' + entry.age,
    'การศึกษา: ' + entry.education + ' | ประสบการณ์: ' + entry.experience,
    'ขนาดสถานศึกษา: ' + entry.schoolSize,
    'คะแนนเฉลี่ย EI: ' + entry.eiAvg + ' | TW: ' + entry.twAvg + ' | รวม: ' + entry.allAvg,
    '',
    'โควต้าส่งเมลคงเหลือวันนี้: ' + quotaLeft + ' ฉบับ (จะสลับเป็นสรุปรายวันเมื่อ <= ' + reserve + ')',
    'ดูผลในระบบผู้ดูแล: ' + CONFIG.SITE_URL
  ].join('\n');
}

function buildInstantHtml_(entry, quotaLeft, reserve) {
  const timeStr = formatThaiDateTime_(new Date(entry.at));
  return [
    '<div style="font-family:Sarabun,sans-serif;line-height:1.6;color:#1e293b;max-width:600px">',
    '<h2 style="color:#0f766e;margin:0 0 10px">มีผู้ตอบแบบสอบถามใหม่</h2>',
    '<table style="border-collapse:collapse;width:100%;font-size:15px">',
    rowHtml_('เวลาที่ส่ง', timeStr),
    rowHtml_('ตำแหน่ง', entry.position),
    rowHtml_('เพศ / อายุ', entry.gender + ' · ' + entry.age),
    rowHtml_('การศึกษา / ประสบการณ์', entry.education + ' · ' + entry.experience),
    rowHtml_('ขนาดสถานศึกษา', 'ขนาด' + entry.schoolSize),
    rowHtml_('ค่าเฉลี่ยคะแนน', 'EI: <b>' + escHtml_(entry.eiAvg) + '</b> · TW: <b>' + escHtml_(entry.twAvg) + '</b> · รวม: <b>' + escHtml_(entry.allAvg) + '</b>', true),
    '</table>',
    '<p style="margin-top:14px"><a href="' + CONFIG.SITE_URL + '" style="display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:8px 16px;border-radius:999px">เปิดดูผลในหน้าเว็บ</a></p>',
    '<p style="color:#64748b;font-size:12px;margin-top:14px">โควต้าส่งอีเมลคงเหลือวันนี้: ' + quotaLeft + ' ฉบับ (สลับเป็นสรุปรายวันอัตโนมัติเมื่อเหลือ ≤ ' + reserve + ' ฉบับ)</p>',
    '</div>'
  ].join('');
}

function buildSwitchNoticeHtml_(quotaLeft, reserve) {
  return [
    '<div style="font-family:Sarabun,sans-serif;line-height:1.6;color:#1e293b;max-width:600px">',
    '<h2 style="color:#b45309;margin:0 0 8px">โควต้าส่งเมลใกล้เต็ม — เปลี่ยนเป็นสรุปรายวันแล้ว</h2>',
    '<p>ขณะนี้โควต้าส่งอีเมลคงเหลือ <b>' + quotaLeft + '</b> ฉบับ (ถึงเกณฑ์สำรองที่ตั้งไว้ ≤ ' + reserve + ' ฉบับ)</p>',
    '<p>คำตอบใหม่ที่ส่งเข้ามาหลังจากนี้จะถูกเก็บไว้รวมส่งเป็น <b>อีเมลสรุปรายวัน 1 ฉบับ</b> ตามเวลาที่ตั้ง Trigger ไว้ เพื่อไม่ให้ชนโควต้า</p>',
    '<p><a href="' + CONFIG.SITE_URL + '">เปิดดูผลแบบเรียลไทม์ในหน้าเว็บผู้ดูแล</a></p>',
    '</div>'
  ].join('');
}

function buildSummaryText_(state, items, quotaLeft) {
  const st = state.stats || emptyStats_();
  const n = Math.max(items.length, state.queuedCount);
  const eiMean = st.n ? (st.eiSum / st.n).toFixed(2) : '-';
  const twMean = st.n ? (st.twSum / st.n).toFixed(2) : '-';

  const lines = [
    'สรุปรายวันคำตอบแบบสอบถาม (เฉพาะรายการที่เข้าคิวระหว่างโหมดใกล้ชนโควต้า)',
    'จำนวนคำตอบในสรุปนี้: ' + n + ' ชุด (ส่งแจ้งเตือนทันทีไปแล้ววันนี้: ' + state.instantSentToday + ' ชุด)',
    'ค่าเฉลี่ย EI: ' + eiMean + ' | ค่าเฉลี่ย TW: ' + twMean,
    'แยกตามตำแหน่ง: ' + formatMap_(st.positions),
    'แยกตามขนาดโรงเรียน: ' + formatMap_(st.schoolSizes),
    '',
    'รายการคำตอบ:'
  ];

  items.forEach(function (it, i) {
    lines.push((i + 1) + '. ' + formatThaiDateTime_(new Date(it[0])) + ' | ' + it[1] + ' | ' + it[2] + ' | ร.ร.ขนาด' + it[6] + ' | EI ' + it[7] + ' / TW ' + it[8]);
  });

  if (n > items.length) {
    lines.push('... และอีก ' + (n - items.length) + ' รายการ (ดูทั้งหมดในแท็บคำตอบของระบบผู้ดูแล)');
  }

  lines.push('', 'โควต้าส่งเมลคงเหลือขณะนี้: ' + quotaLeft + ' ฉบับ', 'ดูรายละเอียดทั้งหมด: ' + CONFIG.SITE_URL);
  return lines.join('\n');
}

function buildSummaryHtml_(state, items, quotaLeft) {
  const st = state.stats || emptyStats_();
  const n = Math.max(items.length, state.queuedCount);
  const eiMean = st.n ? (st.eiSum / st.n).toFixed(2) : '-';
  const twMean = st.n ? (st.twSum / st.n).toFixed(2) : '-';

  const rowsHtml = items.map(function (it, i) {
    return '<tr>' +
      tdHtml_(i + 1) +
      tdHtml_(formatThaiDateTime_(new Date(it[0]))) +
      tdHtml_(it[1]) +
      tdHtml_(it[2]) +
      tdHtml_(it[3]) +
      tdHtml_('ขนาด' + it[6]) +
      tdHtml_(it[7]) +
      tdHtml_(it[8]) +
      '</tr>';
  }).join('');

  return [
    '<div style="font-family:Sarabun,sans-serif;line-height:1.6;color:#1e293b;max-width:760px">',
    '<h2 style="color:#0f766e;margin:0 0 8px">สรุปรายวัน: คำตอบแบบสอบถาม 2569</h2>',
    '<p>มีคำตอบที่เก็บสะสมระหว่างโหมดประหยัดโควต้าจำนวน <b>' + n + ' ชุด</b> (และส่งแจ้งเตือนทันทีไปแล้ววันนี้ ' + state.instantSentToday + ' ชุด)</p>',
    '<ul>',
    '<li>แยกตามตำแหน่ง: <b>' + escHtml_(formatMap_(st.positions)) + '</b></li>',
    '<li>แยกตามขนาดสถานศึกษา: <b>' + escHtml_(formatMap_(st.schoolSizes)) + '</b></li>',
    '<li>ค่าเฉลี่ยคะแนน (จากชุดในสรุปนี้): EI = <b>' + escHtml_(eiMean) + '</b> · TW = <b>' + escHtml_(twMean) + '</b></li>',
    '</ul>',
    '<table style="border-collapse:collapse;width:100%;font-size:13px;border:1px solid #e2e8f0">',
    '<thead><tr style="background:#f1f5f9">',
    '<th style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left">#</th>',
    '<th style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left">เวลา</th>',
    '<th style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left">ตำแหน่ง</th>',
    '<th style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left">เพศ</th>',
    '<th style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left">อายุ</th>',
    '<th style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left">โรงเรียน</th>',
    '<th style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left">EI</th>',
    '<th style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left">TW</th>',
    '</tr></thead><tbody>' + rowsHtml + '</tbody></table>',
    (n > items.length ? '<p style="color:#b45309;font-size:13px">หมายเหตุ: แสดงรายละเอียด ' + items.length + ' รายการแรกจากทั้งหมด ' + n + ' รายการ</p>' : ''),
    '<p style="margin-top:14px"><a href="' + CONFIG.SITE_URL + '" style="display:inline-block;background:#0f766e;color:#fff;text-decoration:none;padding:8px 16px;border-radius:999px">เปิดดูข้อมูลทั้งหมดในระบบผู้ดูแล</a></p>',
    '<p style="color:#64748b;font-size:12px">โควต้าส่งเมลคงเหลือขณะนี้: ' + quotaLeft + ' ฉบับ</p>',
    '</div>'
  ].join('');
}

function rowHtml_(k, v, isRawHtml) {
  const val = isRawHtml ? String(v == null ? '' : v) : escHtml_(v);
  return '<tr><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;color:#64748b;width:160px">' + escHtml_(k) + '</td><td style="padding:6px 10px;border-bottom:1px solid #e2e8f0">' + val + '</td></tr>';
}

function tdHtml_(v) {
  return '<td style="padding:6px 8px;border-bottom:1px solid #e2e8f0">' + escHtml_(v) + '</td>';
}

function formatMap_(obj) {
  const keys = Object.keys(obj || {});
  if (!keys.length) return '-';
  return keys.map(function (k) { return k + ' ' + obj[k] + ' ชุด'; }).join(', ');
}

function escHtml_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
