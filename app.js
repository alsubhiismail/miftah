/* ===== 01-core.js ===== */
/* مفتاح · Miftah — تسليم واستلام الشقق
   One record (محضر) per move-in or move-out, built on SABCO's Unit Condition Report: the same rooms,
   items and repair-cost guide, plus photos, signatures, a move-in / move-out comparison and automatic totals. */
'use strict';

/* ------------------------------------------------------------ config */
const CFG = Object.assign({ supabaseUrl: '', supabaseKey: '', orgAr: 'سابكو العقارية', orgEn: 'SABCO Real Estate' }, window.MIFTAH_CONFIG || {});
const QS = new URLSearchParams(location.search);
// live when config.js names a Supabase project; the demo runs with ?demo=1, inside claude.ai, or before the project exists
const EMB = !!CFG.embedded;
const DEMO = !CFG.supabaseUrl || !CFG.supabaseKey || QS.get('demo') === '1' || EMB;
const LIVE = !DEMO;
const P = DEMO ? 'miftah.demo.' : 'miftah.live.';
const VENDOR = Object.assign({ jsqr: 'vendor/jsQR.js', qrcode: 'vendor/qrcode.js' }, CFG.vendor || {});
const APP_URL = String(CFG.appUrl || (location.origin + location.pathname)).replace(/index\.html$/, '');
const TZ = 'Asia/Muscat';
const OFFSET = 4 * 3600e3; // Oman has no daylight saving
const CDN = { exceljs: 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js' };

/* ------------------------------------------------------------ storage */
const MEM = {};
let QUOTA_HIT = false;
const store = {
  get(k, d) {
    if (Object.prototype.hasOwnProperty.call(MEM, k)) return MEM[k];
    try { const v = localStorage.getItem(k); if (v != null) return (MEM[k] = JSON.parse(v)); } catch (e) { /* private mode */ }
    return d;
  },
  set(k, v) { MEM[k] = v; try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { QUOTA_HIT = true; return false; } },
  del(k) { delete MEM[k]; try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }
};
const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));

/* ------------------------------------------------------------ helpers */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
function D(x) {
  if (x instanceof Date) return x;
  if (typeof x === 'number') return new Date(x);
  if (!x) return new Date(NaN);
  return new Date(String(x).replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1'));
}
const iso = ms => new Date(ms).toISOString();
const nowIso = () => new Date().toISOString();
function fmt(x, opts) {
  const d = D(x); if (isNaN(d)) return '';
  try { return new Intl.DateTimeFormat(LANG === 'ar' ? 'ar-OM-u-nu-latn' : 'en-GB', Object.assign({ timeZone: TZ }, opts)).format(d); }
  catch (e) { return d.toLocaleString(); }
}
const fDate = x => fmt(x, { day: 'numeric', month: 'short', year: 'numeric' });
const fDay = x => fmt(x, { weekday: 'short', day: 'numeric', month: 'short' });
const fDT = x => fmt(x, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const fTime = x => fmt(x, { hour: '2-digit', minute: '2-digit', hour12: false });
const fNum = (v, d) => (v == null || isNaN(v) ? '—' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d || 0, maximumFractionDigits: d == null ? 3 : d }));
const money = v => { const n = Math.round((+v || 0) * 1000) / 1000; return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 }); };
const omr = v => `${money(v)} ${t('omr')}`;
const fPhone = p => { const d = String(p || '').replace(/\D/g, ''); return d.length === 11 && d.indexOf('968') === 0 ? '+968 ' + d.slice(3, 7) + ' ' + d.slice(7) : (p || ''); };
const dayStart = () => { const n = Date.now() + OFFSET; return n - (n % 864e5) - OFFSET; };
function dayKey(x) { const d = new Date(D(x).getTime() + OFFSET); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); }
function ymNow() { const d = new Date(Date.now() + OFFSET); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); }
function ymShift(ym, k) { let [y, m] = ym.split('-').map(Number); m += k; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } return y + '-' + String(m).padStart(2, '0'); }
function ymRange(ym) { const [y, m] = ym.split('-').map(Number); return [Date.UTC(y, m - 1, 1) - OFFSET, Date.UTC(y, m, 1) - OFFSET]; }
function ymLabel(ym) { const [y, m] = ym.split('-').map(Number); return fmt(new Date(Date.UTC(y, m - 1, 15)), { month: 'long', year: 'numeric' }); }
// a value from <input type="datetime-local"> is Muscat wall time; read it as numbers, never as text (Safari)
function muscatIso(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - OFFSET).toISOString();
}
function localInput(x) {
  const d = new Date(D(x).getTime() + OFFSET);
  if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
function initials(n) { const p = String(n || '').trim().split(/\s+/); return esc(((p[0] || '')[0] || '') + ((p[1] || '')[0] || '')); }
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const CODE_ABC = 'abcdefghijkmnpqrstuvwxyz23456789';
const code6 = () => Array.from({ length: 6 }, () => CODE_ABC[Math.floor(Math.random() * CODE_ABC.length)]).join('');
const sum = a => a.reduce((s, v) => s + (+v || 0), 0);

/* ------------------------------------------------------------ icons */
const I = d => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const MARK = `<svg class="mark" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#8B7E49"/><g fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="14.5" cy="20" r="6"/><path d="M20.5 20h12.5M28 20v4.6M32.6 20v3.2"/></g><circle cx="14.5" cy="20" r="1.9" fill="#fff"/></svg>`;
const ICON = {
  home: I('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
  building: I('<rect x="4" y="2" width="16" height="20" rx="1"/><path d="M9 22v-4h6v4M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/>'),
  chart: I('<path d="M4 20V11M10 20V5M16 20v-7M21 20H3"/>'),
  gear: I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  logout: I('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
  camera: I('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>'),
  check: I('<path d="M20 6 9 17l-5-5"/>'),
  x: I('<path d="M18 6 6 18M6 6l12 12"/>'),
  dash: I('<path d="M6 12h12"/>'),
  alert: I('<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'),
  clock: I('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  calendar: I('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'),
  user: I('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  users: I('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>'),
  phone: I('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>'),
  back: I('<path d="M15 18 9 12l6-6"/>').replace('class="ic"', 'class="ic flip"'),
  next: I('<path d="m9 18 6-6-6-6"/>').replace('class="ic"', 'class="ic flip"'),
  prev: I('<path d="M15 18 9 12l6-6"/>').replace('class="ic"', 'class="ic flip"'),
  print: I('<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>'),
  download: I('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>'),
  copy: I('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  minus: I('<path d="M5 12h14"/>'),
  trash: I('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>'),
  key: I('<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2M17 6l3 3M14 9l2 2"/>'),
  meter: I('<path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>'),
  doc: I('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>'),
  pen: I('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  shield: I('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>'),
  send: I('<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>'),
  wa: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15l-1.4 5 5.1-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7a2.8 2.8 0 0 0 1.8-1.3 2.3 2.3 0 0 0 .2-1.3c-.1-.1-.2-.2-.4-.3z"/></svg>',
  undo: I('<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>'),
  door: I('<path d="M3 21h18M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><path d="M14.5 12.5h.01"/>'),
  in: I('<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>'),
  out: I('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
  qr: I('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v.01M14 21h7v-4M17 21v.01"/>'),
  coins: I('<circle cx="8" cy="8" r="6"/><path d="M18.1 10.4A6 6 0 1 1 10.3 18M7 6h1v4"/><path d="m16.7 13.9.7.7-2.8 2.8"/>'),
  image: I('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>'),
  search: I('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>')
};

/* ===== 02-lang.js ===== */
/* ------------------------------------------------------------ language */
let LANG = store.get('miftah.lang', null);
if (LANG !== 'ar' && LANG !== 'en') LANG = 'ar';
const L = {
  ar: {
    app: 'مفتاح', tagline: 'تسليم واستلام الشقق', lang_other: 'English', loading: 'جارٍ التحميل…', switch: 'تبديل المستخدم',
    demo_banner: 'نموذج تجريبي ببيانات افتراضية، يُحفظ في هذا الجهاز فقط', demo_switch: 'تبديل الدور',
    demo_title: 'مفتاح: محضر الشقة رقمياً من الباب إلى الاعتماد',
    demo_lead: 'نفس نموذج حالة الوحدة الذي تستخدمونه (Unit Condition Report) بغرفه وبنوده وأسعار الإصلاح، لكن على الجوال: فحص غرفة غرفة بالصور، ومقارنة تلقائية بين الدخول والخروج، وتوقيعات المستأجر والتأجير والمهندس واعتماد مدير المرافق، ثم محضر جاهز للطباعة.',
    demo_in: 'تسليم الشقة للمستأجر الجديد وتوثيق حالتها', demo_out: 'استلامها منه ومقارنتها بحالة الدخول وحساب ما عليه',
    demo_pick: 'ادخل بدور', demo_pick_hint: 'كل دور يرى ما يخصه. جرّب المسار كاملاً بتبديل الدور من الشريط العلوي.',
    role_manager_does: 'يعتمد المحاضر ويضبط الأسعار والفريق', role_leasing_does: 'يفتح المحضر ويوقّع مع المستأجر', role_engineer_does: 'يفحص البنود ويصوّر ويقدّر التكلفة',
    demo_tenant: 'نسخة المستأجر', demo_tenant_hint: 'بعد الاعتماد يصل المستأجر رابط يعرض محضره كاملاً بالصور والتوقيعات.', demo_tenant_btn: 'افتح محضر استلام معتمد',
    demo_note: 'البيانات افتراضية وتبقى على هذا الجهاز فقط.', demo_reset: 'إعادة ضبط البيانات التجريبية', demo_reset_done: 'أُعيد ضبط البيانات التجريبية',
    role_manager: 'مدير المرافق', role_leasing: 'فريق التأجير', role_engineer: 'مهندس المرافق', you: 'أنت',
    n_home: 'الرئيسية', n_flats: 'الوحدات', n_reports: 'التقارير', n_settings: 'الإعدادات',
    ty_in: 'تسليم', ty_out: 'استلام', rec_in: 'محضر تسليم', rec_out: 'محضر استلام', new_in: 'محضر تسليم جديد', new_out: 'محضر استلام جديد',
    new_in_lead: 'تسليم شقة شاغرة لمستأجر جديد وتوثيق حالتها عند الدخول.', new_out_lead: 'استلام شقة من مستأجرها عند الخروج ومقارنتها بمحضر الدخول.',
    st_open: 'قيد الفحص', st_signing: 'بانتظار التوقيع', st_approval: 'بانتظار الاعتماد', st_done: 'معتمد', st_cancelled: 'ملغى',
    step_open: 'الفحص', step_signing: 'التوقيع', step_approval: 'الاعتماد', step_done: 'مكتمل',
    home_title: 'المحاضر', done_month: 'معتمدة هذا الشهر', charges_month_omr: 'على المستأجرين هذا الشهر (ر.ع)', occupied_now: 'مؤجرة الآن',
    h_my_insp: 'فحوصاتي', h_my_lea: 'تنتظرك', h_my_mgr: 'بانتظار اعتمادك', h_active: 'قيد العمل', h_recent: 'آخر المحاضر المعتمدة',
    nothing_now: 'لا شيء ينتظرك الآن.', none_yet: 'لا توجد محاضر بعد.', total_due: 'على المستأجر', omr: 'ر.ع',
    flats_title: 'الوحدات', occupied: 'مؤجرة', vacant: 'شاغرة', has_record: 'محضر مفتوح', all_buildings: 'كل المباني', flat_search: 'رقم الشقة أو اسم المستأجر', occupied_short: 'مؤجرة', no_match: 'لا توجد وحدات مطابقة.',
    beds_1: 'غرفة نوم واحدة', beds_2: 'غرفتا نوم', beds_3: 'ثلاث غرف نوم', floor: 'الطابق', since: 'منذ', flat: 'شقة', the_flat: 'الشقة', building: 'المبنى',
    active_rec: 'المحضر المفتوح', flat_history: 'سجل الشقة', flat_damage: 'الأضرار المتكررة في الشقة', flat_damage_hint: 'البنود التي حُمّلت على المستأجرين عند الخروج عبر كل العقود السابقة.', item: 'البند', times: 'المرات', charged: 'المبلغ المحمّل',
    choose: 'اختر…', tenant: 'المستأجر', tenant_name: 'اسم المستأجر', mobile: 'رقم الجوال', email: 'البريد الإلكتروني', contract_no: 'رقم العقد',
    deposit: 'التأمين', deposit_omr: 'مبلغ التأمين (ر.ع)', deposit_hint: 'اختياري: ليُحسب المبلغ المسترد', when_in: 'موعد التسليم', when_out: 'موعد الاستلام',
    engineer: 'مهندس المرافق', leasing: 'فريق التأجير', create_rec: 'فتح المحضر', no_vacant: 'لا توجد شقق شاغرة بلا محضر مفتوح.', no_occupied: 'لا توجد شقق مؤجرة بلا محضر مفتوح.',
    record: 'المحضر', moved_in: 'محضر الدخول', rooms: 'الغرف والبنود', issues: 'ملاحظات', items: 'بند', keys_meters: 'المفاتيح والعدادات', keys_short: 'مفاتيح', missing: 'مفقودة',
    issues_in: 'ملاحظات موجودة عند الدخول', issues_in_hint: 'هذه لا تُحمّل على المستأجر عند خروجه.', charges: 'المبالغ على المستأجر', no_charges: 'لا توجد مبالغ على المستأجر.',
    extra_desc: 'بند إضافي (مثل التنظيف)', extra_add: 'إضافة مبلغ آخر', delete: 'حذف', refund: 'المسترد للمستأجر', due_more: 'مبلغ إضافي مستحق',
    signatures: 'التوقيعات', sig_engineer: 'مهندس المرافق', sig_tenant: 'المستأجر', sig_leasing: 'فريق التأجير', sig_manager: 'مدير المرافق (عن المؤجر)', not_signed: 'لم يوقّع بعد', with_reserve: 'مع تحفظ',
    timeline: 'سجل المحضر', ev_created: 'فُتح المحضر', ev_assigned: 'تعيين المهندس', ev_inspected: 'أُنهي الفحص ووقّع المهندس', ev_tenant_signed: 'وقّع المستأجر', ev_leasing_signed: 'وقّع فريق التأجير', ev_approved: 'اعتمده مدير المرافق', ev_returned: 'أُعيد للتعديل', ev_back: 'أُعيد للفحص', ev_cancelled: 'أُلغي',
    cancelled_note: 'أُلغي هذا المحضر', returned_by_mgr: 'ملاحظة مدير المرافق', back_note: 'سبب الإعادة للفحص', edit: 'تعديل',
    finish_insp: 'إنهاء الفحص والتوقيع', wait_insp: 'بانتظار إنهاء الفحص من {n}', sign_tenant: 'توقيع المستأجر', sign_leasing: 'توقيع فريق التأجير', back_insp: 'إعادة للفحص', wait_sign: 'بانتظار توقيع المستأجر وفريق التأجير',
    approve: 'اعتماد المحضر', send_back: 'إعادة للتعديل', wait_approval: 'بانتظار اعتماد مدير المرافق', view_doc: 'عرض المحضر وطباعته', copy_tenant: 'نسخ رابط المستأجر', wa_tenant: 'إرسال للمستأجر', cancel_rec: 'إلغاء المحضر',
    at_movein: 'عند الدخول', no_base: 'لا يوجد محضر دخول في النظام', s_ok: 'سليم', s_bad: 'ملاحظة', s_na: 'لا ينطبق', s_na_opt: 'لا يوجد', s_none: 'لم يُفحص',
    guide: 'دليل السعر', p_damage: 'حسب الضرر', p_model: 'حسب الموديل', note_ph: 'اكتب الملاحظة (مطلوبة)', extra_damage: 'الضرر زاد عن حالة الدخول ويُحمّل على المستأجر', extra_damage_short: 'ضرر إضافي',
    cost_tenant: 'المبلغ على المستأجر (ر.ع)', paint_once: 'الدهان محسوب مرة واحدة للغرفة', enter_amount: 'أدخل المبلغ', add_photo: 'صورة',
    all_ok: 'الكل سليم', all_ok_hint: 'يعلّم البنود غير المفحوصة سليمة، ثم عدّل ما به ملاحظة.', marked_ok: 'عُلّم {n} بنداً سليماً', to_record: 'العودة للمحضر',
    keys_remote: 'المفاتيح والريموت', keys_in_hint: 'عدد ما يُسلَّم للمستأجر من كل نوع.', keys_out_hint: 'عدد ما أعاده المستأجر. الناقص يُحسب بسعر المفتاح.', per_key: 'سعر المفتاح', handed: 'المسلَّم', returned: 'المُعاد',
    meters: 'قراءات الكهرباء والماء', meter: 'عداد', acc_no: 'رقم الحساب', read_in: 'القراءة عند الدخول', read_out: 'القراءة عند الخروج', read_at_in: 'قراءة الدخول', used: 'الاستهلاك', meter_photo: 'صورة العداد',
    cant_finish: 'بقيت بنود قبل إنهاء الفحص', cant_finish_hint: 'أكمل {n} بنداً:', and_more: 'و{n} غيرها', ok: 'حسناً', need_state: 'لم يُفحص', need_note: 'تحتاج ملاحظة', need_cost: 'أدخل المبلغ', need_count: 'أدخل العدد', need_handed: 'أدخل عدد المسلَّم عند الدخول', need_read: 'أدخل القراءة',
    finish_hint: 'بتوقيعك تؤكد أنك فحصت الوحدة بنداً بنداً.', finish_sign: 'وقّع وأنهِ الفحص', insp_done: 'أُنهي الفحص، والمحضر جاهز لتوقيع المستأجر',
    use_saved_sig: 'استخدم توقيعي المحفوظ', draw_new_sig: 'وقّع الآن', remember_sig: 'احفظ توقيعي لاستخدامه في المحاضر القادمة', signature: 'التوقيع', sign_here: 'وقّع هنا بإصبعك', clear: 'مسح',
    sign_tenant_hint: 'سلّم الجوال للمستأجر ليراجع ويوقّع.', tenant_signature: 'توقيع المستأجر', sign_reserve: 'يوقّع المستأجر مع تحفظ', reserve_note: 'نص التحفظ', tenant_signs: 'اعتماد توقيع المستأجر', tenant_signed: 'وُقّع المحضر من المستأجر',
    sign_leasing_hint: 'توقيعك يؤكد مراجعة المحضر مع المستأجر.', sign: 'توقيع', signed: 'تم التوقيع',
    approve_hint: 'باعتمادك يُقفل المحضر ويصبح نهائياً، ويصل المستأجرَ رابطُ نسخته.', approve_sign: 'اعتمد ووقّع', approved: 'اعتُمد المحضر',
    send_back_hint: 'يعود المحضر للفحص وتُلغى توقيعاته، وتظهر ملاحظتك للفريق.', sent_back: 'أُعيد المحضر للتعديل', back_insp_hint: 'يعود المحضر للفحص وتُلغى التوقيعات الحالية.', reopened: 'أُعيد المحضر للفحص',
    cancel_rec_hint: 'اكتب سبب الإلغاء.', cancelled: 'أُلغي المحضر', note: 'الملاحظة', cancel: 'إلغاء', save: 'حفظ', saved: 'تم الحفظ', close: 'إغلاق',
    edit_info: 'تعديل بيانات المحضر', link_copied: 'نُسخ رابط نسخة المستأجر', copied: 'تم النسخ', copy_fail: 'تعذّر النسخ',
    wa_msg: 'مرحباً {n}، هذا {ty} للوحدة {u} بعد اعتماده: {l}',
    total_label: 'الإجمالي', doc_draft: 'هذه معاينة: المحضر لم يُعتمد بعد.', doc_generated: 'أُصدر', print_pdf: 'طباعة / حفظ PDF', print_fail: 'تعذّرت الطباعة من هذا المتصفح',
    save_copy: 'حفظ نسخة للطباعة', save_unavailable: 'الحفظ غير متاح هنا. الطباعة وPDF تعمل من رابط البرنامج المستقل.', saved_file: 'تم حفظ الملف', save_busy: 'هناك طلب حفظ مفتوح، حاول بعد لحظة', save_host: 'لا يمكن الحفظ من هذا التطبيق، افتح الصفحة من المتصفح أو الكمبيوتر',
    tv_title: '{ty}', tv_hint: 'نسختك من المحضر المعتمد.', tv_not_found_live: 'هذا الرابط غير صحيح أو أن المحضر لم يُعتمد بعد.', tv_not_found: 'هذا الرابط غير صحيح أو أن المحضر لم يُعتمد بعد. في النموذج التجريبي يعمل الرابط على الجهاز الذي أُنشئ فيه فقط.',
    reports_title: 'التقارير', prev_month: 'الشهر السابق', next_month: 'الشهر التالي', k_moveins: 'تسليم', k_moveouts: 'استلام', k_charges: 'على المستأجرين (ر.ع)', k_avg: 'متوسط محضر الاستلام (ر.ع)', k_charged_pct: 'محاضر استلام فيها مبالغ', k_open_now: 'مفتوحة الآن',
    r_trend: 'آخر 12 شهراً', r_trend_hint: 'عدد المحاضر المعتمدة كل شهر.', r_top: 'أكثر البنود تضرراً', r_top_hint: 'ما حُمّل على المستأجرين في آخر 12 شهراً: عدد المرات والمبلغ.', r_by_building: 'حسب المبنى', r_list: 'محاضر الشهر', none_month: 'لا توجد محاضر معتمدة في هذا الشهر.',
    excel: 'تصدير Excel', xl_records: 'المحاضر', xl_damages: 'الأضرار', rec_no: 'رقم المحضر', type: 'النوع', date: 'التاريخ', room: 'الغرفة',
    set_prices: 'البنود والأسعار', set_keys: 'المفاتيح', set_flats: 'الوحدات', set_team: 'الفريق', set_general: 'عام',
    prices_hint: 'البنود ودليل تكلفة الإصلاح كما في نموذجكم الورقي. التعديل يسري على المحاضر الجديدة والمفتوحة.', from_beds: 'من {n} غرف', name_ar: 'الاسم بالعربية', name_en: 'الاسم بالإنجليزية', price: 'السعر', max: 'الحد الأعلى',
    pt_fixed: 'سعر ثابت', pt_range: 'من – إلى', pt_damage: 'حسب الضرر', pt_model: 'حسب الموديل', pt_none: 'بدون سعر', in_form: 'في النموذج', add_item: 'إضافة بند', new_item_ar: 'بند جديد', save_prices: 'حفظ البنود والأسعار',
    reset_prices: 'استعادة النموذج الأصلي', reset_prices_hint: 'تعود البنود والأسعار كما في النموذج الورقي، وتُحذف البنود المضافة.',
    keys_set_hint: 'أنواع المفاتيح وسعر كل مفتاح مفقود.', add_key: 'إضافة نوع مفتاح',
    flats_set_hint: 'نوع كل شقة يحدد غرفها في المحضر: غرفة النوم 2 من غرفتين فأكثر، وغرفة النوم 3 لثلاث غرف.', flat_type: 'نوع الشقة', flat_no: 'رقم الشقة', add_flat: 'إضافة شقة', add_building: 'إضافة مبنى', b_code: 'رمز المبنى',
    team_hint: 'المدير وحده يضيف أعضاء الفريق ويحذفهم.', add_member: 'إضافة عضو', edit_member: 'تعديل العضو', name: 'الاسم', role: 'الدور', remove: 'حذف', remove_member: 'حذف العضو', remove_member_hint: 'سيتوقف دخول {n}، وتبقى محاضره السابقة باسمه.', removed: 'تم الحذف',
    pin_later: 'الدخول برقم الجوال والرمز السري يُفعَّل مع التشغيل الفعلي.',
    org_ar: 'اسم الجهة بالعربية', org_en: 'اسم الجهة بالإنجليزية', decl_title: 'نص الإقرار', decl_hint: 'يظهر فوق توقيع المستأجر. {name} يُستبدل باسمه.',
    decl_in_ar: 'إقرار التسليم (عربي)', decl_in_en: 'إقرار التسليم (إنجليزي)', decl_out_ar: 'إقرار الاستلام (عربي)', decl_out_en: 'إقرار الاستلام (إنجليزي)',
    my_sig: 'توقيعي المحفوظ', sig_forget: 'حذف توقيعي المحفوظ', no_saved_sig: 'لا يوجد توقيع محفوظ. يُحفظ عند أول توقيع لك.',
    rec_created: 'فُتح المحضر', to_home: 'إلى الرئيسية', back: 'رجوع',
    err_unknown: 'حدث خطأ غير متوقع. أعد المحاولة.', err_auth: 'انتهت الجلسة. ادخل من جديد.', err_forbidden: 'هذا الإجراء ليس من صلاحيتك.', err_not_found: 'غير موجود.', err_state: 'تغيّرت حالة المحضر. حدّث الصفحة.',
    err_unit_busy: 'لهذه الشقة محضر مفتوح بالفعل.', err_unit_occupied: 'الشقة مؤجرة: افتح محضر استلام أولاً.', err_unit_vacant: 'الشقة شاغرة: لا يوجد مستأجر لاستلامها منه.', err_tenant_name: 'اكتب اسم المستأجر.', err_bad_input: 'بيانات غير صحيحة.',
    err_incomplete: 'بقي {n} بنداً لم يكتمل.', err_sig_required: 'التوقيع مطلوب.', err_note_required: 'اكتب الملاحظة.', err_photo_max: 'ثلاث صور كحد أقصى لكل بند.', err_name_required: 'الاسم مطلوب.', err_one_manager: 'للبرنامج مدير واحد.',
    err_not_self: 'لا يمكن تعديل حسابك بهذه الطريقة.', err_has_open: 'لديه محاضر مفتوحة. انقلها لغيره أولاً.', err_flat_required: 'رقم الشقة مطلوب.', err_flat_exists: 'رقم الشقة موجود في المبنى.',
    err_quota: 'امتلأت مساحة النموذج التجريبي في هذا الجهاز. احذف بعض الصور.', err_lib: 'تعذّر تحميل المكتبة. تحقق من الإنترنت.', err_image: 'تعذّر قراءة الصورة.', err_choose_flat: 'اختر الشقة.', err_when: 'حدّد الموعد.', err_choose_eng: 'اختر المهندس.',
    err_note: 'اكتب الملاحظة.', err_required: 'مطلوب.', err_reserve: 'اكتب نص التحفظ.',
    sign_out: 'خروج', scan: 'مسح QR', pin: 'الرمز السري (6 أرقام)', pin_again: 'أعد كتابة الرمز', pin_old: 'الرمز الحالي', pin_new: 'الرمز الجديد', my_pin: 'تغيير رمزي السري',
    pin_keep: 'اتركه فارغاً ليبقى الرمز كما هو، أو اكتب رمزاً جديداً لإعادة تعيينه.', pin_give: 'رمز مقترح، سلّمه للموظف مع الرابط ويغيّره لاحقاً من الإعدادات.',
    member_ready: 'بيانات الدخول', member_ready_hint: 'أرسلها للموظف. يدخل برقم جواله وهذا الرمز، ولا يظهر الرمز مرة أخرى.', send_wa: 'إرسال بالواتساب',
    wa_staff: 'السلام عليكم {n}\nتم إنشاء حسابك في «مفتاح» لتسليم واستلام الشقق:\n{l}\nرقم الجوال: {p}\nالرمز السري: {c}',
    login_title: 'تسجيل الدخول', login_lead: 'ادخل برقم جوالك والرمز السري الذي أعطاك إياه مدير المرافق.', login_after_qr: 'ادخل أولاً، وبعدها تفتح لك قائمة هذه الشقة مباشرة.', login_btn: 'دخول',
    login_forgot: 'نسيت الرمز؟ اطلب من مدير المرافق إعادة تعيينه.',
    setup_title: 'إعداد أول مرة', setup_lead: 'أنشئ حساب مدير المرافق. هذا الحساب وحده يدير الأسعار والشقق والفريق ويعتمد المحاضر، وتظهر هذه الصفحة مرة واحدة فقط.', setup_btn: 'إنشاء الحساب', setup_done: 'تم إنشاء حسابك. أضف الآن فريق التأجير والمهندسين.',
    sc_title: 'امسح رمز الشقة', sc_hint: 'وجّه الكاميرا إلى ملصق QR على باب الشقة.', sc_no_cam: 'تعذّر فتح الكاميرا. اسمح للمتصفح باستخدامها، أو امسح الملصق بكاميرا الجوال مباشرة.', sc_other: 'هذا الرمز ليس ملصق شقة من مفتاح.', sc_sim: 'تجربة: محاكاة مسح ملصق',
    q_unknown: 'هذه الشقة غير موجودة في مفتاح أو أُوقفت.', q_opened: 'فُتحت قائمة {u}', q_none_open: 'لا يوجد محضر مفتوح لهذه الشقة الآن. يفتحه فريق التأجير ويسنده لك، وبعدها يفتح الملصق القائمة مباشرة.',
    set_qr: 'ملصقات QR', qr_hint: 'ملصق لكل شقة يُلصق داخل باب الشقة أو بجانب العدادات. يمسحه المهندس أو موظف التأجير بكاميرا الجوال فتفتح قائمة التسليم أو الاستلام لهذه الشقة مباشرة. يعمل للموظفين فقط بعد الدخول. 12 ملصقاً في كل صفحة A4.', qr_print: 'طباعة {n} ملصق', ql_staff: 'للموظفين: امسح لفتح محضر الشقة',
    err_bad_login: 'رقم الجوال أو الرمز غير صحيح.', err_locked: 'أُوقف الدخول 15 دقيقة بعد محاولات خاطئة.', err_pin_format: 'الرمز 6 أرقام.', err_pin_match: 'الرمزان غير متطابقين.', err_bad_pin: 'الرمز الحالي غير صحيح.',
    err_phone_required: 'اكتب رقم جوال صحيحاً.', err_phone_taken: 'هذا الرقم مسجّل لموظف آخر.', err_already_setup: 'تم الإعداد من قبل. ادخل برقمك.', err_network: 'لا يوجد اتصال بالخادم. تحقق من الإنترنت.', err_one_manager: 'حساب مدير المرافق واحد فقط.'
  },
  en: {
    app: 'Miftah', tagline: 'Flat move-in & move-out', lang_other: 'عربي', loading: 'Loading…', switch: 'Switch user',
    demo_banner: 'Demo with sample data, kept on this device only', demo_switch: 'Switch role',
    demo_title: 'Miftah: the unit condition report, from the door to approval',
    demo_lead: 'The same Unit Condition Report you use today, with its rooms, items and repair-cost guide, on a phone: room-by-room inspection with photos, an automatic move-in / move-out comparison, signatures from the tenant, leasing and the engineer, FM manager approval, and a report ready to print.',
    demo_in: 'Hand the flat to a new tenant and record its condition', demo_out: 'Take it back, compare with move-in and price what the tenant owes',
    demo_pick: 'Enter as', demo_pick_hint: 'Each role sees its own work. Try the whole flow by switching role from the top bar.',
    role_manager_does: 'approves reports, sets prices and team', role_leasing_does: 'opens reports and signs with the tenant', role_engineer_does: 'inspects, photographs and prices damage',
    demo_tenant: 'Tenant copy', demo_tenant_hint: 'Once approved, the tenant gets a link to the full report with photos and signatures.', demo_tenant_btn: 'Open an approved move-out report',
    demo_note: 'Sample data stays on this device only.', demo_reset: 'Reset the demo data', demo_reset_done: 'Demo data reset',
    role_manager: 'FM manager', role_leasing: 'Leasing team', role_engineer: 'Facility engineer', you: 'You',
    n_home: 'Home', n_flats: 'Flats', n_reports: 'Reports', n_settings: 'Settings',
    ty_in: 'Move in', ty_out: 'Move out', rec_in: 'Move-in report', rec_out: 'Move-out report', new_in: 'New move-in', new_out: 'New move-out',
    new_in_lead: 'Hand a vacant flat to a new tenant and record its condition at move-in.', new_out_lead: 'Take a flat back from its tenant and compare it with the move-in report.',
    st_open: 'Inspecting', st_signing: 'Awaiting signatures', st_approval: 'Awaiting approval', st_done: 'Approved', st_cancelled: 'Cancelled',
    step_open: 'Inspection', step_signing: 'Signatures', step_approval: 'Approval', step_done: 'Done',
    home_title: 'Condition reports', done_month: 'Approved this month', charges_month_omr: 'Charged to tenants this month (OMR)', occupied_now: 'Occupied now',
    h_my_insp: 'My inspections', h_my_lea: 'Waiting for you', h_my_mgr: 'Awaiting your approval', h_active: 'In progress', h_recent: 'Recently approved',
    nothing_now: 'Nothing is waiting for you.', none_yet: 'No reports yet.', total_due: 'Tenant pays', omr: 'OMR',
    flats_title: 'Flats', occupied: 'Occupied', vacant: 'Vacant', has_record: 'Report open', all_buildings: 'All buildings', flat_search: 'Flat number or tenant name', occupied_short: 'occupied', no_match: 'No matching flats.',
    beds_1: '1 bedroom', beds_2: '2 bedrooms', beds_3: '3 bedrooms', floor: 'Floor', since: 'since', flat: 'Flat', the_flat: 'Flat', building: 'Building',
    active_rec: 'Open report', flat_history: 'Flat history', flat_damage: 'Recurring damage in this flat', flat_damage_hint: 'Items charged to tenants at move-out, across all past leases.', item: 'Item', times: 'Times', charged: 'Charged',
    choose: 'Choose…', tenant: 'Tenant', tenant_name: 'Tenant name', mobile: 'Mobile', email: 'Email', contract_no: 'Contract no.',
    deposit: 'Deposit', deposit_omr: 'Security deposit (OMR)', deposit_hint: 'Optional: to work out the refund', when_in: 'Move-in time', when_out: 'Move-out time',
    engineer: 'Facility engineer', leasing: 'Leasing team', create_rec: 'Open report', no_vacant: 'No vacant flats without an open report.', no_occupied: 'No occupied flats without an open report.',
    record: 'Report', moved_in: 'Move-in report', rooms: 'Rooms and items', issues: 'remarks', items: 'items', keys_meters: 'Keys and meters', keys_short: 'keys', missing: 'missing',
    issues_in: 'Remarks at move-in', issues_in_hint: 'These are not charged to the tenant at move-out.', charges: 'Charged to tenant', no_charges: 'Nothing charged to the tenant.',
    extra_desc: 'Other charge (e.g. cleaning)', extra_add: 'Add another charge', delete: 'Delete', refund: 'Refund to tenant', due_more: 'Balance due',
    signatures: 'Signatures', sig_engineer: 'Facility engineer', sig_tenant: 'Tenant', sig_leasing: 'Leasing team', sig_manager: 'FM manager (for landlord)', not_signed: 'Not signed yet', with_reserve: 'With reservation',
    timeline: 'Report history', ev_created: 'Report opened', ev_assigned: 'Engineer assigned', ev_inspected: 'Inspection finished and signed by engineer', ev_tenant_signed: 'Tenant signed', ev_leasing_signed: 'Leasing signed', ev_approved: 'Approved by FM manager', ev_returned: 'Sent back for changes', ev_back: 'Back to inspection', ev_cancelled: 'Cancelled',
    cancelled_note: 'This report was cancelled', returned_by_mgr: 'FM manager’s note', back_note: 'Reason for re-inspection', edit: 'Edit',
    finish_insp: 'Finish inspection and sign', wait_insp: 'Waiting for {n} to finish the inspection', sign_tenant: 'Tenant signature', sign_leasing: 'Leasing signature', back_insp: 'Back to inspection', wait_sign: 'Waiting for tenant and leasing signatures',
    approve: 'Approve report', send_back: 'Send back', wait_approval: 'Waiting for FM manager approval', view_doc: 'View and print report', copy_tenant: 'Copy tenant link', wa_tenant: 'Send to tenant', cancel_rec: 'Cancel report',
    at_movein: 'At move-in', no_base: 'No move-in report in the system', s_ok: 'Good', s_bad: 'Remark', s_na: 'N/A', s_na_opt: 'None', s_none: 'Not checked',
    guide: 'Price guide', p_damage: 'Based on damage', p_model: 'Based on model', note_ph: 'Write the remark (required)', extra_damage: 'Damage is worse than at move-in: charge the tenant', extra_damage_short: 'new damage',
    cost_tenant: 'Charge to tenant (OMR)', paint_once: 'Painting is charged once per room', enter_amount: 'Enter the amount', add_photo: 'Photo',
    all_ok: 'All good', all_ok_hint: 'Marks unchecked items good; then change those with remarks.', marked_ok: '{n} items marked good', to_record: 'Back to report',
    keys_remote: 'Keys and remote', keys_in_hint: 'How many of each are handed to the tenant.', keys_out_hint: 'How many the tenant returned. Missing keys are charged per key.', per_key: 'Price per key', handed: 'Handed', returned: 'Returned',
    meters: 'Electricity and water readings', meter: 'Meter', acc_no: 'Account no.', read_in: 'Reading at move-in', read_out: 'Reading at move-out', read_at_in: 'Move-in reading', used: 'Used', meter_photo: 'Meter photo',
    cant_finish: 'Some items are still open', cant_finish_hint: 'Complete {n} items:', and_more: 'and {n} more', ok: 'OK', need_state: 'not checked', need_note: 'needs a remark', need_cost: 'enter the amount', need_count: 'enter the count', need_handed: 'enter how many were handed at move-in', need_read: 'enter the reading',
    finish_hint: 'Your signature confirms you inspected the unit item by item.', finish_sign: 'Sign and finish', insp_done: 'Inspection finished; ready for the tenant to sign',
    use_saved_sig: 'Use my saved signature', draw_new_sig: 'Sign now', remember_sig: 'Save my signature for future reports', signature: 'Signature', sign_here: 'Sign here with your finger', clear: 'Clear',
    sign_tenant_hint: 'Hand the phone to the tenant to review and sign.', tenant_signature: 'Tenant signature', sign_reserve: 'Tenant signs with a reservation', reserve_note: 'Reservation', tenant_signs: 'Confirm tenant signature', tenant_signed: 'Signed by the tenant',
    sign_leasing_hint: 'Your signature confirms the report was reviewed with the tenant.', sign: 'Sign', signed: 'Signed',
    approve_hint: 'Approving locks the report as final and sends the tenant a link to their copy.', approve_sign: 'Approve and sign', approved: 'Report approved',
    send_back_hint: 'The report goes back to inspection, its signatures are removed, and the team sees your note.', sent_back: 'Sent back for changes', back_insp_hint: 'The report goes back to inspection and current signatures are removed.', reopened: 'Back to inspection',
    cancel_rec_hint: 'Write the reason for cancelling.', cancelled: 'Report cancelled', note: 'Note', cancel: 'Cancel', save: 'Save', saved: 'Saved', close: 'Close',
    edit_info: 'Edit report details', link_copied: 'Tenant link copied', copied: 'Copied', copy_fail: 'Could not copy',
    wa_msg: 'Hello {n}, here is the approved {ty} for {u}: {l}',
    total_label: 'Total', doc_draft: 'Preview: this report is not approved yet.', doc_generated: 'Issued', print_pdf: 'Print / save PDF', print_fail: 'This browser could not print',
    save_copy: 'Save a printable copy', save_unavailable: 'Saving is not available here. Printing and PDF work from the app’s own link.', saved_file: 'File saved', save_busy: 'A save is already waiting, try again in a moment', save_host: 'This app cannot save files; open the page in a browser or on a computer',
    tv_title: '{ty}', tv_hint: 'Your copy of the approved report.', tv_not_found_live: 'This link is wrong or the report is not approved yet.', tv_not_found: 'This link is wrong or the report is not approved yet. In the demo, links work only on the device where they were made.',
    reports_title: 'Reports', prev_month: 'Previous month', next_month: 'Next month', k_moveins: 'Move-ins', k_moveouts: 'Move-outs', k_charges: 'Charged to tenants (OMR)', k_avg: 'Average per move-out (OMR)', k_charged_pct: 'Move-outs with charges', k_open_now: 'Open now',
    r_trend: 'Last 12 months', r_trend_hint: 'Approved reports per month.', r_top: 'Most damaged items', r_top_hint: 'Charged to tenants over the last 12 months: times and amount.', r_by_building: 'By building', r_list: 'This month’s reports', none_month: 'No approved reports this month.',
    excel: 'Export Excel', xl_records: 'Reports', xl_damages: 'Damages', rec_no: 'Report no.', type: 'Type', date: 'Date', room: 'Room',
    set_prices: 'Items and prices', set_keys: 'Keys', set_flats: 'Flats', set_team: 'Team', set_general: 'General',
    prices_hint: 'Items and the repair-cost guide as on your paper form. Changes apply to new and open reports.', from_beds: 'from {n} bedrooms', name_ar: 'Arabic name', name_en: 'English name', price: 'Price', max: 'Maximum',
    pt_fixed: 'Fixed price', pt_range: 'From – to', pt_damage: 'Based on damage', pt_model: 'Based on model', pt_none: 'No price', in_form: 'On the form', add_item: 'Add item', new_item_ar: 'بند جديد', save_prices: 'Save items and prices',
    reset_prices: 'Restore the original form', reset_prices_hint: 'Items and prices go back to the paper form; added items are removed.',
    keys_set_hint: 'Key types and the price of each missing key.', add_key: 'Add key type',
    flats_set_hint: 'Each flat’s type sets its rooms: Bedroom 2 from two bedrooms, Bedroom 3 for three.', flat_type: 'Flat type', flat_no: 'Flat no.', add_flat: 'Add flat', add_building: 'Add building', b_code: 'Building code',
    team_hint: 'Only the manager adds and removes team members.', add_member: 'Add member', edit_member: 'Edit member', name: 'Name', role: 'Role', remove: 'Remove', remove_member: 'Remove member', remove_member_hint: '{n} will no longer sign in; their past reports keep their name.', removed: 'Removed',
    pin_later: 'Sign-in with mobile number and PIN comes with going live.',
    org_ar: 'Organisation name (Arabic)', org_en: 'Organisation name (English)', decl_title: 'Declaration', decl_hint: 'Shown above the tenant’s signature. {name} becomes their name.',
    decl_in_ar: 'Move-in declaration (Arabic)', decl_in_en: 'Move-in declaration (English)', decl_out_ar: 'Move-out declaration (Arabic)', decl_out_en: 'Move-out declaration (English)',
    my_sig: 'My saved signature', sig_forget: 'Delete my saved signature', no_saved_sig: 'No saved signature. It is saved the first time you sign.',
    rec_created: 'Report opened', to_home: 'Go home', back: 'Back',
    err_unknown: 'Something went wrong. Try again.', err_auth: 'Your session ended. Sign in again.', err_forbidden: 'This is not part of your role.', err_not_found: 'Not found.', err_state: 'The report changed. Refresh the page.',
    err_unit_busy: 'This flat already has an open report.', err_unit_occupied: 'The flat is occupied: open a move-out first.', err_unit_vacant: 'The flat is vacant: there is no tenant to take it back from.', err_tenant_name: 'Write the tenant’s name.', err_bad_input: 'Invalid data.',
    err_incomplete: '{n} items are still incomplete.', err_sig_required: 'A signature is required.', err_note_required: 'Write the note.', err_photo_max: 'Three photos at most per item.', err_name_required: 'Name is required.', err_one_manager: 'The app has one manager.',
    err_not_self: 'You cannot change your own account this way.', err_has_open: 'They have open reports. Reassign them first.', err_flat_required: 'Flat number is required.', err_flat_exists: 'That flat number exists in this building.',
    err_quota: 'The demo storage on this device is full. Delete some photos.', err_lib: 'Could not load the library. Check the internet.', err_image: 'Could not read the image.', err_choose_flat: 'Choose the flat.', err_when: 'Set the time.', err_choose_eng: 'Choose the engineer.',
    err_note: 'Write the note.', err_required: 'Required.', err_reserve: 'Write the reservation.',
    sign_out: 'Sign out', scan: 'Scan QR', pin: 'PIN (6 digits)', pin_again: 'PIN again', pin_old: 'Current PIN', pin_new: 'New PIN', my_pin: 'Change my PIN',
    pin_keep: 'Leave empty to keep the PIN, or type a new one to reset it.', pin_give: 'A suggested PIN: give it to the person with the link; they can change it in Settings.',
    member_ready: 'Sign-in details', member_ready_hint: 'Send these to the person. They sign in with their mobile number and this PIN; it is not shown again.', send_wa: 'Send on WhatsApp',
    wa_staff: 'Hello {n}\nYour Miftah account (move-in / move-out) is ready:\n{l}\nMobile: {p}\nPIN: {c}',
    login_title: 'Sign in', login_lead: 'Use your mobile number and the PIN the FM manager gave you.', login_after_qr: 'Sign in first; this flat\'s checklist opens right after.', login_btn: 'Sign in',
    login_forgot: 'Forgot your PIN? Ask the FM manager to reset it.',
    setup_title: 'First-time setup', setup_lead: 'Create the FM manager account. Only this account manages prices, flats and the team and approves reports. This page appears once.', setup_btn: 'Create account', setup_done: 'Your account is ready. Now add the leasing team and engineers.',
    sc_title: 'Scan the flat code', sc_hint: 'Point the camera at the QR sticker on the flat door.', sc_no_cam: 'Could not open the camera. Allow camera access, or scan the sticker with the phone camera.', sc_other: 'This is not a Miftah flat sticker.', sc_sim: 'Demo: simulate a scan',
    q_unknown: 'This flat is not in Miftah or was switched off.', q_opened: 'Opened the checklist for {u}', q_none_open: 'No report is open for this flat now. Leasing opens it and assigns it to you; then the sticker opens the checklist directly.',
    set_qr: 'QR stickers', qr_hint: 'One sticker per flat, inside the flat door or by the meters. The engineer or leasing officer scans it with the phone camera and the flat\'s move-in or move-out checklist opens. Staff only, after signing in. 12 stickers per A4 page.', qr_print: 'Print {n} stickers', ql_staff: 'Staff: scan to open this flat\'s report',
    err_bad_login: 'Wrong mobile number or PIN.', err_locked: 'Sign-in paused for 15 minutes after wrong attempts.', err_pin_format: 'The PIN is 6 digits.', err_pin_match: 'The PINs do not match.', err_bad_pin: 'The current PIN is wrong.',
    err_phone_required: 'Enter a valid mobile number.', err_phone_taken: 'This number belongs to another staff member.', err_already_setup: 'Setup is already done. Sign in with your number.', err_network: 'Cannot reach the server. Check the internet.', err_one_manager: 'There is one FM manager account only.'
  }
};
function t(k, p) {
  let s = L[LANG][k];
  if (s == null) s = L.ar[k];
  if (s == null) return k;
  if (p) s = s.replace(/\{(\w+)\}/g, (m, n) => (p[n] != null ? p[n] : ''));
  return s;
}
function applyLang() {
  document.documentElement.lang = LANG;
  document.documentElement.dir = LANG === 'ar' ? 'rtl' : 'ltr';
  document.title = `${t('app')} · ${t('tagline')}`;
}
function setLang(l) { LANG = l === 'en' ? 'en' : 'ar'; store.set('miftah.lang', LANG); render(); }

/* ===== 03-form.js ===== */
/* ------------------------------------------------------------ the form
   SABCO Properties "Unit Condition Report (Move in / Move out)": sections, items and the repair-cost guide
   exactly as on the paper checklist. Prices are OMR. Walls and ceilings share one painting price per room. */
// price guide: fixed (v), range (min..max), damage ("based on damage"), model ("based on model"), none ("x" on the form)
const PR = {
  paint: () => ({ t: 'fixed', v: 25, g: 'paint' }),
  damage: () => ({ t: 'damage' }),
  model: () => ({ t: 'model' }),
  none: () => ({ t: 'none' }),
  fixed: v => ({ t: 'fixed', v }),
  range: (min, max) => ({ t: 'range', min, max })
};
const IT = (k, ar, en, price, opt) => ({ k, ar, en, price, opt: !!opt });
const ROOM = () => [IT('walls', 'الجدران', 'Walls', PR.paint()), IT('ceilings', 'الأسقف', 'Ceilings', PR.paint()), IT('floor', 'الأرضية', 'Floor', PR.damage())];
const BEDROOM = () => [...ROOM(),
  IT('lights', 'الإنارة والمراوح واللمبات', 'Light fixtures / ceiling fan / bulbs', PR.range(5, 30)),
  IT('lock', 'القفل ومقبض الباب', 'Lock / door handle', PR.range(5, 25)),
  IT('closets', 'الخزائن الحائطية (إن وجدت)', 'Closets (if any)', PR.none(), 1),
  IT('windows', 'النوافذ والستائر والشبك', 'Windows / coverings / screens', PR.none()),
  IT('outlets', 'المقابس الكهربائية', 'Electrical outlets', PR.range(5, 20)),
  IT('ac', 'المكيفات وأجهزة التحكم', 'AC units / remote', PR.none())];
const FORM_DEFAULT = () => [
  { k: 'entrance', no: 1, ar: 'المدخل', en: 'Entrance', beds: 1, items: [...ROOM(),
    IT('lights', 'الإنارة واللمبات', 'Light fixtures / bulbs', PR.range(5, 30)),
    IT('door', 'الباب وطقم القفل', 'Door and lock set', PR.range(10, 25)),
    IT('elec', 'الأدوات الكهربائية', 'Electrical items', PR.range(5, 20))] },
  { k: 'kitchen', no: 2, ar: 'المطبخ', en: 'Kitchen', beds: 1, items: [...ROOM(),
    IT('counter', 'سطح العمل', 'Countertop', PR.none()),
    IT('cabinets', 'الخزائن وأبوابها', 'Cabinets and doors', PR.range(50, 130)),
    IT('stove', 'الموقد (إن وجد)', 'Stove / stove top (if any)', PR.model(), 1),
    IT('oven', 'الفرن (إن وجد)', 'Oven (if any)', PR.none(), 1),
    IT('exhaust', 'شفاط المطبخ', 'Exhaust fan', PR.fixed(10)),
    IT('taps', 'الخلاط والمغسلة والتصريف', 'Taps / sink / drain pipe', PR.range(8, 25)),
    IT('fridge', 'الثلاجة (إن وجدت)', 'Refrigerator (if any)', PR.none(), 1),
    IT('lock', 'القفل ومقبض الباب', 'Lock / door handle', PR.range(5, 25)),
    IT('closets', 'الخزائن الحائطية (إن وجدت)', 'Closets (if any)', PR.none(), 1),
    IT('dishwasher', 'غسالة الصحون (إن وجدت)', 'Dishwasher (if any)', PR.none(), 1),
    IT('lights', 'الإنارة واللمبات', 'Light fixtures / bulbs', PR.range(5, 30)),
    IT('windows', 'النوافذ والستائر والشبك', 'Windows / coverings / screens', PR.none()),
    IT('outlets', 'المقابس الكهربائية', 'Electrical outlets', PR.range(5, 20))] },
  { k: 'living', no: 3, ar: 'الصالة', en: 'Living room', beds: 1, items: [...ROOM(),
    IT('ac', 'المكيفات وأجهزة التحكم', 'AC units / remote', PR.none()),
    IT('lock', 'القفل ومقبض الباب', 'Lock / door handle', PR.range(5, 25)),
    IT('lights', 'الإنارة والمراوح واللمبات', 'Light fixtures / ceiling fans / bulbs', PR.range(5, 30)),
    IT('windows', 'النوافذ والستائر والشبك', 'Windows / coverings / screens', PR.none()),
    IT('outlets', 'المقابس الكهربائية', 'Electrical outlets', PR.range(5, 20))] },
  { k: 'master', no: 4, ar: 'غرفة النوم الرئيسية', en: 'Master bedroom', beds: 1, items: [...BEDROOM(),
    IT('mirror', 'مرآة الحمام', 'Washroom mirror', PR.fixed(7)),
    IT('shower', 'خلاط الدش', 'Shower mixer', PR.range(8, 10)),
    IT('taps', 'الخلاط والمغسلة والتصريف', 'Taps / sink / drain pipe', PR.range(8, 25)),
    IT('toilet', 'كرسي الحمام والغطاء والشفاط', 'Toilet seat / cover / exhaust fan', PR.range(10, 25))] },
  { k: 'bed2', no: 5, ar: 'غرفة النوم 2', en: 'Bedroom 2', beds: 2, items: BEDROOM() },
  { k: 'bath', no: 6, ar: 'الحمام', en: 'Bathroom', beds: 1, items: [...ROOM(),
    IT('mirror', 'المرآة', 'Mirror', PR.fixed(7)),
    IT('shower', 'خلاط الدش', 'Shower mixer', PR.range(8, 10)),
    IT('taps', 'الخلاط والمغسلة والتصريف', 'Taps / sink / drain pipe', PR.range(8, 25)),
    IT('toilet', 'كرسي الحمام والغطاء', 'Toilet seat / cover', PR.range(10, 20)),
    IT('door', 'القفل والمقبض والباب', 'Lock / handle / door', PR.range(5, 25)),
    IT('lights', 'الإنارة والمراوح واللمبات', 'Light fixtures / ceiling fan / bulbs', PR.range(5, 30)),
    IT('exhaust', 'الكهرباء والشفاط', 'Electrical / exhaust fan', PR.range(5, 25))] },
  { k: 'bed3', no: 7, ar: 'غرفة النوم 3', en: 'Bedroom 3', beds: 3, items: BEDROOM() }
];
const KEYS_DEFAULT = () => [
  { k: 'main', ar: 'مفاتيح الباب الرئيسي', en: 'Main door keys', price: 10 },
  { k: 'master', ar: 'مفاتيح غرفة النوم الرئيسية', en: 'Master bedroom keys', price: 8 },
  { k: 'kitchen', ar: 'مفاتيح المطبخ', en: 'Kitchen keys', price: 8 }
];
const METERS = [{ k: 'elec', ar: 'الكهرباء', en: 'Electricity' }, { k: 'water', ar: 'الماء', en: 'Water' }];
const DECL_DEFAULT = () => ({
  in_en: 'We ({name}), hereby confirm that the above and all other items were physically checked by us and found in good condition. Further we confirm that we shall return the same in good condition to the Landlord (SABCO), with the exception of normal wear & tear upon expiry of the lease agreement or any extended or renewed period thereof.',
  in_ar: 'نحن ({name}) نقرّ بأننا عاينّا البنود المذكورة أعلاه وجميع البنود الأخرى معاينةً فعلية ووجدناها في حالة جيدة، ونتعهد بإعادتها بحالة جيدة إلى المؤجر (سابكو)، باستثناء الاستهلاك الطبيعي، عند انتهاء عقد الإيجار أو أي فترة تمديد أو تجديد له.',
  out_en: 'I ({name}) confirm that the unit was inspected in my presence on the date above and that I returned the keys listed, and I accept the findings and the total amount stated in this report.',
  out_ar: 'أقرّ أنا ({name}) بأن الوحدة عوينت بحضوري في التاريخ المذكور أعلاه وأنني سلّمت المفاتيح المذكورة، وأوافق على ما ورد في هذا المحضر وعلى المبلغ الإجمالي المذكور فيه.'
});
const SETTINGS_DEFAULT = () => ({ v: 1, org: { ar: CFG.orgAr, en: CFG.orgEn }, form: FORM_DEFAULT(), keys: KEYS_DEFAULT(), decl: DECL_DEFAULT() });

/* ----- reading the form */
const secsFor = (st, beds) => st.form.filter(s => (s.beds || 1) <= (beds || 2) && !s.off);
const itemsOf = sec => sec.items.filter(i => !i.off);
const nm = o => (o ? (LANG === 'ar' ? o.ar || o.en : o.en || o.ar) : '');
function priceGuide(p) {
  if (!p) return '—';
  if (p.t === 'fixed') return money(p.v);
  if (p.t === 'range') return `${money(p.min)}–${money(p.max)}`;
  if (p.t === 'damage') return t('p_damage');
  if (p.t === 'model') return t('p_model');
  return '—';
}
const priceGuideEn = p => (!p ? 'x' : p.t === 'fixed' ? money(p.v) : p.t === 'range' ? `${money(p.min)} to ${money(p.max)}` : p.t === 'damage' ? 'Based on damage' : p.t === 'model' ? 'Based on model' : 'x');

/* ----- move-out: what the tenant pays
   An item marked ✗ at move-out is charged when it was fine at move-in (or there is no move-in record).
   One already ✗ at move-in is not charged unless the inspector marks new damage. Walls and ceilings of one
   room share the painting price once. Missing keys are charged per key. */
function chargeable(rec, base, key) {
  const x = rec.items[key];
  if (!x || x.s !== 'bad') return false;
  const b = base && base.items[key];
  if (b && b.s === 'bad') return !!x.extra;
  return true;
}
function suggestCost(st, rec, base, secK, itemK) {
  const sec = st.form.find(s => s.k === secK); if (!sec) return null;
  const it = sec.items.find(i => i.k === itemK); if (!it) return null;
  const p = it.price || {};
  if (p.g) {
    const first = itemsOf(sec).find(o => o.price && o.price.g === p.g && chargeable(rec, base, secK + '.' + o.k));
    if (first && first.k !== itemK) return 0;
  }
  if (p.t === 'fixed') return p.v;
  if (p.t === 'range') return p.min;
  return null;
}
// move-out: a damaged item the tenant pays for starts at the price list's suggestion (marked auto) until someone types an amount;
// auto amounts follow the shared painting price when walls or ceilings change
function autoCosts(st, rec, base, secK) {
  if (rec.type !== 'out') return;
  const sec = st.form.find(s => s.k === secK); if (!sec) return;
  itemsOf(sec).forEach(it => {
    const key = secK + '.' + it.k, x = rec.items[key];
    if (!x) return;
    if (chargeable(rec, base, key)) {
      if (x.cost == null || x.auto) { const v = suggestCost(st, rec, base, secK, it.k); if (v != null) { x.cost = v; x.auto = true; } else if (x.auto) { x.cost = null; delete x.auto; } }
    } else if (x.auto) { delete x.cost; delete x.auto; }
  });
}
function keyRows(st, rec, base) {
  return st.keys.map(k => {
    const handed = rec.type === 'out' ? (base ? (base.keys || {})[k.k] : (rec.keys_handed || {})[k.k]) : (rec.keys || {})[k.k];
    const back = rec.type === 'out' ? (rec.keys || {})[k.k] : null;
    const missing = rec.type === 'out' && handed != null && back != null ? Math.max(0, handed - back) : 0;
    return { k: k.k, ar: k.ar, en: k.en, price: k.price, handed: handed == null ? null : handed, back, missing, cost: missing * (+k.price || 0) };
  });
}
function charges(st, rec, base) {
  const lines = [];
  if (rec.type !== 'out') return { lines, items: 0, keys: 0, extras: 0, total: 0 };
  secsFor(st, rec.beds).forEach(sec => itemsOf(sec).forEach(it => {
    const key = sec.k + '.' + it.k, x = rec.items[key];
    if (chargeable(rec, base, key) && (+x.cost || 0) > 0) lines.push({ kind: 'item', key, sec, it, note: x.note, cost: +x.cost });
  }));
  const kr = keyRows(st, rec, base).filter(k => k.missing > 0);
  kr.forEach(k => lines.push({ kind: 'key', key: 'keys.' + k.k, label: k, note: '', qty: k.missing, cost: k.cost }));
  (rec.extras || []).forEach((e, i) => { if (+e.amt > 0) lines.push({ kind: 'extra', key: 'extra.' + i, label: e.d, cost: +e.amt }); });
  const items = sum(lines.filter(l => l.kind === 'item').map(l => l.cost)), keys = sum(kr.map(k => k.cost)), extras = sum(lines.filter(l => l.kind === 'extra').map(l => l.cost));
  return { lines, items, keys, extras, total: items + keys + extras };
}
// how far the inspection has gone: items with a state, out of the items on the form for this flat
function progress(st, rec) {
  let done = 0, all = 0, bad = 0;
  secsFor(st, rec.beds).forEach(sec => itemsOf(sec).forEach(it => { all++; const x = rec.items[sec.k + '.' + it.k]; if (x && x.s) { done++; if (x.s === 'bad') bad++; } }));
  return { done, all, bad, pct: all ? done / all : 0 };
}
function secProgress(rec, sec) {
  let done = 0, all = 0, bad = 0;
  itemsOf(sec).forEach(it => { all++; const x = rec.items[sec.k + '.' + it.k]; if (x && x.s) { done++; if (x.s === 'bad') bad++; } });
  return { done, all, bad };
}
// what still stops the inspection from being completed
function missingForInspection(st, rec, base) {
  const out = [];
  secsFor(st, rec.beds).forEach(sec => itemsOf(sec).forEach(it => {
    const key = sec.k + '.' + it.k, x = rec.items[key];
    if (!x || !x.s) out.push({ sec, it, why: 'state' });
    else if (x.s === 'bad' && !String(x.note || '').trim()) out.push({ sec, it, why: 'note' });
    else if (rec.type === 'out' && chargeable(rec, base, key) && (x.cost == null || x.cost === '' || isNaN(+x.cost))) out.push({ sec, it, why: 'cost' });
  }));
  st.keys.forEach(k => { if ((rec.keys || {})[k.k] == null) out.push({ key: k, why: 'keys' }); });
  if (rec.type === 'out' && !base) st.keys.forEach(k => { if ((rec.keys_handed || {})[k.k] == null) out.push({ key: k, why: 'handed' }); });
  METERS.forEach(m => { const v = (rec.meters || {})[m.k] || {}; if (v.read == null || v.read === '') out.push({ meter: m, why: 'meter' }); });
  return out;
}

/* ===== 04-demo.js ===== */
/* ------------------------------------------------------------ demo server
   The demo keeps everything in this browser. Every function here has the shape of the server function it
   will become (same name, same checks), so going live swaps the transport, not the screens. */
const Demo = (() => {
  const KEY = P + 'db.v1';
  const VER = 1;
  let db = null;
  const fail = (c, extra) => { const e = new Error(c); if (extra) e.extra = extra; throw e; };
  const save = () => { db.at = Date.now(); if (!store.set(KEY, db)) toastOnce('err_quota'); };
  let warned = false;
  function toastOnce(k) { if (!warned) { warned = true; setTimeout(() => toast(t(k), 'err'), 50); } }
  function load() {
    if (!db) {
      db = store.get(KEY, null);
      if (!db || db.v !== VER || !db.units || !db.units.length) { db = seed(); save(); }
      else if (Date.now() - (db.at || 0) > 3600e3) { shift(Date.now() - (db.at || Date.now())); save(); }
    }
    return db;
  }
  // keep the demo "current": move every date forward by the time since it was last opened
  function shift(d) {
    const mv = v => (v ? iso(D(v).getTime() + d) : v);
    db.records.forEach(r => {
      ['created_at', 'scheduled_at', 'inspected_at', 'signed_at', 'approved_at', 'cancelled_at'].forEach(f => { if (r[f]) r[f] = mv(r[f]); });
      (r.events || []).forEach(e => { e.at = mv(e.at); });
      Object.values(r.sig || {}).forEach(s => { if (s && s.at) s.at = mv(s.at); });
    });
  }
  const me = tok => { const id = (load().sessions || {})[tok]; const s = id && db.staff.find(x => x.id === id && x.active); if (!s) fail('auth'); return s; };
  const role = (s, ...roles) => { if (!roles.includes(s.role)) fail('forbidden'); };
  const rec = id => { const r = load().records.find(x => x.id === id); if (!r) fail('not_found'); return r; };
  const unit = id => { const u = load().units.find(x => x.id === id); if (!u) fail('not_found'); return u; };
  const ev = (r, by, k, note) => { (r.events = r.events || []).push({ at: nowIso(), by, k, note: note || null }); };
  const staffPub = s => ({ id: s.id, name: s.name, phone: s.phone, role: s.role, active: s.active, has_sig: !!s.sig });
  function unitState(u) {
    const recs = db.records.filter(r => r.unit_id === u.id && r.status !== 'cancelled');
    const done = recs.filter(r => r.status === 'done').sort((a, b) => D(a.approved_at) - D(b.approved_at));
    const last = done[done.length - 1] || null;
    const active = recs.find(r => r.status !== 'done') || null;
    return { occupied: !!(last && last.type === 'in'), last_id: last ? last.id : null, last_type: last ? last.type : null, since: last ? last.approved_at : null, tenant: last && last.type === 'in' ? last.tenant : null, open_rec: active ? { id: active.id, type: active.type, status: active.status, scheduled_at: active.scheduled_at } : null };
  }
  const unitPub = u => Object.assign({ id: u.id, b: u.b, no: u.no, beds: u.beds, on: u.active !== false }, unitState(u));
  function light(r) {
    const st = db.settings, base = r.base_id ? db.records.find(x => x.id === r.base_id) : null, u = db.units.find(x => x.id === r.unit_id);
    const pr = progress(st, r), ch = charges(st, r, base);
    return { id: r.id, no: r.no, type: r.type, status: r.status, unit_id: r.unit_id, b: u ? u.b : '', unit_no: u ? u.no : '', beds: r.beds,
      tenant: r.tenant, scheduled_at: r.scheduled_at, created_at: r.created_at, inspected_at: r.inspected_at, signed_at: r.signed_at, approved_at: r.approved_at, cancelled_at: r.cancelled_at,
      leasing_id: r.leasing_id, engineer_id: r.engineer_id, progress: pr, total: ch.total, deposit: r.deposit, sigs: Object.keys(r.sig || {}).filter(k => r.sig[k]) };
  }
  function full(r) {
    const o = clone(r);
    o.b = (db.units.find(u => u.id === r.unit_id) || {}).b; o.unit_no = (db.units.find(u => u.id === r.unit_id) || {}).no;
    return o;
  }
  function photosOf(...recs) {
    const out = {};
    recs.filter(Boolean).forEach(r => {
      Object.values(r.items || {}).forEach(x => (x.ph || []).forEach(p => { if (db.photos[p]) out[p] = db.photos[p]; }));
      Object.values(r.meters || {}).forEach(x => (x.ph || []).forEach(p => { if (db.photos[p]) out[p] = db.photos[p]; }));
    });
    return out;
  }
  const editable = (r, ...states) => { if (!states.includes(r.status)) fail('state'); };
  const validKey = (r, key) => {
    const [sk, ik] = key.split('.');
    const sec = secsFor(db.settings, r.beds).find(s => s.k === sk);
    if (!sec || !itemsOf(sec).some(i => i.k === ik)) fail('bad_input');
  };
  const cleanSig = s => {
    if (!s || !(s.img || s.path)) fail('sig_required');
    if (s.img && !/^data:image\/(png|jpeg);base64,/.test(s.img)) fail('bad_input');
    return { img: s.img || null, path: s.path || null };
  };
  function sigOf(who, s, saved) {
    if (saved && who.sig) return { name: who.name, by: who.id, at: nowIso(), img: who.sig.img || null, path: who.sig.path || null };
    const c = cleanSig(s);
    return Object.assign({ name: who.name, by: who.id, at: nowIso() }, c);
  }
  const API = {
    staff_login(id) { const s = load().staff.find(x => x.id === id && x.active); if (!s) fail('auth'); const tok = uid() + uid(); db.sessions[tok] = s.id; save(); return { token: tok, me: staffPub(s) }; },
    me(tok) { return staffPub(me(tok)); },
    boot(tok) {
      const s = me(tok);
      return { me: staffPub(s), my_sig: s.sig || null, settings: clone(db.settings), staff: db.staff.map(staffPub), buildings: clone(db.buildings), units: db.units.map(unitPub) };
    },
    units(tok) { me(tok); return db.units.map(unitPub); },
    records(tok, f) {
      me(tok); f = f || {};
      let list = db.records.slice();
      if (f.unit_id) list = list.filter(r => r.unit_id === f.unit_id);
      if (f.from) list = list.filter(r => D(r.approved_at || r.scheduled_at || r.created_at) >= D(f.from));
      if (f.to) list = list.filter(r => D(r.approved_at || r.scheduled_at || r.created_at) < D(f.to));
      return list.map(light);
    },
    record(tok, id) {
      me(tok); const r = rec(id), base = r.base_id ? db.records.find(x => x.id === r.base_id) : null;
      return { rec: full(r), base: base ? full(base) : null, photos: photosOf(r, base) };
    },
    create(tok, x) {
      const s = me(tok); role(s, 'manager', 'leasing');
      const u = unit(x.unit_id); if (!u.active) fail('bad_input');
      if (x.type !== 'in' && x.type !== 'out') fail('bad_input');
      const stt = unitState(u);
      if (stt.open_rec) fail('unit_busy');
      if (x.type === 'in' && stt.occupied) fail('unit_occupied');
      if (x.type === 'out' && !stt.occupied) fail('unit_vacant');
      const base = x.type === 'out' ? db.records.find(r => r.id === stt.last_id) : null;
      const tn = x.type === 'out' ? clone(base.tenant) : { name: String(x.tenant && x.tenant.name || '').trim(), mobile: String(x.tenant && x.tenant.mobile || '').trim(), email: String(x.tenant && x.tenant.email || '').trim() };
      if (!tn.name) fail('tenant_name');
      if (!x.scheduled_at || isNaN(D(x.scheduled_at))) fail('bad_input');
      const eng = db.staff.find(o => o.id === x.engineer_id && o.role === 'engineer' && o.active);
      const lea = db.staff.find(o => o.id === (x.leasing_id || (s.role === 'leasing' ? s.id : '')) && o.role === 'leasing' && o.active);
      const r = { id: uid(), no: ++db.seq, type: x.type, unit_id: u.id, beds: u.beds, status: 'open', tenant: tn, contract_no: String(x.contract_no || (base && base.contract_no) || '').trim(),
        scheduled_at: iso(D(x.scheduled_at).getTime()), created_at: nowIso(), created_by: s.id, leasing_id: lea ? lea.id : null, engineer_id: eng ? eng.id : null,
        base_id: base ? base.id : null, deposit: x.type === 'out' && x.deposit !== '' && x.deposit != null && !isNaN(+x.deposit) ? +x.deposit : null,
        items: {}, keys: {}, keys_handed: {}, meters: {}, extras: [], sig: {}, code: code6(), events: [] };
      if (base) METERS.forEach(m => { const b = (base.meters || {})[m.k]; if (b && b.acc) r.meters[m.k] = { acc: b.acc }; });
      ev(r, s.id, 'created'); db.records.push(r); save();
      return { id: r.id };
    },
    update(tok, id, p) {
      const s = me(tok); role(s, 'manager', 'leasing'); const r = rec(id); editable(r, 'open', 'signing');
      if (p.tenant) { const n = String(p.tenant.name || '').trim(); if (!n) fail('tenant_name'); r.tenant = { name: n, mobile: String(p.tenant.mobile || '').trim(), email: String(p.tenant.email || '').trim() }; }
      if ('contract_no' in p) r.contract_no = String(p.contract_no || '').trim();
      if (p.scheduled_at) { if (isNaN(D(p.scheduled_at))) fail('bad_input'); r.scheduled_at = iso(D(p.scheduled_at).getTime()); }
      if ('engineer_id' in p) { const e = db.staff.find(o => o.id === p.engineer_id && o.role === 'engineer' && o.active); r.engineer_id = e ? e.id : null; ev(r, s.id, 'assigned', e ? e.name : null); }
      if ('leasing_id' in p) { const e = db.staff.find(o => o.id === p.leasing_id && o.role === 'leasing' && o.active); r.leasing_id = e ? e.id : null; }
      if ('deposit' in p) r.deposit = p.deposit === '' || p.deposit == null || isNaN(+p.deposit) ? null : Math.max(0, +p.deposit);
      if (p.extras) { if (r.type !== 'out') fail('bad_input'); r.extras = p.extras.map(e => ({ d: String(e.d || '').trim().slice(0, 120), amt: Math.max(0, +e.amt || 0) })).filter(e => e.d || e.amt); }
      save(); return light(r);
    },
    item(tok, id, key, p) {
      const s = me(tok); const r = rec(id); editable(r, 'open'); validKey(r, key);
      const x = Object.assign({}, r.items[key] || {});
      if ('s' in p) { if (p.s && !['ok', 'bad', 'na'].includes(p.s)) fail('bad_input'); x.s = p.s || null; if (x.s !== 'bad') { delete x.cost; delete x.extra; delete x.auto; } }
      if ('note' in p) x.note = String(p.note || '').slice(0, 300);
      if ('cost' in p) { x.cost = p.cost === '' || p.cost == null || isNaN(+p.cost) ? null : Math.max(0, Math.round(+p.cost * 1000) / 1000); delete x.auto; }
      if ('extra' in p) x.extra = !!p.extra;
      x.by = s.id;
      r.items[key] = x;
      const secK = key.split('.')[0];
      autoCosts(db.settings, r, r.base_id ? db.records.find(o => o.id === r.base_id) : null, secK);
      save();
      const sec = db.settings.form.find(o => o.k === secK), items = {};
      itemsOf(sec).forEach(it => { const k = secK + '.' + it.k; if (r.items[k]) items[k] = r.items[k]; });
      return { x: r.items[key], items };
    },
    section_ok(tok, id, secK) {
      const s = me(tok); const r = rec(id); editable(r, 'open');
      const sec = secsFor(db.settings, r.beds).find(o => o.k === secK); if (!sec) fail('bad_input');
      let n = 0;
      itemsOf(sec).forEach(it => { const key = sec.k + '.' + it.k, x = r.items[key]; if ((!x || !x.s) && !it.opt) { r.items[key] = Object.assign({}, x || {}, { s: 'ok', by: s.id }); n++; } });
      save(); return { n };
    },
    keys(tok, id, which, vals) {
      me(tok); const r = rec(id); editable(r, 'open');
      if (which === 'handed' && (r.type !== 'out' || r.base_id)) fail('bad_input');
      const tgt = which === 'handed' ? (r.keys_handed = r.keys_handed || {}) : (r.keys = r.keys || {});
      db.settings.keys.forEach(k => { if (k.k in vals) { const v = vals[k.k]; tgt[k.k] = v === '' || v == null || isNaN(+v) ? null : Math.max(0, Math.min(20, Math.round(+v))); } });
      save(); return true;
    },
    meter(tok, id, k, p) {
      me(tok); const r = rec(id); editable(r, 'open'); if (!METERS.some(m => m.k === k)) fail('bad_input');
      const m = Object.assign({}, (r.meters || {})[k] || {});
      if ('acc' in p) m.acc = String(p.acc || '').trim().slice(0, 40);
      if ('read' in p) m.read = p.read === '' || p.read == null || isNaN(+p.read) ? null : +p.read;
      r.meters = Object.assign({}, r.meters, { [k]: m }); save(); return m;
    },
    photo_add(tok, id, key, data) {
      me(tok); const r = rec(id); editable(r, 'open');
      if (!/^data:image\/jpeg;base64,/.test(data || '') || data.length > 700000) fail('bad_input');
      const isMeter = key.indexOf('meter.') === 0;
      if (isMeter) { if (!METERS.some(m => 'meter.' + m.k === key)) fail('bad_input'); } else validKey(r, key);
      const holder = isMeter ? (r.meters[key.slice(6)] = Object.assign({}, r.meters[key.slice(6)] || {})) : (r.items[key] = Object.assign({}, r.items[key] || {}));
      holder.ph = (holder.ph || []).slice(); if (holder.ph.length >= 3) fail('photo_max');
      const pid = 'p' + uid(); db.photos[pid] = data; holder.ph.push(pid);
      save(); return { pid };
    },
    photo_del(tok, id, key, pid) {
      me(tok); const r = rec(id); editable(r, 'open');
      const isMeter = key.indexOf('meter.') === 0;
      const holder = isMeter ? r.meters[key.slice(6)] : r.items[key];
      if (holder && holder.ph) { holder.ph = holder.ph.filter(p => p !== pid); delete db.photos[pid]; }
      save(); return true;
    },
    inspect_done(tok, id, sig) {
      const s = me(tok); role(s, 'engineer', 'manager'); const r = rec(id); editable(r, 'open');
      const base = r.base_id ? db.records.find(x => x.id === r.base_id) : null;
      const miss = missingForInspection(db.settings, r, base);
      if (miss.length) fail('incomplete', miss.length);
      r.sig = Object.assign({}, r.sig, { engineer: sigOf(s, sig, sig && sig.saved) });
      if (sig && sig.remember && sig.img) s.sig = { img: sig.img };
      r.inspected_at = nowIso(); r.status = 'signing'; if (!r.engineer_id) r.engineer_id = s.id;
      ev(r, s.id, 'inspected'); save(); return light(r);
    },
    sign(tok, id, who, p) {
      const s = me(tok); role(s, 'manager', 'leasing'); const r = rec(id); editable(r, 'signing');
      if (who === 'tenant') {
        const name = String(p.name || '').trim(); if (!name) fail('tenant_name');
        const c = cleanSig(p);
        r.sig = Object.assign({}, r.sig, { tenant: Object.assign({ name, mobile: String(p.mobile || '').trim(), email: String(p.email || '').trim(), at: nowIso(), reserve: String(p.reserve || '').trim().slice(0, 500) || null }, c) });
        r.tenant = Object.assign({}, r.tenant, { name, mobile: String(p.mobile || '').trim() || r.tenant.mobile, email: String(p.email || '').trim() || r.tenant.email });
        ev(r, s.id, 'tenant_signed', r.sig.tenant.reserve ? 'reserve' : null);
      } else if (who === 'leasing') {
        if (s.role !== 'leasing' && s.role !== 'manager') fail('forbidden');
        r.sig = Object.assign({}, r.sig, { leasing: sigOf(s, p, p && p.saved) });
        if (p && p.remember && p.img) s.sig = { img: p.img };
        if (!r.leasing_id && s.role === 'leasing') r.leasing_id = s.id;
        ev(r, s.id, 'leasing_signed');
      } else fail('bad_input');
      if (r.sig.tenant && r.sig.leasing) { r.status = 'approval'; r.signed_at = nowIso(); }
      save(); return light(r);
    },
    back(tok, id, note) {
      const s = me(tok); role(s, 'manager', 'leasing', 'engineer'); const r = rec(id); editable(r, 'signing');
      r.sig = {}; r.status = 'open'; r.inspected_at = null; ev(r, s.id, 'back', String(note || '').trim() || null); save(); return light(r);
    },
    approve(tok, id, sig) {
      const s = me(tok); role(s, 'manager'); const r = rec(id); editable(r, 'approval');
      r.sig = Object.assign({}, r.sig, { manager: sigOf(s, sig, sig && sig.saved) });
      if (sig && sig.remember && sig.img) s.sig = { img: sig.img };
      r.status = 'done'; r.approved_at = nowIso(); ev(r, s.id, 'approved'); save(); return light(r);
    },
    send_back(tok, id, note) {
      const s = me(tok); role(s, 'manager'); const r = rec(id); editable(r, 'approval');
      const n = String(note || '').trim(); if (!n) fail('note_required');
      r.sig = {}; r.status = 'open'; r.inspected_at = null; r.signed_at = null; ev(r, s.id, 'returned', n); save(); return light(r);
    },
    cancel(tok, id, note) {
      const s = me(tok); role(s, 'manager', 'leasing'); const r = rec(id); editable(r, 'open', 'signing', 'approval');
      const n = String(note || '').trim(); if (!n) fail('note_required');
      r.status = 'cancelled'; r.cancelled_at = nowIso(); ev(r, s.id, 'cancelled', n); save(); return light(r);
    },
    tenant_view(id, code) {
      load(); const r = db.records.find(x => x.id === id && x.code === code && x.status === 'done');
      if (!r) fail('not_found');
      const base = r.base_id ? db.records.find(x => x.id === r.base_id) : null;
      const people = {}; db.staff.forEach(s => { people[s.id] = s.name; });
      return { rec: full(r), base: base ? full(base) : null, photos: photosOf(r, base), settings: clone(db.settings), buildings: clone(db.buildings), people };
    },
    report(tok, ym) {
      const s = me(tok); role(s, 'manager', 'leasing');
      const st = db.settings;
      const doneIn = (r, a, b) => r.status === 'done' && D(r.approved_at) >= a && D(r.approved_at) < b;
      const [m0, m1] = ymRange(ym);
      const month = db.records.filter(r => doneIn(r, m0, m1));
      const baseOf = r => (r.base_id ? db.records.find(x => x.id === r.base_id) : null);
      const trend = [];
      for (let k = 11; k >= 0; k--) {
        const y = ymShift(ym, -k), [a, b] = ymRange(y), rs = db.records.filter(r => doneIn(r, a, b));
        trend.push({ ym: y, in: rs.filter(r => r.type === 'in').length, out: rs.filter(r => r.type === 'out').length, charges: sum(rs.filter(r => r.type === 'out').map(r => charges(st, r, baseOf(r)).total)) });
      }
      const [y0] = ymRange(ymShift(ym, -11));
      const top = {};
      const damages = [];
      db.records.filter(r => r.type === 'out' && doneIn(r, y0, m1)).forEach(r => {
        const base = baseOf(r), u = db.units.find(x => x.id === r.unit_id) || {};
        charges(st, r, base).lines.filter(l => l.kind === 'item').forEach(l => {
          const k = l.sec.k + '.' + l.it.k;
          top[k] = top[k] || { sec: { k: l.sec.k, ar: l.sec.ar, en: l.sec.en }, it: { k: l.it.k, ar: l.it.ar, en: l.it.en }, n: 0, cost: 0 };
          top[k].n++; top[k].cost += l.cost;
          if (D(r.approved_at) >= m0) damages.push({ no: r.no, type: r.type, b: u.b, unit_no: u.no, tenant: r.tenant.name, sec: { ar: l.sec.ar, en: l.sec.en }, it: { ar: l.it.ar, en: l.it.en }, base_s: base && base.items[l.key] ? base.items[l.key].s : null, note: l.note || '', cost: l.cost });
        });
      });
      const byB = Object.keys(db.buildings).map(b => {
        const us = db.units.filter(u => u.b === b && u.active !== false), rs = month.filter(r => (db.units.find(u => u.id === r.unit_id) || {}).b === b);
        return { b, units: us.length, occupied: us.filter(u => unitState(u).occupied).length, in: rs.filter(r => r.type === 'in').length, out: rs.filter(r => r.type === 'out').length, charges: sum(rs.filter(r => r.type === 'out').map(r => charges(st, r, baseOf(r)).total)) };
      });
      return { ym, month: month.map(light), trend, top: Object.values(top).sort((a, b) => b.n - a.n || b.cost - a.cost).slice(0, 10), by_building: byB, damages, open: db.records.filter(r => ['open', 'signing', 'approval'].includes(r.status)).length };
    },
    save_settings(tok, p) {
      const s = me(tok); role(s, 'manager');
      if (p.org) db.settings.org = { ar: String(p.org.ar || '').trim() || db.settings.org.ar, en: String(p.org.en || '').trim() || db.settings.org.en };
      if (p.form) db.settings.form = p.form;
      if (p.keys) db.settings.keys = p.keys;
      if (p.decl) db.settings.decl = Object.assign({}, db.settings.decl, p.decl);
      save(); return clone(db.settings);
    },
    staff_save(tok, x) {
      const s = me(tok); role(s, 'manager');
      const name = String(x.name || '').trim(), phone = String(x.phone || '').replace(/\D/g, '');
      if (!name) fail('name_required');
      if (!['manager', 'leasing', 'engineer'].includes(x.role)) fail('bad_input');
      if (x.role === 'manager' && x.id !== s.id) fail('one_manager');
      let o = x.id ? db.staff.find(z => z.id === x.id) : null;
      if (x.id && !o) fail('not_found');
      if (o && o.id === s.id && (x.role !== 'manager' || x.active === false)) fail('not_self');
      if (!o) { o = { id: 's' + uid(), active: true }; db.staff.push(o); }
      Object.assign(o, { name, phone, role: x.role, active: x.active !== false });
      save(); return staffPub(o);
    },
    staff_remove(tok, id) {
      const s = me(tok); role(s, 'manager'); if (id === s.id) fail('not_self');
      const o = db.staff.find(z => z.id === id); if (!o) fail('not_found');
      if (db.records.some(r => r.status !== 'done' && r.status !== 'cancelled' && (r.engineer_id === id || r.leasing_id === id))) fail('has_open');
      o.active = false; Object.keys(db.sessions).forEach(k => { if (db.sessions[k] === id) delete db.sessions[k]; });
      save(); return true;
    },
    unit_save(tok, x) {
      const s = me(tok); role(s, 'manager');
      const b = db.buildings[x.b]; if (!b) fail('bad_input');
      const no = String(x.no || '').trim(); if (!no) fail('flat_required');
      const beds = [1, 2, 3].includes(+x.beds) ? +x.beds : 2;
      let u = x.id ? db.units.find(z => z.id === x.id) : null;
      if (db.units.some(z => z.b === x.b && z.no === no && (!u || z.id !== u.id))) fail('flat_exists');
      if (!u) { u = { id: 'u' + uid(), active: true }; db.units.push(u); }
      Object.assign(u, { b: x.b, no, beds, active: x.active !== false });
      save(); return unitPub(u);
    },
    building_save(tok, x) {
      const s = me(tok); role(s, 'manager');
      const code = String(x.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (!code || !String(x.ar || '').trim()) fail('bad_input');
      const sort = db.buildings[code] ? db.buildings[code].sort : Object.keys(db.buildings).length + 1;
      db.buildings[code] = { ar: String(x.ar).trim(), en: String(x.en || '').trim() || String(x.ar).trim(), sort };
      save(); return clone(db.buildings);
    },
    sig_save(tok, img) { const s = me(tok); if (img === null) { s.sig = null; save(); return true; } cleanSig({ img }); s.sig = { img }; save(); return true; },
    reset() { db = seed(); save(); return true; }
  };
  // live mode: lists and reports are worked out on the phone from the server's records, with exactly these rules
  function run(tmp, fn, args) { const keep = db; db = tmp; try { return clone(API[fn].apply(null, args)); } finally { db = keep; } }
  return { call: (fn, args) => { if (!API[fn]) fail('not_found'); return clone(API[fn].apply(null, args)); }, load: () => load(), peek: () => load(), run };
})();

/* ===== 05-seed.js ===== */
/* ------------------------------------------------------------ demo data
   Azaiba and Mawaleh with their real flat numbers. Flat sizes, tenants, people and history are samples. */
function seed() {
  let sd = 20261217;
  const R = () => { sd |= 0; sd = (sd + 0x6D2B79F5) | 0; let x = Math.imul(sd ^ (sd >>> 15), 1 | sd); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1));
  const pick = a => a[Math.floor(R() * a.length)];
  const DAY = 864e5, now = Date.now(), today10 = dayStart() + 10 * 3600e3;
  const settings = SETTINGS_DEFAULT();
  // a hand-like signature as a short SVG path (keeps the demo small)
  const scribble = () => {
    let x = 18 + ri(0, 10), y = 62 + ri(-6, 6), d = `M${x} ${y}`;
    const n = ri(5, 8);
    for (let i = 0; i < n; i++) {
      const dx = ri(22, 38), up = ri(18, 42) * (i % 2 ? 1 : -1);
      d += ` c${ri(4, 10)} ${up} ${dx - ri(4, 10)} ${up} ${dx} ${ri(-6, 6)}`; x += dx;
    }
    d += ` m${-ri(90, 150)} ${ri(14, 22)} q${ri(50, 80)} ${ri(-8, 4)} ${ri(120, 180)} ${ri(-10, -2)}`;
    return d;
  };
  const staff = [
    { id: 's-admin', name: 'إسماعيل الصبحي', phone: '96899887766', role: 'manager', active: true },
    { id: 's-lea1', name: 'سارة الهنائية', phone: '96891234567', role: 'leasing', active: true },
    { id: 's-lea2', name: 'خالد الريامي', phone: '96892345678', role: 'leasing', active: true },
    { id: 's-eng1', name: 'Rajesh Nair', phone: '96893456789', role: 'engineer', active: true },
    { id: 's-eng2', name: 'محمد عثمان', phone: '96894567890', role: 'engineer', active: true }
  ];
  staff.forEach(s => { s.sig = { path: scribble() }; });
  const buildings = { AZB: { ar: 'مبنى العذيبة', en: 'Azaiba Building', sort: 1 }, MWL: { ar: 'مبنى الموالح', en: 'Mawaleh Building', sort: 2 } };
  const units = [];
  ['11', '12', '13', '14', '21', '22', '23', '24', '31', '32', '33', '34', '41', '42', '43', '44', '51', '52', '53', '54', '61', '62', '63', '64']
    .forEach(no => units.push({ id: 'AZB-' + no, b: 'AZB', no, beds: +no[1] >= 3 ? 3 : 2, active: true }));
  ['1', '2', '3', '4', '5', '11', '12', '13', '14', '15', '16', '21', '22', '23', '24', '25', '26', '31', '32', '33', '34', '35', '36']
    .forEach(no => units.push({ id: 'MWL-' + no, b: 'MWL', no, beds: no.length === 1 ? 1 : (+no[1] >= 5 ? 3 : 2), active: true }));
  const NAMES = ['أحمد سالم الحارثي', 'Rahul Menon', 'فاطمة علي الكندية', 'John Peters', 'سعيد ناصر المعمري', 'Ayesha Khan', 'مريم خلفان البلوشية', 'Priya Nair', 'خالد حمد الرواحي', 'Omar Haddad', 'هدى سعيد العامرية', 'Maria Santos', 'يوسف عبدالله الشكيلي', 'Imran Qureshi', 'نورة راشد الحسنية', 'Sophie Laurent', 'علي محمد البطاشي', 'Ahmed Fathy', 'عائشة سليمان الهاشمية', 'Daniel Okafor', 'ماجد سيف الغافري', 'Anjali Rao', 'سلمى حمود الوهيبية', 'Hassan Mirza', 'طلال مبارك السيابي', 'Grace Thomas', 'بدر سالم الجابري', 'Faisal Rahman', 'ليلى عيسى الفارسية', 'Kevin DSouza'];
  let ni = 0;
  const tenant = () => {
    const name = NAMES[ni++ % NAMES.length];
    const latin = /^[A-Za-z]/.test(name);
    return { name, mobile: '9689' + ri(1000000, 9999999), email: latin ? name.toLowerCase().replace(/[^a-z ]/g, '').replace(' ', '.') + '@example.com' : '' };
  };
  const NOTES = {
    walls: ['خدوش وثقوب مسامير', 'بقع على الجدار', 'آثار ألوان أطفال'], ceilings: ['بقعة رطوبة في الزاوية'], floor: ['بلاطة مشروخة', 'خدوش على الأرضية'],
    lights: ['لمبتان لا تعملان', 'غطاء الإنارة مكسور'], door: ['القفل يعلق', 'مقبض الباب مكسور'], lock: ['مقبض الباب مكسور', 'القفل لا يعمل'],
    elec: ['مقبس محروق'], outlets: ['غطاء المقبس مكسور', 'مقبس لا يعمل'], cabinets: ['باب خزانة لا يغلق', 'مفصلة مكسورة'],
    taps: ['تسريب بسيط تحت المغسلة', 'الخلاط يقطر'], exhaust: ['الشفاط لا يعمل'], ac: ['ريموت المكيف مفقود', 'المكيف يحتاج تنظيف'],
    windows: ['شبك النافذة ممزق'], mirror: ['المرآة مشروخة'], shower: ['خلاط الدش يسرّب'], toilet: ['غطاء المقعد مكسور'],
    closets: ['باب الخزانة مخلوع'], counter: ['خدش عميق في سطح العمل']
  };
  const records = [];
  const pickPeople = () => ({ leasing_id: pick(['s-lea1', 's-lea2']), engineer_id: pick(['s-eng1', 's-eng2']) });
  const allKeys = beds => { const out = []; secsFor(settings, beds).forEach(sec => itemsOf(sec).forEach(it => out.push([sec, it]))); return out; };
  function fillIn(r, nBad) {
    allKeys(r.beds).forEach(([sec, it]) => {
      const key = sec.k + '.' + it.k;
      r.items[key] = it.opt ? (/(oven|dishwasher|fridge)/.test(it.k) ? { s: 'na' } : { s: 'ok' }) : { s: 'ok' };
    });
    const pool = allKeys(r.beds).filter(([, it]) => !it.opt && NOTES[it.k]);
    for (let i = 0; i < nBad; i++) { const [sec, it] = pick(pool); r.items[sec.k + '.' + it.k] = { s: 'bad', note: pick(NOTES[it.k]) }; }
  }
  function fillOut(r, base, nNew) {
    Object.keys(base.items).forEach(k => { r.items[k] = { s: base.items[k].s, note: base.items[k].note }; });
    const pool = allKeys(r.beds).filter(([sec, it]) => !it.opt && NOTES[it.k] && (base.items[sec.k + '.' + it.k] || {}).s === 'ok');
    for (let i = 0; i < nNew; i++) {
      const [sec, it] = pick(pool), key = sec.k + '.' + it.k;
      const p = it.price || {};
      let cost = p.t === 'fixed' ? p.v : p.t === 'range' ? Math.round((p.min + R() * (p.max - p.min)) / 5) * 5 || p.min : ri(2, 12) * 5;
      r.items[key] = { s: 'bad', note: pick(NOTES[it.k]), cost };
    }
    // the second painted surface of a room is covered by the first
    secsFor(settings, r.beds).forEach(sec => {
      const painted = itemsOf(sec).filter(it => it.price && it.price.g && chargeable(r, base, sec.k + '.' + it.k));
      painted.slice(1).forEach(it => { r.items[sec.k + '.' + it.k].cost = 0; });
    });
  }
  const meterIn = () => ({ elec: { acc: '1100' + ri(100000, 999999), read: ri(12000, 68000) }, water: { acc: '2200' + ri(100000, 999999), read: ri(150, 2400) } });
  function mk(type, u, tn, day, o) {
    o = o || {};
    const at = day;
    const r = Object.assign({ id: 'r' + (records.length + 1) + '-' + u.id, no: 0, type, unit_id: u.id, beds: u.beds, status: 'done', tenant: tn, contract_no: 'SR-' + ri(24000, 26999),
      scheduled_at: iso(at), created_at: iso(at - ri(1, 4) * DAY), created_by: 's-lea1', base_id: null, deposit: null, items: {}, keys: {}, keys_handed: {}, meters: {}, extras: [], sig: {}, code: code6(), events: [] }, pickPeople());
    if (o.status) r.status = o.status;
    return r;
  }
  function finish(r, at, upto) {
    const people = { engineer: staff.find(s => s.id === r.engineer_id), leasing: staff.find(s => s.id === r.leasing_id), manager: staff[0] };
    const steps = ['inspected', 'tenant', 'leasing', 'approved'];
    const stop = steps.indexOf(upto || 'approved');
    r.events.push({ at: r.created_at, by: r.created_by, k: 'created', note: null });
    if (stop >= 0) { r.inspected_at = iso(at + 70 * 60000); r.sig.engineer = { name: people.engineer.name, by: people.engineer.id, at: r.inspected_at, path: people.engineer.sig.path }; r.events.push({ at: r.inspected_at, by: people.engineer.id, k: 'inspected', note: null }); }
    if (stop >= 1) { const ta = iso(at + 100 * 60000); r.sig.tenant = { name: r.tenant.name, mobile: r.tenant.mobile, email: r.tenant.email, at: ta, path: scribble(), reserve: null }; r.events.push({ at: ta, by: people.leasing.id, k: 'tenant_signed', note: null }); }
    if (stop >= 2) { const la = iso(at + 105 * 60000); r.sig.leasing = { name: people.leasing.name, by: people.leasing.id, at: la, path: people.leasing.sig.path }; r.signed_at = la; r.events.push({ at: la, by: people.leasing.id, k: 'leasing_signed', note: null }); }
    if (stop >= 3) { const aa = iso(at + DAY + ri(1, 6) * 3600e3); r.sig.manager = { name: people.manager.name, by: people.manager.id, at: aa, path: people.manager.sig.path }; r.approved_at = aa; r.events.push({ at: aa, by: people.manager.id, k: 'approved', note: null }); }
  }
  function moveIn(u, day, o) {
    const r = mk('in', u, (o && o.tenant) || tenant(), day);
    fillIn(r, ri(0, 3));
    r.keys = { main: ri(2, 3), master: ri(1, 2), kitchen: 1 };
    r.meters = meterIn();
    finish(r, day, o && o.upto);
    records.push(r); return r;
  }
  function moveOut(u, base, day, o) {
    o = o || {};
    const r = mk('out', u, clone(base.tenant), day);
    if (o.people) Object.assign(r, o.people);
    r.base_id = base.id; r.contract_no = base.contract_no; r.deposit = ri(6, 10) * 50;
    if (o.partial) {
      // being inspected now: entrance and kitchen done
      allKeys(r.beds).filter(([sec]) => sec.k === 'entrance' || sec.k === 'kitchen').forEach(([sec, it]) => { const key = sec.k + '.' + it.k; r.items[key] = { s: (base.items[key] || {}).s || 'ok', note: (base.items[key] || {}).note }; });
      r.items['kitchen.taps'] = { s: 'bad', note: 'الخلاط يقطر والتصريف بطيء', cost: 15 };
      r.items['entrance.walls'] = { s: 'bad', note: 'ثقوب مسامير وخدوش', cost: 25 };
      r.items['entrance.ceilings'] = { s: 'ok' };
      r.meters = { elec: { acc: base.meters.elec.acc }, water: { acc: base.meters.water.acc } };
    } else {
      fillOut(r, base, o.nNew != null ? o.nNew : ri(0, 4));
      const k = clone(base.keys); if (R() < 0.3) k.main = Math.max(0, k.main - 1); if (R() < 0.15) k.master = Math.max(0, k.master - 1);
      r.keys = k;
      r.meters = { elec: { acc: base.meters.elec.acc, read: base.meters.elec.read + ri(1500, 16000) }, water: { acc: base.meters.water.acc, read: base.meters.water.read + ri(40, 420) } };
      if (R() < 0.35) r.extras = [{ d: 'تنظيف شامل للشقة', amt: 20 }];
    }
    if (o.status) r.status = o.status;
    if (r.status === 'done' || o.upto) finish(r, day, o.upto);
    else r.events.push({ at: r.created_at, by: r.created_by, k: 'created', note: null });
    records.push(r); return r;
  }
  const atDay = daysAgo => dayStart() - daysAgo * DAY + ri(9, 15) * 3600e3 + pick([0, 30]) * 60000;
  const special = { 'MWL-12': 1, 'AZB-23': 1, 'AZB-41': 1, 'MWL-25': 1, 'AZB-14': 1, 'MWL-33': 1 };
  units.forEach(u => {
    const occupied = special[u.id] ? ['AZB-23', 'AZB-41'].includes(u.id) : R() < 0.74;
    if (occupied) {
      const curIn = ri(25, 680);
      if (R() < 0.45 || u.id === 'AZB-41') {
        const prevOut = curIn + ri(6, 40), prevIn = prevOut + ri(300, 760);
        const b = moveIn(u, atDay(prevIn)); moveOut(u, b, atDay(prevOut));
      }
      moveIn(u, atDay(curIn));
    } else {
      const lastOut = ri(4, 150), lastIn = lastOut + ri(240, 780);
      const b = moveIn(u, atDay(lastIn)); moveOut(u, b, atDay(lastOut));
    }
  });
  const byId = id => units.find(u => u.id === id);
  const lastIn = u => records.filter(r => r.unit_id === u.id && r.type === 'in' && r.status === 'done').sort((a, b) => D(a.approved_at) - D(b.approved_at)).pop();
  // records in every state, for trying the flow
  const tomorrow10 = today10 + DAY;
  { const u = byId('MWL-12'); const r = mk('in', u, tenant(), tomorrow10); Object.assign(r, { status: 'open', leasing_id: 's-lea1', engineer_id: 's-eng1', created_at: iso(now - 2 * 3600e3) }); r.events.push({ at: r.created_at, by: 's-lea1', k: 'created', note: null }); records.push(r); }
  { const u = byId('AZB-14'); const r = mk('in', u, tenant(), tomorrow10 + 2 * DAY + 3600e3); Object.assign(r, { status: 'open', leasing_id: 's-lea2', engineer_id: 's-eng2', created_at: iso(now - 26 * 3600e3) }); r.events.push({ at: r.created_at, by: 's-lea2', k: 'created', note: null }); records.push(r); }
  { const u = byId('AZB-23'); moveOut(u, lastIn(u), today10 - 30 * 60000, { partial: true, status: 'open', people: { leasing_id: 's-lea1', engineer_id: 's-eng1' } }); }
  { const u = byId('AZB-41'); moveOut(u, lastIn(u), today10 - 3 * 3600e3, { nNew: 4, status: 'signing', upto: 'inspected', people: { leasing_id: 's-lea2', engineer_id: 's-eng1' } }); }
  { const u = byId('MWL-25'); const r = mk('in', u, tenant(), today10 - DAY); fillIn(r, 2); r.keys = { main: 3, master: 2, kitchen: 1 }; r.meters = meterIn(); Object.assign(r, { status: 'approval', leasing_id: 's-lea1', engineer_id: 's-eng2' }); finish(r, today10 - DAY, 'leasing'); records.push(r); }
  // numbers follow the order the records were opened
  records.sort((a, b) => D(a.created_at) - D(b.created_at)).forEach((r, i) => { r.no = 1001 + i; });
  return { v: 1, at: Date.now(), settings, staff, buildings, units, records, photos: {}, seq: 1000 + records.length, sessions: {} };
}

/* ===== 06-frame.js ===== */
/* ------------------------------------------------------------ state */
const S = {
  session: store.get(P + 'session', null),
  boot: null, route: '', rec: null, base: null, photos: {}, list: null, filter: store.get(P + 'filter', { b: '', q: '' }),
  draft: {}, sigs: {}
};
const me = () => (S.session ? S.session.me : null);
const isMgr = () => !!me() && me().role === 'manager';
const isLea = () => !!me() && me().role === 'leasing';
const isEng = () => !!me() && me().role === 'engineer';
const canManage = () => isMgr() || isLea(); // open records, edit tenant, collect signatures
const ST = () => (S.boot ? S.boot.settings : SETTINGS_DEFAULT());
const bName = code => { const b = ((S.boot && S.boot.buildings) || {})[code] || (S.tv && S.tv.buildings || {})[code]; return b ? nm(b) : code || ''; };
const unitLabel = (b, no) => `${bName(b)} · ${t('flat')} ${no}`;
const staffName = id => { const s = ((S.boot && S.boot.staff) || []).find(x => x.id === id); return s ? s.name : (S.tv && S.tv.people && S.tv.people[id]) || ''; };
const recNo = r => `${r.type === 'in' ? 'IN' : 'OUT'}-${r.no}`;
const org = () => nm((S.boot && S.boot.settings.org) || (S.tv && S.tv.settings.org) || { ar: CFG.orgAr, en: CFG.orgEn });

/* ------------------------------------------------------------ server calls */
async function rpc(fn, ...args) {
  if (LIVE) return Live.call(fn, args);
  await new Promise(r => setTimeout(r, 0));
  return Demo.call(fn, args);
}
/* ------------------------------------------------------------ live server (Supabase)
   One database function, api(fn, token, args), checks the account, the role and the record's stage for every call. */
const Live = (() => {
  async function post(fn, tok, args) {
    const headers = { 'Content-Type': 'application/json', apikey: CFG.supabaseKey };
    if (/^eyJ/.test(CFG.supabaseKey)) headers.Authorization = 'Bearer ' + CFG.supabaseKey;
    let res;
    try { res = await fetch(String(CFG.supabaseUrl).replace(/\/+$/, '') + '/rest/v1/rpc/api', { method: 'POST', headers, body: JSON.stringify({ p_fn: fn, p_token: tok || null, p_args: args || [] }) }); }
    catch (e) { throw new Error('network'); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) {
      const m = String((data && data.message) || 'unknown').match(/^([a-z_]+)(?::(\d+))?$/);
      const err = new Error(m ? m[1] : 'unknown'); if (m && m[2]) err.extra = +m[2];
      if (!m) try { console.error('[miftah]', data); } catch (x) { /* ignore */ }
      throw err;
    }
    if (data && data.error) throw new Error(data.error);
    return data;
  }
  // the demo's own rules, run on what the server sent
  function snap(tok, records) {
    const b = S.boot, seen = {};
    const recs = records.filter(r => (seen[r.id] ? false : (seen[r.id] = true)));
    return { v: 1, at: Date.now(), seq: 0, photos: {}, sessions: { [tok]: b.me.id }, settings: b.settings, buildings: b.buildings,
      staff: b.staff, units: b.units.map(u => ({ id: u.id, b: u.b, no: u.no, beds: u.beds, active: u.on })), records: recs };
  }
  async function call(fn, args) {
    const tok = args[0];
    switch (fn) {
      case 'tenant_view': case 'setup_status': case 'setup_manager': case 'staff_login': return post(fn, null, args);
      case 'logout': return post('logout', tok, []);
      case 'units': return (await post('boot', tok, [])).units;
      case 'records': { const d = await post('records', tok, [args[1] || {}]); if (!S.boot) await loadBoot(); return Demo.run(snap(tok, d.records.concat(d.bases)), 'records', args); }
      case 'report': { const from = iso(ymRange(ymShift(args[1], -11))[0]); const d = await post('report_data', tok, [from]); if (!S.boot) await loadBoot(); return Demo.run(snap(tok, d.records), 'report', args); }
      default: return post(fn, tok, args.slice(1));
    }
  }
  return { call };
})();
async function srpc(fn, ...args) {
  if (!S.session) { const e = new Error('auth'); throw e; }
  try { return await rpc(fn, S.session.token, ...args); }
  catch (e) { if (e.message === 'auth') { signOut(); } throw e; }
}
function errMsg(e) {
  const c = (e && e.message) || 'unknown';
  const k = 'err_' + c;
  return L.ar[k] ? t(k, { n: e && e.extra }) : t('err_unknown');
}
async function loadBoot(force) {
  if (!S.boot || force) S.boot = await srpc('boot');
  return S.boot;
}
function setSession(res) { S.session = { token: res.token, me: res.me }; store.set(P + 'session', S.session); S.boot = null; }
function signOut() {
  if (LIVE && S.session) rpc('logout', S.session.token).catch(() => {});
  S.session = null; S.boot = null; store.del(P + 'session'); go(DEMO ? 'demo' : 'login');
}
// after signing in, go where the person was heading (a flat's QR code, a record)
function afterLogin() { const to = S.after || ''; S.after = null; store.del(P + 'after'); go(to); }

/* ------------------------------------------------------------ routing
   On its own site the route lives in the address (#/...). Inside a claude.ai page the address cannot carry it,
   so the route is kept in memory there. */
let RSEQ = 0;
const curRoute = () => (EMB ? S.route : location.hash.replace(/^#\/?/, ''));
function go(path) {
  path = String(path || '').replace(/^#?\/?/, '');
  if (EMB) { S.route = path; render(); window.scrollTo(0, 0); return; }
  if (curRoute() === path) render(); else location.hash = '#/' + path;
}
async function render() {
  const my = ++RSEQ, alive = () => my === RSEQ;
  applyLang();
  closeAllModals();
  const parts = curRoute().split('/').filter(Boolean).map(decodeURIComponent);
  try { await dispatch(parts, alive); }
  catch (e) {
    try { console.error('[miftah] ' + ((e && e.stack) ? e.message + '\n' + e.stack : e)); } catch (x) { /* ignore */ }
    if (alive()) page(errorBox(e));
  }
  try { window.claude && window.claude.hot && window.claude.hot.snapshot && window.claude.hot.snapshot(() => ({ route: S.route })); } catch (e) { /* not in claude.ai */ }
}
async function dispatch(p, alive) {
  const r = p[0] || '';
  if (r === 'v') return vTenant(p[1], p[2], alive);
  if (LIVE && r === 'setup') return vSetup(alive);
  if (!S.session) {
    if (r === 'q' || r === 'r' || r === 'flat') { S.after = p.join('/'); store.set(P + 'after', S.after); }
    return DEMO ? vDemo(alive) : vLogin(alive);
  }
  if (r === 'demo' || r === 'login') return DEMO && r === 'demo' ? vDemo(alive) : go('');
  await loadBoot();
  if (!alive()) return;
  if (r === '') return vHome(alive);
  if (r === 'flats') return vFlats(alive);
  if (r === 'flat') return vFlat(p[1], alive);
  if (r === 'q') return vScanned(p[1], alive);
  if (r === 'new') return vNew(p[1], p[2], alive);
  if (r === 'r' && p[2] === 'keys') return vKeys(p[1], alive);
  if (r === 'r' && p[2]) return vSection(p[1], p[2], alive);
  if (r === 'r') return vRecord(p[1], alive);
  if (r === 'doc') return vDoc(p[1], alive);
  if (r === 'reports') return vReports(p[1], alive);
  if (r === 'settings' && isMgr()) return vSettings(p[1], alive);
  return vHome(alive);
}

/* ------------------------------------------------------------ frame */
function header() {
  const right = [`<button class="chip-btn" type="button" data-act="lang">${t('lang_other')}</button>`];
  if (S.session) {
    { const nmParts = String(me().name || '').trim().split(/\s+/); right.push(`<span class="who" title="${esc(me().name)}"><b>${esc(nmParts[0])}<span class="ln">${nmParts.length > 1 ? ' ' + esc(nmParts.slice(1).join(' ')) : ''}</span></b><small>${t('role_' + me().role)}</small></span>`); }
    right.unshift(`<button class="chip-btn scan-btn" type="button" data-act="scan">${ICON.qr}<span>${t('scan')}</span></button>`);
    right.push(`<button class="icon-btn" type="button" data-act="logout" title="${t(DEMO ? 'switch' : 'sign_out')}" aria-label="${t(DEMO ? 'switch' : 'sign_out')}">${ICON.logout}</button>`);
  }
  return `<header class="top"><div class="top-in"><a class="brand" href="#/" data-go="">${MARK}<span class="bt"><b>${t('app')}</b><small>${esc(t('tagline'))} · ${esc(org())}</small></span></a><div class="top-r">${right.join('')}</div></div></header>`;
}
function demoBar() { if (LIVE) return ''; return `<div class="demo-bar"><span>${t('demo_banner')}</span><a href="#/demo" data-go="demo">${t('demo_switch')}</a></div>`; }
function navBar(active) {
  if (!S.session) return '';
  let items = [['', ICON.home, t('n_home')], ['flats', ICON.building, t('n_flats')]];
  if (!isEng()) items.push(['reports', ICON.chart, t('n_reports')]);
  if (isMgr()) items.push(['settings', ICON.gear, t('n_settings')]);
  return `<nav class="nav" aria-label="${t('app')}">${items.map(([k, ic, l]) => `<a href="#/${k}" data-go="${k}" class="${k === active ? 'on' : ''}">${ic}<span>${l}</span></a>`).join('')}</nav>`;
}
function page(body, o) {
  o = o || {};
  const nav = o.nav != null ? navBar(o.nav) : '';
  $('#app').innerHTML = demoBar() + (o.bare ? '' : header()) + nav + `<main class="main ${nav ? 'has-nav' : ''} ${o.cls || ''}">${body}</main>`;
}
const loadingBox = () => `<div class="loading"><div class="spin"></div><span>${t('loading')}</span></div>`;
function errorBox(e) {
  const code = String((e && e.message) || e || ''), known = !!L.ar['err_' + code];
  return `<div class="wrap narrow"><div class="card empty">${ICON.alert}<p>${esc(errMsg(e))}</p>${known ? '' : `<small class="err-tech" dir="ltr">${esc(code.slice(0, 180))}</small>`}<button class="btn" type="button" data-act="home">${t('to_home')}</button></div></div>`;
}
function toast(msg, kind) {
  const el = document.createElement('div');
  el.className = 'toast ' + (kind || '');
  el.setAttribute('role', 'status');
  el.textContent = msg;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, kind === 'err' ? 5200 : 3200);
}
function modal(html, o) {
  o = o || {};
  const w = document.createElement('div');
  w.className = 'modal';
  w.innerHTML = `<div class="modal-back" data-act="modal-close"></div><div class="modal-card ${o.wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(w);
  document.body.classList.add('modal-open');
  const f = $('input:not([type=hidden]),textarea,select', w); if (f && !o.noFocus && matchMedia('(min-width: 700px)').matches) setTimeout(() => f.focus(), 30);
  initPads();
  return w;
}
function closeModal(w) {
  w = w || $$('.modal').pop();
  if (!w) return;
  w.remove();
  if (!$('.modal')) document.body.classList.remove('modal-open');
}
function closeAllModals() { $$('.modal').forEach(m => m.remove()); document.body.classList.remove('modal-open'); }
async function busy(btn, fn) {
  if (btn && btn.disabled) return;
  if (btn) { btn.disabled = true; btn.classList.add('busy'); }
  try { return await fn(); }
  catch (e) { toast(errMsg(e), 'err'); }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.classList.remove('busy'); } }
}
function setErr(f, k, msg) {
  const el = f.querySelector(`[data-err="${k}"]`);
  if (el) { el.textContent = msg; const fl = el.closest('.field'); if (fl) fl.classList.add('has-err'); }
  return false;
}
function clearErrs(f) { $$('[data-err]', f).forEach(e => (e.textContent = '')); $$('.has-err', f).forEach(e => e.classList.remove('has-err')); }
function firstErr(f) { const e = $$('.err', f).find(x => x.textContent); if (e) (e.closest('.field') || e).scrollIntoView({ block: 'center', behavior: 'smooth' }); }
const field = (label, input, o) => `<label class="field ${o && o.cls || ''}"><span class="lbl">${label}${o && o.must ? ' <i class="must">*</i>' : ''}</span>${input}${o && o.hint ? `<small class="hint">${o.hint}</small>` : ''}<small class="err" data-err="${o && o.k || ''}"></small></label>`;
const LOADED = {};
function loadScript(src) {
  if (!LOADED[src]) LOADED[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete LOADED[src]; rej(new Error('lib')); }; document.head.appendChild(s); });
  return LOADED[src];
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg || t('copied')); }
  catch (e) {
    const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (x) { ok = false; }
    ta.remove(); toast(ok ? okMsg || t('copied') : t('copy_fail'), ok ? '' : 'err');
  }
}

/* ------------------------------------------------------------ photos */
function readImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
    img.src = url;
  });
}
// photos are evidence, not art: 1100 px and ~100 KB keep a full record light enough for any phone
async function compressImage(file) {
  const { img, url } = await readImage(file);
  try {
    let dim = 1100, out = '';
    for (let round = 0; round < 4; round++) {
      const sc = Math.min(1, dim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * sc)), h = Math.max(1, Math.round(img.naturalHeight * sc));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      for (let q = 0.72; q >= 0.45; q -= 0.09) { out = c.toDataURL('image/jpeg', q); if (out.length < 160000) return out; }
      dim = Math.round(dim * 0.75);
    }
    return out;
  } finally { URL.revokeObjectURL(url); }
}

/* ------------------------------------------------------------ signatures */
const PADS = {};
function initPads() {
  $$('canvas[data-sig]').forEach(c => {
    const k = c.dataset.sig;
    if (PADS[k] && PADS[k].c === c) PADS[k].fit(); else PADS[k] = makePad(c);
  });
}
function makePad(c) {
  const wrap = c.parentElement;
  let ctx = c.getContext('2d'), paths = [], drawing = false, last = null, sizedW = 0;
  const style = g => { g.lineWidth = 2.4; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#1F1E1A'; };
  const strokeAll = g => paths.forEach(p => { g.beginPath(); p.forEach((pt, i) => (i ? g.lineTo(pt[0], pt[1]) : g.moveTo(pt[0], pt[1]))); if (p.length === 1) g.lineTo(p[0][0] + 0.1, p[0][1] + 0.1); g.stroke(); });
  function fit() {
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h || w === sizedW) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); style(ctx);
    sizedW = w; strokeAll(ctx);
  }
  const pos = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  c.addEventListener('pointerdown', e => {
    fit(); drawing = true;
    try { c.setPointerCapture(e.pointerId); } catch (x) { /* older browsers */ }
    const p = pos(e); paths.push([p]); last = p;
    ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + 0.1, p[1] + 0.1); ctx.stroke();
    wrap.classList.add('inked');
    const fl = wrap.closest('.field'); if (fl) { fl.classList.remove('has-err'); const er = $('.err', fl); if (er) er.textContent = ''; }
    e.preventDefault();
  });
  c.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = pos(e); paths[paths.length - 1].push(p);
    ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p;
    e.preventDefault();
  });
  const end = () => { drawing = false; };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  fit();
  return {
    c, fit,
    empty: () => paths.reduce((s, p) => s + p.length, 0) < 4,
    clear() { paths = []; ctx.clearRect(0, 0, c.width, c.height); wrap.classList.remove('inked'); },
    data() {
      const w = c.clientWidth || 600, h = c.clientHeight || 170, sc = Math.min(2, 700 / w);
      const o = document.createElement('canvas'); o.width = Math.round(w * sc); o.height = Math.round(h * sc);
      const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height); g.setTransform(sc, 0, 0, sc, 0, 0); style(g); strokeAll(g);
      return o.toDataURL('image/png');
    }
  };
}
const sigPad = (k, label) => `<div class="field"><span class="lbl">${label || t('signature')} <i class="must">*</i></span><div class="sig-wrap"><canvas class="sig" data-sig="${k}"></canvas><span class="sig-ph">${t('sign_here')}</span><button type="button" class="btn sm ghost sig-clear" data-act="sig-clear" data-k="${k}">${t('clear')}</button></div><small class="err" data-err="sig_${k}"></small></div>`;
// a stored signature is either a drawn image or (in the demo) a short SVG path
function sigImg(s, cls) {
  if (!s) return '';
  if (s.img) return `<img class="${cls || 'sig-img'}" src="${esc(s.img)}" alt="${esc(t('signature'))}">`;
  if (s.path) return `<svg class="${cls || 'sig-img'}" viewBox="0 0 320 110" role="img" aria-label="${esc(t('signature'))}"><path d="${esc(s.path)}" fill="none" stroke="#1F1E1A" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return '';
}

/* ===== 07-views.js ===== */
/* ------------------------------------------------------------ shared bits */
const tyBadge = type => `<span class="ty ty-${type}">${type === 'in' ? ICON.in : ICON.out}${t('ty_' + type)}</span>`;
const stChip = s => `<span class="chip st-${s}">${t('st_' + s)}</span>`;
const stateIcon = s => (s === 'ok' ? `<span class="sx ok" title="${t('s_ok')}">${ICON.check}</span>` : s === 'bad' ? `<span class="sx bad" title="${t('s_bad')}">${ICON.x}</span>` : s === 'na' ? `<span class="sx na" title="${t('s_na')}">${ICON.dash}</span>` : `<span class="sx none">·</span>`);
const back = (to, label) => `<a class="back" href="#/${to}" data-go="${to}">${ICON.back}${label || t('back')}</a>`;
const kpi = (n, label, cls, go) => `<${go != null ? `a href="#/${go}" data-go="${go}"` : 'div'} class="kpi ${cls || ''}"><b class="num">${n}</b><span>${label}</span></${go != null ? 'a' : 'div'}>`;
function rcard(r) {
  const pr = r.progress || { pct: 0 };
  return `<a class="rcard st-${r.status}" href="#/r/${r.id}" data-go="r/${r.id}">
    <div class="rc-top">${tyBadge(r.type)}${stChip(r.status)}</div>
    <b class="rc-unit">${esc(unitLabel(r.b, r.unit_no))}</b>
    <span class="rc-tenant">${ICON.user}${esc(r.tenant ? r.tenant.name : '')}</span>
    <span class="rc-meta">${ICON.calendar}${esc(fDT(r.approved_at || r.scheduled_at))} · <span dir="ltr">${recNo(r)}</span>${r.engineer_id ? ' · ' + esc(staffName(r.engineer_id)) : ''}</span>
    ${r.status === 'open' ? `<span class="bar" title="${Math.round(pr.pct * 100)}%"><i style="width:${Math.round(pr.pct * 100)}%"></i></span>` : ''}
    ${r.type === 'out' && r.status !== 'open' && r.status !== 'cancelled' ? `<span class="rc-total">${t('total_due')}: <b>${omr(r.total)}</b></span>` : ''}
  </a>`;
}
const emptyCard = msg => `<div class="card empty soft">${ICON.check}<p>${msg}</p></div>`;

/* ------------------------------------------------------------ demo hub */
async function vDemo() {
  const db = Demo.peek();
  const people = db.staff.filter(s => s.active);
  const roleOrder = { manager: 0, leasing: 1, engineer: 2 };
  const done = db.records.filter(r => r.status === 'done' && r.type === 'out').sort((a, b) => D(b.approved_at) - D(a.approved_at))[0];
  page(`<div class="wrap">
    <section class="hero">
      <div class="hero-t"><h1>${t('demo_title')}</h1><p>${t('demo_lead')}</p></div>
      <div class="hero-steps">${['in', 'out'].map(k => `<div class="hs hs-${k}">${k === 'in' ? ICON.in : ICON.out}<b>${t('ty_' + k)}</b><span>${t('demo_' + k)}</span></div>`).join('')}</div>
    </section>
    <section class="card"><h2>${t('demo_pick')}</h2><p class="muted small">${t('demo_pick_hint')}</p>
      <div class="people">${people.sort((a, b) => roleOrder[a.role] - roleOrder[b.role]).map(s => `<button class="person" type="button" data-act="as" data-id="${s.id}"><span class="av">${initials(s.name)}</span><span><b>${esc(s.name)}</b><small>${t('role_' + s.role)} · ${t('role_' + s.role + '_does')}</small></span>${ICON.next}</button>`).join('')}</div>
    </section>
    ${done ? `<section class="card"><h2>${t('demo_tenant')}</h2><p class="muted small">${t('demo_tenant_hint')}</p><div class="row"><a class="btn" href="#/v/${done.id}/${done.code}" data-go="v/${done.id}/${done.code}">${ICON.doc}${t('demo_tenant_btn')}</a></div></section>` : ''}
    <p class="muted small center">${t('demo_note')} <button class="linkish" type="button" data-act="demo-reset">${t('demo_reset')}</button></p>
  </div>`, { bare: false });
}

/* ------------------------------------------------------------ sign-in (live) */
function authPage(title, lead, form) {
  page(`<div class="wrap narrow auth"><div class="auth-mark">${MARK}<b>${t('app')}</b><small>${esc(t('tagline'))} · ${esc(org())}</small></div>
    <section class="card"><h1>${title}</h1>${lead ? `<p class="muted small">${lead}</p>` : ''}${form}</section></div>`, { bare: false });
}
async function vLogin(alive) {
  page(loadingBox());
  try { const s = await rpc('setup_status'); if (!alive()) return; if (s && !s.ready) return go('setup'); }
  catch (e) { if (!alive()) return; page(errorBox(e)); return; }
  authPage(t('login_title'), S.after && S.after.indexOf('q/') === 0 ? t('login_after_qr') : t('login_lead'), `<form class="stack" data-form="login" novalidate>
    ${field(t('mobile'), `<input name="phone" inputmode="tel" dir="ltr" autocomplete="username" placeholder="9XXXXXXX">`, { k: 'phone' })}
    ${field(t('pin'), `<input name="pin" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="current-password">`, { k: 'pin' })}
    <button class="btn primary block" type="submit">${t('login_btn')}</button><p class="muted small center">${t('login_forgot')}</p></form>`);
}
async function vSetup(alive) {
  page(loadingBox());
  try { const s = await rpc('setup_status'); if (!alive()) return; if (s && s.ready) return go(S.session ? '' : 'login'); }
  catch (e) { if (!alive()) return; page(errorBox(e)); return; }
  authPage(t('setup_title'), t('setup_lead'), `<form class="stack" data-form="setup" novalidate>
    ${field(t('name'), `<input name="name" autocomplete="name">`, { must: 1, k: 'name' })}
    ${field(t('mobile'), `<input name="phone" inputmode="tel" dir="ltr" placeholder="9XXXXXXX">`, { must: 1, k: 'phone' })}
    <div class="grid2">${field(t('pin'), `<input name="pin" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="new-password">`, { must: 1, k: 'pin' })}${field(t('pin_again'), `<input name="pin2" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="new-password">`, { must: 1, k: 'pin2' })}</div>
    <button class="btn primary block" type="submit">${t('setup_btn')}</button></form>`);
}

/* ------------------------------------------------------------ a flat's QR code
   The sticker on each flat opens Miftah at that flat: the open checklist when there is one, otherwise the flat with its
   move-in / move-out button. Staff only: a tenant who scans it sees the sign-in page and nothing else. */
const flatQrUrl = id => APP_URL + '?f=' + encodeURIComponent(id);
function flatFrom(text) {
  const s = String(text || '').trim();
  try {
    const u = new URL(s);
    const q = u.searchParams.get('f'); if (q) return q;
    const m = u.hash.match(/#\/q\/([^/?#]+)/); if (m) return decodeURIComponent(m[1]);
  } catch (e) { /* not a link */ }
  return null;
}
async function vScanned(id, alive) {
  page(loadingBox(), { nav: 'flats' });
  const units = await srpc('units');
  if (!alive()) return;
  const u = units.find(x => x.id === id);
  if (!u) { page(`<div class="wrap narrow"><div class="card empty">${ICON.alert}<p>${t('q_unknown')}</p><button class="btn" type="button" data-act="home">${t('to_home')}</button></div></div>`, { nav: 'flats' }); return; }
  const o = u.open_rec;
  // straight to the checklist when it is this person's job to fill it in now
  if (o && o.status === 'open' && (isEng() || isMgr() || isLea())) { toast(t('q_opened', { u: unitLabel(u.b, u.no) })); return go('r/' + o.id); }
  if (o) return go('r/' + o.id);
  return go('flat/' + u.id);
}
function openScanner() {
  let stream = null, timer = 0, done = false;
  const stop = () => { done = true; clearInterval(timer); if (stream) stream.getTracks().forEach(tr => tr.stop()); stream = null; };
  const m = modal(`<div class="scan"><h2>${t('sc_title')}</h2><p class="muted small">${t('sc_hint')}</p><div class="scan-box"><video playsinline muted autoplay></video><div class="frame"></div></div><p class="scan-msg" aria-live="polite"></p>
    ${DEMO ? `<button class="btn block" type="button" data-act="scan-sim">${ICON.qr}${t('sc_sim')}</button>` : ''}<button class="btn ghost block" type="button" data-act="modal-close">${t('cancel')}</button></div>`, { noFocus: true });
  const msg = $('.scan-msg', m);
  const found = id => { if (done) return; stop(); closeModal(m); go('q/' + id); };
  m._sim = () => { const u = ((S.boot && S.boot.units) || []).find(x => x.on && x.open_rec) || ((S.boot && S.boot.units) || [])[0]; if (u) found(u.id); };
  (async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no_camera');
      await loadScript(VENDOR.jsqr);
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (done || !m.isConnected) { stop(); return; }
      const v = $('video', m); v.srcObject = stream;
      await v.play().catch(() => {});
      const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
      timer = setInterval(() => {
        if (!m.isConnected) { stop(); return; }
        if (done || v.readyState < 2 || !v.videoWidth) return;
        const w = Math.min(720, v.videoWidth), h = Math.round((v.videoHeight * w) / v.videoWidth);
        c.width = w; c.height = h; g.drawImage(v, 0, 0, w, h);
        const code = window.jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        if (code && code.data) { const id = flatFrom(code.data); if (id) found(id); else msg.textContent = t('sc_other'); }
      }, 220);
    } catch (e) {
      if (done) return;
      const box = $('.scan-box', m); if (box) box.classList.add('off');
      msg.textContent = t('sc_no_cam');
    }
  })();
}
function qrSvg(text) {
  if (!window.qrcode) return '';
  const q = window.qrcode(0, 'Q'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

/* ------------------------------------------------------------ home */
async function vHome(alive) {
  page(loadingBox(), { nav: '' });
  const [list, units] = await Promise.all([srpc('records'), srpc('units')]);
  if (!alive()) return;
  S.list = list;
  const active = list.filter(r => ['open', 'signing', 'approval'].includes(r.status)).sort((a, b) => D(a.scheduled_at) - D(b.scheduled_at));
  const [m0, m1] = ymRange(ymNow());
  const doneMonth = list.filter(r => r.status === 'done' && D(r.approved_at) >= m0 && D(r.approved_at) < m1);
  const occ = units.filter(u => u.on && u.occupied).length, vac = units.filter(u => u.on && !u.occupied).length;
  const mine = isEng() ? active.filter(r => r.status === 'open' && r.engineer_id === me().id)
    : isLea() ? active.filter(r => r.status === 'signing' || (r.status === 'open' && r.leasing_id === me().id))
      : active.filter(r => r.status === 'approval');
  const mineTitle = isEng() ? t('h_my_insp') : isLea() ? t('h_my_lea') : t('h_my_mgr');
  const others = active.filter(r => !mine.includes(r));
  const recent = list.filter(r => r.status === 'done').sort((a, b) => D(b.approved_at) - D(a.approved_at)).slice(0, isEng() ? 4 : 6);
  const chargesMonth = sum(doneMonth.filter(r => r.type === 'out').map(r => r.total));
  page(`<div class="wrap wide">
    <div class="sec-h"><div><h1>${t('home_title')}</h1><p class="muted small">${esc(fDay(Date.now()))}</p></div>
      ${canManage() ? `<div class="row"><a class="btn ok-btn" href="#/new/in" data-go="new/in">${ICON.in}${t('new_in')}</a><a class="btn dark-btn" href="#/new/out" data-go="new/out">${ICON.out}${t('new_out')}</a></div>` : ''}</div>
    <div class="kpis">
      ${kpi(active.filter(r => r.status === 'open').length, t('st_open'), 'k-open')}
      ${kpi(active.filter(r => r.status === 'signing').length, t('st_signing'), 'k-signing')}
      ${kpi(active.filter(r => r.status === 'approval').length, t('st_approval'), 'k-approval')}
      ${kpi(doneMonth.length, t('done_month'), 'k-done')}
      ${isEng() ? '' : kpi(money(chargesMonth), t('charges_month_omr'), 'k-money', 'reports')}
      ${kpi(`${occ}<small>/${occ + vac}</small>`, t('occupied_now'), 'k-units', 'flats')}
    </div>
    <section class="block"><h2>${mineTitle} <span class="count">${mine.length}</span></h2>
      ${mine.length ? `<div class="cards">${mine.map(rcard).join('')}</div>` : emptyCard(t('nothing_now'))}</section>
    ${others.length ? `<section class="block"><h2>${t('h_active')} <span class="count">${others.length}</span></h2><div class="cards">${others.map(rcard).join('')}</div></section>` : ''}
    <section class="block"><h2>${t('h_recent')}</h2>${recent.length ? `<div class="cards">${recent.map(rcard).join('')}</div>` : emptyCard(t('none_yet'))}</section>
  </div>`, { nav: '' });
}

/* ------------------------------------------------------------ flats */
async function vFlats(alive) {
  page(loadingBox(), { nav: 'flats' });
  const units = await srpc('units');
  if (!alive()) return;
  S.boot.units = units;
  const bs = Object.keys(S.boot.buildings).sort((a, b) => (S.boot.buildings[a].sort || 9) - (S.boot.buildings[b].sort || 9));
  const f = S.filter;
  const q = String(f.q || '').trim().toLowerCase();
  const show = units.filter(u => u.on && (!f.b || u.b === f.b) && (!q || u.no.toLowerCase() === q || (u.tenant && u.tenant.name.toLowerCase().includes(q))));
  const tile = u => `<a class="flat ${u.occupied ? 'occ' : 'vac'} ${u.open_rec ? 'busy' : ''}" href="#/flat/${u.id}" data-go="flat/${u.id}">
      <b class="fno">${esc(u.no)}</b><small class="fbeds">${t('beds_' + u.beds)}</small>
      <span class="fst">${u.occupied ? esc(u.tenant ? u.tenant.name : t('occupied')) : t('vacant')}</span>
      ${u.open_rec ? `<span class="fact">${tyBadge(u.open_rec.type)}<em>${t('st_' + u.open_rec.status)}</em></span>` : ''}</a>`;
  page(`<div class="wrap wide">
    <div class="sec-h"><h1>${t('flats_title')}</h1><div class="legend"><span class="lg occ">${t('occupied')}</span><span class="lg vac">${t('vacant')}</span><span class="lg busy">${t('has_record')}</span></div></div>
    <div class="filters"><div class="chips" role="group">${[['', t('all_buildings')]].concat(bs.map(b => [b, bName(b)])).map(([k, l]) => `<button type="button" class="chip-btn ${f.b === k ? 'on' : ''}" data-act="fb" data-b="${k}">${esc(l)}</button>`).join('')}</div>
      <label class="search">${ICON.search}<input id="flat-q" type="search" value="${esc(f.q || '')}" placeholder="${t('flat_search')}" data-act="fq"></label></div>
    ${bs.filter(b => !f.b || f.b === b).map(b => {
      const us = show.filter(u => u.b === b);
      if (!us.length) return '';
      const occ = us.filter(u => u.occupied).length;
      return `<section class="block"><h2>${esc(bName(b))} <span class="count">${occ}/${us.length} ${t('occupied_short')}</span></h2><div class="flats">${us.map(tile).join('')}</div></section>`;
    }).join('') || emptyCard(t('no_match'))}
  </div>`, { nav: 'flats' });
}
function floorOf(no) { return no.length > 1 ? no.slice(0, -1) : '0'; }
async function vFlat(id, alive) {
  page(loadingBox(), { nav: 'flats' });
  const [units, list] = await Promise.all([srpc('units'), srpc('records', { unit_id: id })]);
  if (!alive()) return;
  const u = units.find(x => x.id === id);
  if (!u) throw new Error('not_found');
  const hist = list.filter(r => r.status === 'done' || r.status === 'cancelled').sort((a, b) => D(b.approved_at || b.cancelled_at) - D(a.approved_at || a.cancelled_at));
  const activeRec = list.find(r => ['open', 'signing', 'approval'].includes(r.status));
  // damages charged in this flat across tenancies: which items keep failing
  const outs = list.filter(r => r.type === 'out' && r.status === 'done');
  const dmg = {};
  for (const r of outs) {
    const full = await srpc('record', r.id);
    if (!alive()) return;
    charges(ST(), full.rec, full.base).lines.filter(l => l.kind === 'item').forEach(l => {
      const k = l.key; dmg[k] = dmg[k] || { sec: l.sec, it: l.it, n: 0, cost: 0 }; dmg[k].n++; dmg[k].cost += l.cost;
    });
  }
  const dmgRows = Object.values(dmg).sort((a, b) => b.n - a.n || b.cost - a.cost);
  page(`<div class="wrap">
    ${back('flats', t('n_flats'))}
    <section class="card flat-head ${u.occupied ? 'occ' : 'vac'}">
      <div class="fh-t"><span class="fh-no">${esc(u.no)}</span><div><h1>${esc(unitLabel(u.b, u.no))}</h1><p class="muted">${t('beds_' + u.beds)} · ${t('floor')} ${esc(floorOf(u.no))}</p></div></div>
      <p class="fh-st">${u.occupied ? `${ICON.user}<b>${esc(u.tenant.name)}</b> · ${t('since')} ${esc(fDate(u.since))}` : `${ICON.door}<b>${t('vacant')}</b>${u.since ? ' · ' + t('since') + ' ' + esc(fDate(u.since)) : ''}`}</p>
      ${!activeRec && canManage() ? `<div class="row">${u.occupied ? `<a class="btn dark-btn" href="#/new/out/${u.id}" data-go="new/out/${u.id}">${ICON.out}${t('new_out')}</a>` : `<a class="btn ok-btn" href="#/new/in/${u.id}" data-go="new/in/${u.id}">${ICON.in}${t('new_in')}</a>`}</div>` : ''}
    </section>
    ${activeRec ? `<section class="block"><h2>${t('active_rec')}</h2><div class="cards one">${rcard(activeRec)}</div></section>` : (!canManage() ? `<div class="card empty soft">${ICON.alert}<p>${t('q_none_open')}</p></div>` : '')}
    <section class="block"><h2>${t('flat_history')} <span class="count">${hist.length}</span></h2>${hist.length ? `<div class="cards">${hist.map(rcard).join('')}</div>` : emptyCard(t('none_yet'))}</section>
    ${dmgRows.length ? `<section class="card"><h2>${t('flat_damage')}</h2><p class="muted small">${t('flat_damage_hint')}</p>
      <table class="tbl"><thead><tr><th>${t('item')}</th><th>${t('times')}</th><th>${t('charged')}</th></tr></thead><tbody>${dmgRows.map(d => `<tr><td>${esc(nm(d.it))}<small class="muted"> · ${esc(nm(d.sec))}</small></td><td class="num">${d.n}</td><td class="num">${omr(d.cost)}</td></tr>`).join('')}</tbody></table></section>` : ''}
  </div>`, { nav: 'flats' });
}

/* ------------------------------------------------------------ new record */
async function vNew(type, unitId, alive) {
  if (!canManage()) return go('');
  type = type === 'out' ? 'out' : 'in';
  page(loadingBox(), { nav: '' });
  const units = await srpc('units');
  if (!alive()) return;
  const ok = u => u.on && !u.open_rec && (type === 'in' ? !u.occupied : u.occupied);
  const eligible = units.filter(ok);
  const sel = units.find(u => u.id === unitId && ok(u)) || null;
  const engs = S.boot.staff.filter(s => s.role === 'engineer' && s.active), leas = S.boot.staff.filter(s => s.role === 'leasing' && s.active);
  const bs = Object.keys(S.boot.buildings);
  const when = type === 'in' ? localInput(dayStart() + 864e5 + 10 * 3600e3) : localInput(Math.ceil((Date.now() + 3600e3) / 1800e3) * 1800e3);
  const unitOpts = bs.map(b => { const us = eligible.filter(u => u.b === b); return us.length ? `<optgroup label="${esc(bName(b))}">${us.map(u => `<option value="${u.id}" ${sel && sel.id === u.id ? 'selected' : ''}>${esc(bName(b))} · ${t('flat')} ${esc(u.no)}${type === 'out' && u.tenant ? ' — ' + esc(u.tenant.name) : ''}</option>`).join('')}</optgroup>` : ''; }).join('');
  page(`<div class="wrap narrow">
    ${back(sel ? 'flat/' + sel.id : '', sel ? t('flat') + ' ' + sel.no : t('n_home'))}
    <div class="seg-tabs">${['in', 'out'].map(k => `<a class="${k === type ? 'on' : ''} t-${k}" href="#/new/${k}${sel ? '/' + sel.id : ''}" data-go="new/${k}">${k === 'in' ? ICON.in : ICON.out}${t('new_' + k)}</a>`).join('')}</div>
    <form class="card form" data-form="new" data-type="${type}" novalidate>
      <h1>${t('new_' + type)}</h1><p class="muted small">${t('new_' + type + '_lead')}</p>
      ${field(t('the_flat'), `<select name="unit_id" required><option value="">${t('choose')}</option>${unitOpts}</select>`, { must: 1, k: 'unit_id', hint: eligible.length ? '' : t(type === 'in' ? 'no_vacant' : 'no_occupied') })}
      <div class="out-tenant" ${type === 'out' ? '' : 'hidden'}><p class="note-line" data-tenant-line>${sel && sel.tenant ? `${ICON.user}${esc(sel.tenant.name)}` : ''}</p></div>
      ${type === 'in' ? `<fieldset class="fs"><legend>${t('tenant')}</legend>
        ${field(t('tenant_name'), `<input name="name" autocomplete="off" required>`, { must: 1, k: 'name' })}
        <div class="grid2">${field(t('mobile'), `<input name="mobile" inputmode="tel" dir="ltr" placeholder="9XXXXXXX">`)}${field(t('email'), `<input name="email" type="email" dir="ltr">`)}</div>
      </fieldset>` : ''}
      <div class="grid2">${field(t('contract_no'), `<input name="contract_no" dir="ltr">`)}${type === 'out' ? field(t('deposit_omr'), `<input name="deposit" inputmode="decimal" dir="ltr">`, { hint: t('deposit_hint') }) : ''}</div>
      ${field(t(type === 'in' ? 'when_in' : 'when_out'), `<input name="when" type="datetime-local" value="${when}" required>`, { must: 1, k: 'when' })}
      <div class="grid2">
        ${field(t('engineer'), `<select name="engineer_id" required><option value="">${t('choose')}</option>${engs.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>`, { must: 1, k: 'engineer_id' })}
        ${field(t('leasing'), `<select name="leasing_id">${leas.map(s => `<option value="${s.id}" ${s.id === me().id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`)}
      </div>
      <button class="btn primary block" type="submit">${t('create_rec')}</button>
    </form>
  </div>`, { nav: '' });
}

/* ------------------------------------------------------------ record */
async function loadRec(id, force) {
  if (force || !S.rec || S.rec.id !== id) {
    const res = await srpc('record', id);
    S.rec = res.rec; S.base = res.base; S.photos = res.photos || {};
  }
  return S.rec;
}
const editableRec = r => r.status === 'open' && (isMgr() || isLea() || (isEng()));
const STEPS = ['open', 'signing', 'approval', 'done'];
function stepper(r) {
  const at = r.status === 'cancelled' ? -1 : STEPS.indexOf(r.status);
  return `<ol class="stepper">${STEPS.map((s, i) => `<li class="${i < at || r.status === 'done' ? 'done' : i === at ? 'now' : ''}"><i>${i < at || r.status === 'done' ? ICON.check : i + 1}</i><span>${t('step_' + s)}</span></li>`).join('')}</ol>`;
}
function sigBox(r, who) {
  const s = (r.sig || {})[who];
  return `<div class="sigbox ${s ? 'signed' : ''}"><span class="sb-l">${t('sig_' + who)}</span>${s ? `${sigImg(s)}<small>${esc(s.name || '')} · ${esc(fDT(s.at))}</small>${who === 'tenant' && s.reserve ? `<small class="warn-t">${ICON.alert}${t('with_reserve')}: ${esc(s.reserve)}</small>` : ''}` : `<span class="muted small">${t('not_signed')}</span>`}</div>`;
}
function actionPanel(r) {
  const eng = staffName(r.engineer_id) || t('engineer');
  const btn = (act, label, cls, icon) => `<button class="btn ${cls || ''}" type="button" data-act="${act}">${icon || ''}${label}</button>`;
  const a = [];
  if (r.status === 'open') {
    if (isMgr() || (isEng() && (!r.engineer_id || r.engineer_id === me().id))) a.push(btn('finish-insp', t('finish_insp'), 'primary', ICON.pen));
    else a.push(`<p class="hint-line">${ICON.clock}${t('wait_insp', { n: eng })}</p>`);
  }
  if (r.status === 'signing') {
    if (canManage()) {
      if (!r.sig.tenant) a.push(btn('sign-tenant', t('sign_tenant'), 'primary', ICON.pen));
      if (!r.sig.leasing) a.push(btn('sign-leasing', t('sign_leasing'), r.sig.tenant ? 'primary' : '', ICON.pen));
      a.push(btn('back-insp', t('back_insp'), 'ghost', ICON.undo));
    } else a.push(`<p class="hint-line">${ICON.clock}${t('wait_sign')}</p>`);
  }
  if (r.status === 'approval') {
    if (isMgr()) { a.push(btn('approve', t('approve'), 'primary', ICON.shield)); a.push(btn('send-back', t('send_back'), 'ghost', ICON.undo)); }
    else a.push(`<p class="hint-line">${ICON.clock}${t('wait_approval')}</p>`);
  }
  if (r.status === 'done') {
    a.push(`<a class="btn primary" href="#/doc/${r.id}" data-go="doc/${r.id}">${ICON.doc}${t('view_doc')}</a>`);
    // inside a claude.ai page the tenant's link cannot open the report, so the team previews the tenant's page here instead
    if (!isEng() && EMB) a.push(`<a class="btn" href="#/v/${r.id}/${r.code}" data-go="v/${r.id}/${r.code}">${ICON.eye || ICON.doc}${t('demo_tenant_btn')}</a>`);
    else if (!isEng()) { a.push(btn('copy-tenant', t('copy_tenant'), '', ICON.copy)); a.push(`<a class="btn wa-btn" href="${esc(waTenant(r))}" target="_blank" rel="noopener">${ICON.wa}${t('wa_tenant')}</a>`); }
  }
  if (['open', 'signing', 'approval'].includes(r.status) && canManage()) a.push(btn('cancel-rec', t('cancel_rec'), 'ghost danger-t'));
  return `<div class="actions">${a.join('')}</div>`;
}
function chargesCard(r) {
  if (r.type !== 'out') return '';
  const st = ST(), ch = charges(st, r, S.base);
  const canEdit = canManage() && (r.status === 'open' || r.status === 'signing');
  const dep = r.deposit;
  const bal = dep != null ? dep - ch.total : null;
  return `<section class="card charges">
    <div class="sec-h"><h2>${ICON.coins}${t('charges')}</h2><b class="big-num">${omr(ch.total)}</b></div>
    ${ch.lines.length ? `<table class="tbl"><tbody>${ch.lines.map(l => `<tr><td>${l.kind === 'item' ? `${esc(nm(l.it))} <small class="muted">· ${esc(nm(l.sec))}${l.note ? ' · ' + esc(l.note) : ''}</small>` : l.kind === 'key' ? `${esc(nm(l.label))} <small class="muted">× ${l.qty} ${t('missing')}</small>` : esc(l.label)}</td><td class="num">${omr(l.cost)}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">${t('no_charges')}</p>`}
    ${canEdit ? `<div class="extras" data-extras>${(r.extras || []).map((e, i) => `<div class="extra-row"><input data-extra-d="${i}" value="${esc(e.d)}" placeholder="${t('extra_desc')}"><input data-extra-a="${i}" value="${e.amt}" inputmode="decimal" dir="ltr" class="amt"><button class="icon-btn" type="button" data-act="extra-del" data-i="${i}" aria-label="${t('delete')}">${ICON.trash}</button></div>`).join('')}
      <button class="btn sm ghost" type="button" data-act="extra-add">${ICON.plus}${t('extra_add')}</button></div>` : ''}
    <div class="dep-line">${canEdit ? `<label class="inline-f">${t('deposit_omr')} <input data-deposit value="${dep == null ? '' : dep}" inputmode="decimal" dir="ltr" class="amt"></label>` : dep != null ? `<span>${t('deposit')}: <b>${omr(dep)}</b></span>` : ''}
      ${bal != null ? `<span class="${bal >= 0 ? 'ok-t' : 'danger-t'}">${bal >= 0 ? t('refund') : t('due_more')}: <b>${omr(Math.abs(bal))}</b></span>` : ''}</div>
  </section>`;
}
async function vRecord(id, alive) {
  page(loadingBox(), { nav: '' });
  const r = await loadRec(id, true);
  if (!alive()) return;
  const st = ST(), pr = progress(st, r);
  const secs = secsFor(st, r.beds);
  const issuesIn = r.type === 'in' ? secs.flatMap(sec => itemsOf(sec).filter(it => (r.items[sec.k + '.' + it.k] || {}).s === 'bad').map(it => ({ sec, it, x: r.items[sec.k + '.' + it.k] }))) : [];
  const kr = keyRows(st, r, S.base);
  const keysDone = st.keys.every(k => (r.keys || {})[k.k] != null), metersDone = METERS.every(m => ((r.meters || {})[m.k] || {}).read != null);
  page(`<div class="wrap">
    ${back('flat/' + r.unit_id, t('flat') + ' ' + r.unit_no)}
    <section class="card rec-head ty-${r.type}">
      <div class="rh-top">${tyBadge(r.type)}${stChip(r.status)}<span class="muted small" dir="ltr">${recNo(r)}</span></div>
      <h1>${esc(unitLabel(r.b, r.unit_no))}</h1>
      <p class="muted">${t('beds_' + r.beds)} · ${ICON.calendar}${esc(fDT(r.scheduled_at))}</p>
      ${stepper(r)}
    </section>
    ${r.status === 'cancelled' ? `<div class="callout danger">${ICON.alert}<span>${t('cancelled_note')}: ${esc(((r.events || []).filter(e => e.k === 'cancelled').pop() || {}).note || '')}</span></div>` : ''}
    ${(() => { const ret = (r.events || []).filter(e => e.k === 'returned' || e.k === 'back').pop(); return ret && r.status === 'open' && ret.note ? `<div class="callout warn">${ICON.undo}<span><b>${t(ret.k === 'returned' ? 'returned_by_mgr' : 'back_note')}:</b> ${esc(ret.note)}</span></div>` : ''; })()}
    ${actionPanel(r)}
    <section class="card info">
      <div class="sec-h"><h2>${t('tenant')}</h2>${canManage() && (r.status === 'open' || r.status === 'signing') ? `<button class="btn sm ghost" type="button" data-act="edit-info">${ICON.pen}${t('edit')}</button>` : ''}</div>
      <dl class="dl">
        <div><dt>${t('tenant_name')}</dt><dd>${esc(r.tenant.name)}</dd></div>
        <div><dt>${t('mobile')}</dt><dd><span dir="ltr">${r.tenant.mobile ? esc(fPhone(r.tenant.mobile)) : '—'}</span></dd></div>
        <div><dt>${t('email')}</dt><dd><span dir="ltr">${esc(r.tenant.email || '—')}</span></dd></div>
        <div><dt>${t('contract_no')}</dt><dd><span dir="ltr">${esc(r.contract_no || '—')}</span></dd></div>
        <div><dt>${t('engineer')}</dt><dd>${esc(staffName(r.engineer_id) || '—')}</dd></div>
        <div><dt>${t('leasing')}</dt><dd>${esc(staffName(r.leasing_id) || '—')}</dd></div>
        ${r.type === 'out' && S.base ? `<div><dt>${t('moved_in')}</dt><dd><a href="#/r/${S.base.id}" data-go="r/${S.base.id}">${esc(fDate(S.base.approved_at))} · <span dir="ltr">${recNo(S.base)}</span></a></dd></div>` : ''}
      </dl>
    </section>
    <section class="card">
      <div class="sec-h"><h2>${t('rooms')}</h2><span class="muted small">${pr.done}/${pr.all} · ${pr.bad} ${t('issues')}</span></div>
      <span class="bar big"><i style="width:${Math.round(pr.pct * 100)}%"></i></span>
      <div class="rooms">${secs.map(sec => { const p = secProgress(r, sec); const full = p.done === p.all; return `<a class="room ${full ? 'full' : ''}" href="#/r/${r.id}/${sec.k}" data-go="r/${r.id}/${sec.k}"><span class="rn">${sec.no}</span><span class="rt"><b>${esc(nm(sec))}</b><small>${p.done}/${p.all}${p.bad ? ` · <span class="danger-t">${p.bad} ✗</span>` : ''}</small></span>${full ? `<span class="sx ok">${ICON.check}</span>` : ICON.next}</a>`; }).join('')}
        <a class="room ${keysDone && metersDone ? 'full' : ''}" href="#/r/${r.id}/keys" data-go="r/${r.id}/keys"><span class="rn">8–9</span><span class="rt"><b>${t('keys_meters')}</b><small>${kr.map(k => (r.type === 'out' ? (k.back == null ? '–' : k.back) : (k.handed == null ? '–' : k.handed))).join(' / ')} ${t('keys_short')}${kr.some(k => k.missing) ? ` · <span class="danger-t">${sum(kr.map(k => k.missing))} ${t('missing')}</span>` : ''}</small></span>${keysDone && metersDone ? `<span class="sx ok">${ICON.check}</span>` : ICON.next}</a>
      </div>
    </section>
    ${issuesIn.length ? `<section class="card"><h2>${t('issues_in')}</h2><p class="muted small">${t('issues_in_hint')}</p><ul class="issues">${issuesIn.map(x => `<li>${stateIcon('bad')}<span><b>${esc(nm(x.it))}</b> <small class="muted">· ${esc(nm(x.sec))}</small><br>${esc(x.x.note || '')}</span></li>`).join('')}</ul></section>` : ''}
    ${chargesCard(r)}
    <section class="card"><h2>${t('signatures')}</h2><div class="sigs">${['engineer', 'tenant', 'leasing', 'manager'].map(w => sigBox(r, w)).join('')}</div></section>
    <section class="card"><h2>${t('timeline')}</h2><ol class="tl">${(r.events || []).slice().reverse().map(e => `<li><time>${esc(fDT(e.at))}</time><span>${t('ev_' + e.k)}${e.by ? ' · ' + esc(staffName(e.by)) : ''}${e.note && e.note !== 'reserve' ? ` — ${esc(e.note)}` : e.note === 'reserve' ? ' — ' + t('with_reserve') : ''}</span></li>`).join('')}</ol></section>
  </div>`, { nav: '' });
}

/* ------------------------------------------------------------ one room */
function itemHtml(r, sec, it) {
  const key = sec.k + '.' + it.k, x = r.items[key] || {}, b = S.base && S.base.items[key];
  const ed = editableRec(r);
  const segBtn = (s, icon, label) => `<button type="button" class="sb sb-${s} ${x.s === s ? 'on' : ''}" data-act="state" data-s="${s}" aria-pressed="${x.s === s}" ${ed ? '' : 'disabled'}>${icon}<span>${label}</span></button>`;
  const ch = r.type === 'out' && x.s === 'bad' && chargeable(r, S.base, key);
  const pre = r.type === 'out' && x.s === 'bad' && b && b.s === 'bad';
  const sug = ch ? suggestCost(ST(), r, S.base, sec.k, it.k) : null;
  const photos = (x.ph || []).map(p => `<span class="thumb">${S.photos[p] ? `<img src="${S.photos[p]}" alt="" data-act="zoom" data-p="${p}">` : ''}${ed ? `<button type="button" class="th-del" data-act="photo-del" data-p="${p}" aria-label="${t('delete')}">${ICON.x}</button>` : ''}</span>`).join('');
  return `<div class="item ${x.s ? 'is-' + x.s : ''}" data-key="${key}">
    <div class="it-head"><span class="it-n"><b>${esc(nm(it))}</b>${LANG === 'ar' ? `<small dir="ltr">${esc(it.en)}</small>` : ''}</span><span class="guide" title="${t('guide')}">${priceGuide(it.price)}${it.price && (it.price.t === 'fixed' || it.price.t === 'range') ? ' ' + t('omr') : ''}</span></div>
    ${r.type === 'out' ? `<p class="it-base">${t('at_movein')}: ${b ? `${stateIcon(b.s)}${b.s === 'bad' && b.note ? esc(b.note) : t('s_' + (b.s || 'none'))}` : `<span class="muted">${t('no_base')}</span>`}</p>` : ''}
    <div class="seg" role="group" aria-label="${esc(nm(it))}">${segBtn('ok', ICON.check, t('s_ok'))}${segBtn('bad', ICON.x, t('s_bad'))}${segBtn('na', ICON.dash, it.opt ? t('s_na_opt') : t('s_na'))}</div>
    ${x.s === 'bad' || x.note ? `<input class="it-note" data-note value="${esc(x.note || '')}" placeholder="${t('note_ph')}" ${ed ? '' : 'readonly'} maxlength="300">` : ''}
    ${pre ? `<label class="check"><input type="checkbox" data-extra ${x.extra ? 'checked' : ''} ${ed ? '' : 'disabled'}><span>${t('extra_damage')}</span></label>` : ''}
    ${ch ? `<label class="cost"><span>${t('cost_tenant')}</span><input data-cost inputmode="decimal" dir="ltr" value="${x.cost == null ? (sug == null ? '' : sug) : x.cost}" ${ed ? '' : 'readonly'} placeholder="0"><small>${sug === 0 ? t('paint_once') : it.price && it.price.t === 'range' ? t('guide') + ': ' + priceGuide(it.price) : it.price && it.price.t === 'fixed' ? t('guide') + ': ' + priceGuide(it.price) : t('enter_amount')}</small></label>` : ''}
    ${x.s === 'bad' || (x.ph || []).length ? `<div class="photos">${photos}${ed && (x.ph || []).length < 3 ? `<label class="add-ph">${ICON.camera}<span>${t('add_photo')}</span><input type="file" accept="image/*" capture="environment" class="vh" data-photo></label>` : ''}</div>` : ''}
  </div>`;
}
async function vSection(id, secK, alive) {
  page(loadingBox(), { nav: '' });
  const r = await loadRec(id);
  if (!alive()) return;
  const st = ST(), secs = secsFor(st, r.beds);
  const i = secs.findIndex(s => s.k === secK);
  if (i < 0) return go('r/' + id);
  const sec = secs[i], p = secProgress(r, sec);
  const prev = secs[i - 1], next = secs[i + 1];
  const ed = editableRec(r);
  page(`<div class="wrap">
    ${back('r/' + id, t('record') + ' ' + recNo(r))}
    <section class="card sec-card">
      <div class="sec-h"><div><h1><span class="rn">${sec.no}</span>${esc(nm(sec))}</h1><p class="muted small">${esc(unitLabel(r.b, r.unit_no))} · ${t('ty_' + r.type)}</p></div><span class="muted small" data-secprog>${p.done}/${p.all}</span></div>
      ${ed ? `<div class="row"><button class="btn sm" type="button" data-act="all-ok" data-sec="${sec.k}">${ICON.check}${t('all_ok')}</button><span class="muted small">${t('all_ok_hint')}</span></div>` : ''}
    </section>
    <div class="items" data-sec="${sec.k}">${itemsOf(sec).map(it => itemHtml(r, sec, it)).join('')}</div>
    <div class="pager">
      ${prev ? `<a class="btn" href="#/r/${id}/${prev.k}" data-go="r/${id}/${prev.k}">${ICON.prev}${esc(nm(prev))}</a>` : `<span></span>`}
      ${next ? `<a class="btn primary" href="#/r/${id}/${next.k}" data-go="r/${id}/${next.k}">${esc(nm(next))}${ICON.next}</a>` : `<a class="btn primary" href="#/r/${id}/keys" data-go="r/${id}/keys">${t('keys_meters')}${ICON.next}</a>`}
    </div>
  </div>`, { nav: '' });
}
function refreshItem(key) {
  const r = S.rec, [sk, ik] = key.split('.');
  const sec = ST().form.find(s => s.k === sk), it = sec && sec.items.find(x => x.k === ik);
  const el = $(`.item[data-key="${CSS.escape(key)}"]`);
  if (el && it) el.outerHTML = itemHtml(r, sec, it);
  // the painting price is shared by walls and ceilings: refresh the pair
  if (it && it.price && it.price.g) itemsOf(sec).filter(o => o.k !== ik && o.price && o.price.g === it.price.g).forEach(o => { const e2 = $(`.item[data-key="${CSS.escape(sk + '.' + o.k)}"]`); if (e2) e2.outerHTML = itemHtml(r, sec, o); });
  const p = secProgress(r, sec), pe = $('[data-secprog]'); if (pe) pe.textContent = `${p.done}/${p.all}`;
}

/* ------------------------------------------------------------ keys & meters */
async function vKeys(id, alive) {
  page(loadingBox(), { nav: '' });
  const r = await loadRec(id);
  if (!alive()) return;
  const st = ST(), ed = editableRec(r), kr = keyRows(st, r, S.base), secs = secsFor(st, r.beds);
  const num = (attr, v) => `<div class="stepper-in"><button type="button" class="icon-btn" data-act="kminus" data-k="${attr}" ${ed ? '' : 'disabled'} aria-label="−">${ICON.minus}</button><input inputmode="numeric" dir="ltr" data-kin="${attr}" value="${v == null ? '' : v}" ${ed ? '' : 'readonly'}><button type="button" class="icon-btn" data-act="kplus" data-k="${attr}" ${ed ? '' : 'disabled'} aria-label="+">${ICON.plus}</button></div>`;
  page(`<div class="wrap">
    ${back('r/' + id, t('record') + ' ' + recNo(r))}
    <section class="card">
      <h1><span class="rn">8</span>${t('keys_remote')}</h1>
      <p class="muted small">${t(r.type === 'in' ? 'keys_in_hint' : 'keys_out_hint')}</p>
      <div class="keys">${kr.map(k => `<div class="keyrow" data-key-k="${k.k}">
        <span class="kn"><b>${esc(nm(k))}</b><small>${t('per_key')} ${omr(k.price)}</small></span>
        ${r.type === 'in' ? `<label><small>${t('handed')}</small>${num('keys.' + k.k, (r.keys || {})[k.k])}</label>`
          : `<label><small>${t('handed')}</small>${S.base ? `<b class="num">${k.handed == null ? '—' : k.handed}</b>` : num('handed.' + k.k, (r.keys_handed || {})[k.k])}</label><label><small>${t('returned')}</small>${num('keys.' + k.k, (r.keys || {})[k.k])}</label>${k.missing ? `<span class="miss danger-t">${k.missing} ${t('missing')} · ${omr(k.cost)}</span>` : ''}`}
      </div>`).join('')}</div>
    </section>
    <section class="card">
      <h1><span class="rn">9</span>${t('meters')}</h1>
      ${METERS.map(m => {
        const v = (r.meters || {})[m.k] || {}, bv = S.base && (S.base.meters || {})[m.k];
        const used = r.type === 'out' && bv && bv.read != null && v.read != null ? v.read - bv.read : null;
        return `<div class="meter" data-meter="${m.k}"><h3>${ICON.meter}${esc(nm(m))}</h3>
          <div class="grid2">${field(t('acc_no'), `<input data-macc dir="ltr" value="${esc(v.acc || '')}" ${ed ? '' : 'readonly'}>`)}${field(t(r.type === 'in' ? 'read_in' : 'read_out'), `<input data-mread inputmode="decimal" dir="ltr" value="${v.read == null ? '' : v.read}" ${ed ? '' : 'readonly'}>`, { must: 1 })}</div>
          ${bv && bv.read != null ? `<p class="muted small">${t('read_at_in')}: <b dir="ltr">${fNum(bv.read)}</b>${used != null ? ` · ${t('used')}: <b dir="ltr">${fNum(used)}</b>` : ''}</p>` : ''}
          <div class="photos">${(v.ph || []).map(p => `<span class="thumb">${S.photos[p] ? `<img src="${S.photos[p]}" alt="" data-act="zoom" data-p="${p}">` : ''}${ed ? `<button type="button" class="th-del" data-act="photo-del" data-p="${p}" data-mk="meter.${m.k}" aria-label="${t('delete')}">${ICON.x}</button>` : ''}</span>`).join('')}${ed && (v.ph || []).length < 3 ? `<label class="add-ph">${ICON.camera}<span>${t('meter_photo')}</span><input type="file" accept="image/*" capture="environment" class="vh" data-photo data-mk="meter.${m.k}"></label>` : ''}</div>
        </div>`;
      }).join('')}
    </section>
    <div class="pager"><a class="btn" href="#/r/${id}/${secs[secs.length - 1].k}" data-go="r/${id}/${secs[secs.length - 1].k}">${ICON.prev}${esc(nm(secs[secs.length - 1]))}</a><a class="btn primary" href="#/r/${id}" data-go="r/${id}">${t('to_record')}${ICON.next}</a></div>
  </div>`, { nav: '' });
}

/* ===== 08-actions.js ===== */
/* ------------------------------------------------------------ record actions */
const recId = () => S.rec && S.rec.id;
async function reloadRecView() { await loadRec(recId(), true); render(); }
// a staff signature: the saved one, or drawn now (and optionally kept for next time)
function staffSigBlock(k) {
  const saved = S.boot && S.boot.my_sig;
  return `${saved ? `<div class="saved-sig"><label class="radio"><input type="radio" name="sigmode" value="saved" checked><span>${t('use_saved_sig')}</span></label>${sigImg(saved, 'sig-img small')}<label class="radio"><input type="radio" name="sigmode" value="draw"><span>${t('draw_new_sig')}</span></label></div>` : ''}
    <div class="draw-sig" ${saved ? 'hidden' : ''}>${sigPad(k)}<label class="check"><input type="checkbox" name="remember" checked><span>${t('remember_sig')}</span></label></div>`;
}
function readStaffSig(f, k) {
  const mode = (f.querySelector('input[name="sigmode"]:checked') || {}).value || 'draw';
  if (mode === 'saved') return { saved: true };
  const pad = PADS[k];
  if (!pad || pad.empty()) { setErr(f, 'sig_' + k, t('err_sig_required')); return null; }
  const img = pad.data();
  const remember = !!(f.querySelector('input[name="remember"]') || {}).checked;
  return { img, remember };
}
function modalHead(title, sub) { return `<div class="m-head"><h2>${title}</h2>${sub ? `<p class="muted small">${sub}</p>` : ''}</div>`; }
const mFoot = (submit, cls) => `<div class="m-foot"><button class="btn ghost" type="button" data-act="modal-close">${t('cancel')}</button><button class="btn ${cls || 'primary'}" type="submit">${submit}</button></div>`;

function finishInspModal() {
  const r = S.rec, st = ST();
  const miss = missingForInspection(st, r, S.base);
  if (miss.length) {
    const label = m => m.why === 'keys' ? `${nm(m.key)} — ${t('need_count')}` : m.why === 'handed' ? `${nm(m.key)} — ${t('need_handed')}` : m.why === 'meter' ? `${t('meter')} ${nm(m.meter)} — ${t('need_read')}` : `${nm(m.it)} · ${nm(m.sec)} — ${t('need_' + m.why)}`;
    const to = m => m.sec ? `r/${r.id}/${m.sec.k}` : `r/${r.id}/keys`;
    modal(`${modalHead(t('cant_finish'), t('cant_finish_hint', { n: miss.length }))}<ul class="miss-list">${miss.slice(0, 8).map(m => `<li><a href="#/${to(m)}" data-go="${to(m)}">${esc(label(m))}</a></li>`).join('')}${miss.length > 8 ? `<li class="muted">${t('and_more', { n: miss.length - 8 })}</li>` : ''}</ul><div class="m-foot"><button class="btn primary" type="button" data-act="modal-close">${t('ok')}</button></div>`);
    return;
  }
  const pr = progress(st, r), ch = charges(st, r, S.base);
  modal(`<form data-form="finish" novalidate>${modalHead(t('finish_insp'), t('finish_hint'))}
    <div class="sum-line"><span>${pr.all} ${t('items')}</span><span>${pr.bad} ${t('issues')}</span>${r.type === 'out' ? `<span>${t('charges')}: <b>${omr(ch.total)}</b></span>` : ''}</div>
    ${staffSigBlock('eng')}${mFoot(t('finish_sign'))}</form>`);
}
function tenantSignModal() {
  const r = S.rec, st = ST(), ch = charges(st, r, S.base);
  const decl = st.decl || DECL_DEFAULT();
  const k = r.type === 'in' ? 'in' : 'out';
  const fill = s => esc(s).replace('{name}', `<b data-decl-name>${esc(r.tenant.name)}</b>`);
  modal(`<form data-form="sign-tenant" novalidate>${modalHead(t('sign_tenant'), t('sign_tenant_hint'))}
    ${r.type === 'out' ? `<div class="total-box"><span>${t('total_due')}</span><b>${omr(ch.total)}</b>${r.deposit != null ? `<small>${t('deposit')}: ${omr(r.deposit)} · ${r.deposit - ch.total >= 0 ? t('refund') : t('due_more')}: ${omr(Math.abs(r.deposit - ch.total))}</small>` : ''}</div>` : ''}
    <div class="decl"><p>${fill(decl[k + '_ar'])}</p><p dir="ltr" class="en">${fill(decl[k + '_en'])}</p></div>
    ${field(t('tenant_name'), `<input name="name" value="${esc(r.tenant.name)}" required data-tname>`, { must: 1, k: 'name' })}
    <div class="grid2">${field(t('mobile'), `<input name="mobile" inputmode="tel" dir="ltr" value="${esc(r.tenant.mobile || '')}">`)}${field(t('email'), `<input name="email" type="email" dir="ltr" value="${esc(r.tenant.email || '')}">`)}</div>
    ${sigPad('tenant', t('tenant_signature'))}
    <label class="check"><input type="checkbox" name="reserve_on" data-act="reserve-toggle"><span>${t('sign_reserve')}</span></label>
    <div data-reserve hidden>${field(t('reserve_note'), `<textarea name="reserve" rows="2"></textarea>`, { k: 'reserve' })}</div>
    ${mFoot(t('tenant_signs'))}</form>`, { noFocus: true });
}
function leasingSignModal() {
  modal(`<form data-form="sign-leasing" novalidate>${modalHead(t('sign_leasing'), t('sign_leasing_hint'))}${staffSigBlock('lea')}${mFoot(t('sign'))}</form>`);
}
function approveModal() {
  const r = S.rec, st = ST(), ch = charges(st, r, S.base), pr = progress(st, r);
  modal(`<form data-form="approve" novalidate>${modalHead(t('approve'), t('approve_hint'))}
    <div class="sum-line"><span>${t('ty_' + r.type)} · ${esc(unitLabel(r.b, r.unit_no))}</span><span>${pr.bad} ${t('issues')}</span>${r.type === 'out' ? `<span>${t('total_due')}: <b>${omr(ch.total)}</b></span>` : ''}</div>
    ${r.sig.tenant && r.sig.tenant.reserve ? `<div class="callout warn">${ICON.alert}<span><b>${t('with_reserve')}:</b> ${esc(r.sig.tenant.reserve)}</span></div>` : ''}
    ${staffSigBlock('mgr')}${mFoot(t('approve_sign'))}</form>`);
}
function noteModal(form, title, hint, must, btnLabel, danger) {
  modal(`<form data-form="${form}" novalidate>${modalHead(title, hint)}${field(t('note'), `<textarea name="note" rows="3" ${must ? 'required' : ''}></textarea>`, { must, k: 'note' })}${mFoot(btnLabel, danger ? 'danger' : 'primary')}</form>`);
}
function editInfoModal() {
  const r = S.rec;
  const engs = S.boot.staff.filter(s => s.role === 'engineer' && s.active), leas = S.boot.staff.filter(s => s.role === 'leasing' && s.active);
  modal(`<form data-form="edit-info" novalidate>${modalHead(t('edit_info'))}
    ${field(t('tenant_name'), `<input name="name" value="${esc(r.tenant.name)}" required>`, { must: 1, k: 'name' })}
    <div class="grid2">${field(t('mobile'), `<input name="mobile" inputmode="tel" dir="ltr" value="${esc(r.tenant.mobile || '')}">`)}${field(t('email'), `<input name="email" type="email" dir="ltr" value="${esc(r.tenant.email || '')}">`)}</div>
    <div class="grid2">${field(t('contract_no'), `<input name="contract_no" dir="ltr" value="${esc(r.contract_no || '')}">`)}${field(t(r.type === 'in' ? 'when_in' : 'when_out'), `<input name="when" type="datetime-local" value="${localInput(r.scheduled_at)}" required>`, { must: 1, k: 'when' })}</div>
    <div class="grid2">${field(t('engineer'), `<select name="engineer_id">${engs.map(s => `<option value="${s.id}" ${s.id === r.engineer_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`)}${field(t('leasing'), `<select name="leasing_id"><option value="">—</option>${leas.map(s => `<option value="${s.id}" ${s.id === r.leasing_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`)}</div>
    ${mFoot(t('save'))}</form>`);
}
function zoomPhoto(p) {
  const src = S.photos[p] || (S.tv && S.tv.photos[p]);
  if (!src) return;
  modal(`<div class="zoom"><img src="${src}" alt=""></div><div class="m-foot"><button class="btn" type="button" data-act="modal-close">${t('close')}</button></div>`, { wide: true });
}
const tenantLink = r => `${APP_URL}#/v/${r.id}/${r.code}`;
function waTenant(r) {
  const msg = t('wa_msg', { n: r.tenant.name, ty: t('rec_' + r.type), u: unitLabel(r.b, r.unit_no), l: tenantLink(r) });
  return `https://wa.me/${String(r.tenant.mobile || '').replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`;
}

/* ----- saving as the inspector works */
const TIMERS = {};
function debounce(k, fn, ms) { clearTimeout(TIMERS[k]); TIMERS[k] = setTimeout(fn, ms || 600); }
function savedPulse() { const el = $('[data-secprog]'); if (el) { el.classList.remove('saved'); void el.offsetWidth; el.classList.add('saved'); } }
async function setItem(key, patch, rerender) {
  const r = S.rec;
  try {
    const res = await srpc('item', r.id, key, patch);
    Object.assign(r.items, res.items || {}); r.items[key] = res.x;
    if (rerender) refreshItem(key);
    savedPulse();
  } catch (e) { toast(errMsg(e), 'err'); }
}
async function addPhoto(input) {
  const file = input.files && input.files[0]; if (!file) return;
  const r = S.rec, mk = input.dataset.mk, el = input.closest('[data-key]'), key = mk || (el && el.dataset.key);
  if (!key) return;
  const lab = input.closest('.add-ph'); if (lab) lab.classList.add('working');
  try {
    const data = await compressImage(file);
    const { pid } = await srpc('photo_add', r.id, key, data);
    S.photos[pid] = data;
    if (mk) { const m = mk.slice(6); r.meters[m] = Object.assign({}, r.meters[m] || {}); r.meters[m].ph = (r.meters[m].ph || []).concat(pid); render(); }
    else { r.items[key] = Object.assign({}, r.items[key] || {}); r.items[key].ph = (r.items[key].ph || []).concat(pid); refreshItem(key); }
  } catch (e) { toast(e.message === 'image' ? t('err_image') : errMsg(e), 'err'); if (lab && lab.isConnected) lab.classList.remove('working'); }
}
async function delPhoto(btn) {
  const r = S.rec, p = btn.dataset.p, mk = btn.dataset.mk, el = btn.closest('[data-key]'), key = mk || (el && el.dataset.key);
  await busy(btn, async () => {
    await srpc('photo_del', r.id, key, p);
    delete S.photos[p];
    if (mk) { const m = mk.slice(6); r.meters[m].ph = (r.meters[m].ph || []).filter(x => x !== p); render(); }
    else { r.items[key].ph = (r.items[key].ph || []).filter(x => x !== p); refreshItem(key); }
  });
}
async function setKey(attr, v) {
  const [which, k] = attr.split('.');
  const r = S.rec;
  await srpc('keys', r.id, which === 'handed' ? 'handed' : 'keys', { [k]: v });
  if (which === 'handed') r.keys_handed = Object.assign({}, r.keys_handed, { [k]: v === '' ? null : +v }); else r.keys = Object.assign({}, r.keys, { [k]: v === '' ? null : +v });
}
async function saveExtras() {
  const r = S.rec;
  const rows = $$('.extra-row').map(row => ({ d: $('[data-extra-d]', row).value, amt: $('[data-extra-a]', row).value }));
  await srpc('update', r.id, { extras: rows });
  r.extras = rows.map(e => ({ d: String(e.d || '').trim(), amt: Math.max(0, +e.amt || 0) })).filter(e => e.d || e.amt);
}
function refreshCharges() { const c = $('.charges'); if (c && S.rec) { c.outerHTML = chargesCard(S.rec); } }

/* ===== 09-doc.js ===== */
/* ------------------------------------------------------------ the record document
   Laid out like the paper Unit Condition Report: per room, the move-in column, the repair-cost guide and the
   move-out column, then keys, meter readings, the amount payable, the declaration and the four signatures. */
function docHtml(c) {
  const r = c.rec, base = c.base, st = c.settings, photos = c.photos || {}, pn = c.people || (id => '');
  const isOut = r.type === 'out', inRec = isOut ? base : r;
  const ch = charges(st, r, base), kr = keyRows(st, r, base);
  const bl = (ar, en) => `<span class="bl">${esc(ar)}<i dir="ltr">${esc(en)}</i></span>`;
  const mark = s => (s === 'ok' ? '<b class="mk ok">✓</b>' : s === 'bad' ? '<b class="mk bad">✗</b>' : s === 'na' ? '<span class="mk na">N/A</span>' : '<span class="mk none"></span>');
  const bName2 = code => { const b = (c.buildings || {})[code] || {}; return [b.ar || code, b.en || code]; };
  const [bAr, bEn] = bName2(r.b);
  const ph = [];
  const phRef = (list, label) => (list || []).filter(p => photos[p]).map(p => { ph.push({ p, label }); return `<sup class="phr">${ph.length}</sup>`; }).join('');
  const rows = secsFor(st, r.beds).map(sec => {
    const items = itemsOf(sec);
    return `<tbody class="sec"><tr class="sec-row"><th colspan="${isOut ? 8 : 5}">${sec.no}. ${esc(sec.en.toUpperCase())} · ${esc(sec.ar)}</th></tr>${items.map((it, i) => {
      const key = sec.k + '.' + it.k, a = (inRec && inRec.items[key]) || {}, b = isOut ? r.items[key] || {} : null;
      const charged = isOut && chargeable(r, base, key) ? +(b.cost || 0) : null;
      return `<tr><td class="n">${i + 1}</td><td class="it">${bl(it.ar, it.en)}</td><td class="c">${inRec ? mark(a.s) : '—'}</td><td class="rm">${esc(a.note || '')}${phRef(a.ph, `${sec.en} · ${it.en} · ${isOut ? 'Move in' : 'Move in'}`)}</td><td class="g" dir="ltr">${esc(priceGuideEn(it.price))}</td>${isOut ? `<td class="c">${mark(b.s)}</td><td class="rm">${esc(b.note || '')}${b.extra ? ` <em>(${t('extra_damage_short')})</em>` : ''}${phRef(b.ph, `${sec.en} · ${it.en} · Move out`)}</td><td class="amt">${charged ? money(charged) : ''}</td>` : ''}</tr>`;
    }).join('')}</tbody>`;
  }).join('');
  const head = `<thead><tr><th class="n">#</th><th class="it">${bl('البند', 'Item description')}</th><th colspan="2" class="hin">${bl('عند الدخول', 'Move in — condition at beginning of tenancy')}</th><th class="g">${bl('تكلفة الإصلاح ر.ع', 'Repair cost OMR')}</th>${isOut ? `<th colspan="2" class="hout">${bl('عند الخروج', 'Move out — condition at end of tenancy')}</th><th class="amt">${bl('على المستأجر', 'Charged OMR')}</th>` : ''}</tr>
    <tr class="sub"><th></th><th></th><th>✓ / ✗</th><th>${bl('ملاحظات', 'Remarks')}</th><th></th>${isOut ? `<th>✓ / ✗</th><th>${bl('ملاحظات', 'Remarks')}</th><th></th>` : ''}</tr></thead>`;
  const metersIn = inRec ? inRec.meters || {} : {}, metersOut = isOut ? r.meters || {} : {};
  const sigCell = (who, ar, en, extra) => { const s = (r.sig || {})[who]; return `<div class="dsig"><h4>${bl(ar, en)}</h4><div class="dsig-img">${s ? sigImg(s, 'sig-img') : ''}</div><p>${esc(s ? s.name || '' : '')}</p>${extra || ''}<p class="muted">${s ? esc(fDate(s.at)) : '……………'}</p></div>`; };
  const decl = st.decl || DECL_DEFAULT(), dk = isOut ? 'out' : 'in';
  const tn = (r.sig && r.sig.tenant && r.sig.tenant.name) || r.tenant.name;
  return `<article class="doc ty-${r.type}">
    <header class="d-head"><div class="d-brand">${MARK}<div><b>${esc(st.org.en)}</b><span>${esc(st.org.ar)}</span></div></div>
      <div class="d-title"><h1>${bl('محضر حالة الوحدة', 'Unit Condition Report')}</h1><span class="d-ty">${isOut ? 'MOVE OUT · استلام' : 'MOVE IN · تسليم'}</span></div>
      <div class="d-no" dir="ltr">${recNo(r)}</div></header>
    <section class="d-meta">
      <div>${bl('المبنى', 'Building')}<b>${esc(bAr)} · <span dir="ltr">${esc(bEn)}</span></b></div>
      <div>${bl('الشقة', 'Flat')}<b dir="ltr">${esc(r.unit_no)}</b></div>
      <div>${bl('النوع', 'Type')}<b>${t('beds_' + r.beds)}</b></div>
      <div>${bl('رقم العقد', 'Contract no.')}<b dir="ltr">${esc(r.contract_no || '—')}</b></div>
      <div>${bl('تاريخ الدخول', 'Move-in date')}<b>${inRec ? esc(fDate(inRec.scheduled_at)) : '—'}</b></div>
      <div>${bl('تاريخ الخروج', 'Move-out date')}<b>${isOut ? esc(fDate(r.scheduled_at)) : '—'}</b></div>
      <div class="wide">${bl('المستأجر', 'Tenant')}<b>${esc(tn)}</b><small dir="ltr">${esc(fPhone(r.tenant.mobile))}${r.tenant.email ? ' · ' + esc(r.tenant.email) : ''}</small></div>
    </section>
    <table class="d-tbl">${head}${rows}</table>
    <div class="d-two">
      <table class="d-small"><thead><tr><th>${bl('المفاتيح والريموت', 'Keys & remote')}</th><th>${bl('سُلّمت', 'Handed')}</th>${isOut ? `<th>${bl('أُعيدت', 'Returned')}</th><th>${bl('مفقودة', 'Missing')}</th><th>${bl('ر.ع', 'OMR')}</th>` : `<th>${bl('السعر للمفتاح', 'Price / key')}</th>`}</tr></thead>
        <tbody>${kr.map(k => `<tr><td>${bl(k.ar, k.en)}</td><td class="c">${k.handed == null ? '—' : k.handed}</td>${isOut ? `<td class="c">${k.back == null ? '—' : k.back}</td><td class="c">${k.missing || ''}</td><td class="amt">${k.cost ? money(k.cost) : ''}</td>` : `<td class="c">${money(k.price)}</td>`}</tr>`).join('')}</tbody></table>
      <table class="d-small"><thead><tr><th>${bl('قراءات الكهرباء والماء', 'Electricity & water readings')}</th><th>${bl('رقم الحساب', 'A/C no.')}</th><th>${bl('عند الدخول', 'Move in')}</th>${isOut ? `<th>${bl('عند الخروج', 'Move out')}</th>` : ''}</tr></thead>
        <tbody>${METERS.map(m => { const a = metersIn[m.k] || {}, b = metersOut[m.k] || {}; return `<tr><td>${bl(m.ar, m.en)}${phRef((a.ph || []).concat(b.ph || []), `${m.en} meter`)}</td><td dir="ltr">${esc(a.acc || b.acc || '—')}</td><td class="c" dir="ltr">${a.read == null ? '—' : fNum(a.read)}</td>${isOut ? `<td class="c" dir="ltr">${b.read == null ? '—' : fNum(b.read)}</td>` : ''}</tr>`; }).join('')}</tbody></table>
    </div>
    ${isOut ? `<section class="d-total">
      ${(r.extras || []).filter(e => +e.amt > 0).map(e => `<div class="tl-row"><span>${esc(e.d)}</span><b>${money(e.amt)}</b></div>`).join('')}
      <div class="tl-row"><span>${bl('الأضرار', 'Damages')}</span><b>${money(ch.items)}</b></div>
      <div class="tl-row"><span>${bl('المفاتيح المفقودة', 'Missing keys')}</span><b>${money(ch.keys)}</b></div>
      <div class="tl-row big"><span>${bl('إجمالي المبلغ المستحق على المستأجر عند الخروج', 'Total amount to be paid by tenant during move out')}</span><b dir="ltr">${money(ch.total)} OMR</b></div>
      ${r.deposit != null ? `<div class="tl-row"><span>${bl('مبلغ التأمين', 'Security deposit')}</span><b>${money(r.deposit)}</b></div><div class="tl-row"><span>${r.deposit - ch.total >= 0 ? bl('المبلغ المسترد للمستأجر', 'Refund to tenant') : bl('مبلغ إضافي مستحق', 'Balance due from tenant')}</span><b>${money(Math.abs(r.deposit - ch.total))}</b></div>` : ''}
    </section>` : ''}
    <section class="d-decl"><p>${esc(decl[dk + '_ar']).replace('{name}', esc(tn))}</p><p dir="ltr">${esc(decl[dk + '_en']).replace('{name}', esc(tn))}</p></section>
    <section class="d-sigs">
      ${sigCell('tenant', 'عن المستأجر', 'For tenant', r.sig && r.sig.tenant && r.sig.tenant.reserve ? `<p class="reserve">${t('with_reserve')}: ${esc(r.sig.tenant.reserve)}</p>` : '')}
      ${sigCell('manager', 'عن المؤجر — مدير المرافق', 'For landlord — FM manager')}
      ${sigCell('leasing', 'فريق التأجير', 'Leasing team')}
      ${sigCell('engineer', 'مهندس المرافق', 'Facility engineer')}
    </section>
    ${ph.length ? `<section class="d-photos"><h3>${bl('الصور المرفقة', 'Photos')}</h3><div class="d-ph">${ph.map((x, i) => `<figure><img src="${photos[x.p]}" alt=""><figcaption><b>${i + 1}</b> ${esc(x.label)}</figcaption></figure>`).join('')}</div></section>` : ''}
    <footer class="d-foot" dir="ltr">${esc(st.org.en)} · ${recNo(r)} · ${t('doc_generated')} ${esc(fDate(r.approved_at || Date.now()))}</footer>
  </article>`;
}
function docCtx(res) {
  return { rec: res.rec, base: res.base, photos: res.photos, settings: res.settings || ST(), buildings: res.buildings || (S.boot && S.boot.buildings) || {}, people: staffName };
}
async function vDoc(id, alive) {
  page(loadingBox(), { nav: '' });
  const res = await srpc('record', id);
  if (!alive()) return;
  S.rec = res.rec; S.base = res.base; S.photos = res.photos || {};
  const r = res.rec;
  page(`<div class="doc-bar no-print">${back('r/' + id, t('record') + ' ' + recNo(r))}<div class="row">${printButtons()}</div></div>
    ${r.status !== 'done' ? `<div class="callout warn no-print">${ICON.alert}<span>${t('doc_draft')}</span></div>` : ''}
    ${docHtml(docCtx(res))}`, { nav: '', cls: 'doc-main' });
}
function printButtons() {
  if (EMB) return `<button class="btn primary" type="button" data-act="save-html">${ICON.download}${t('save_copy')}</button>`;
  return `<button class="btn primary" type="button" data-act="print">${ICON.print}${t('print_pdf')}</button>`;
}
async function vTenant(id, code, alive) {
  page(loadingBox(), { bare: true });
  let res;
  try { res = await rpc('tenant_view', id, code); }
  catch (e) { if (!alive()) return; page(`<div class="wrap narrow"><div class="card empty">${ICON.alert}<p>${t(LIVE ? 'tv_not_found_live' : 'tv_not_found')}</p></div></div>`, { bare: true }); return; }
  if (!alive()) return;
  S.tv = res; S.photos = res.photos || {};
  const r = res.rec, people = id2 => res.people[id2] || '';
  page(`<div class="tv-head no-print"><div class="tv-in">${MARK}<div><b>${t('tv_title', { ty: t('rec_' + r.type) })}</b><small>${esc(nm(res.settings.org))} · ${esc(r.tenant.name)}</small></div><button class="chip-btn" type="button" data-act="lang">${t('lang_other')}</button></div></div>
    <div class="doc-bar no-print"><span class="muted small">${t('tv_hint')}</span><div class="row">${printButtons()}</div></div>
    ${docHtml({ rec: r, base: res.base, photos: res.photos, settings: res.settings, buildings: res.buildings, people })}`, { bare: true, cls: 'doc-main' });
}
async function saveHtmlCopy(btn) {
  await busy(btn, async () => {
    const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
    if (!dl) { toast(t('save_unavailable'), 'err'); return; }
    let css = '';
    try { css = await (await fetch('app.css')).text(); } catch (e) { css = ''; }
    const doc = $('.doc');
    if (!doc) return;
    const r = (S.tv && S.tv.rec) || S.rec;
    const html = `<!DOCTYPE html><html lang="${LANG}" dir="${LANG === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${recNo(r)}</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Readex+Pro:wght@500;600;700&display=swap"><style>${css}</style></head><body class="standalone"><main class="main doc-main">${doc.outerHTML}</main></body></html>`;
    await saveVia(dl, { filename: `${recNo(r)}.html`, data: html });
  });
}

/* ===== 10-reports.js ===== */
/* ------------------------------------------------------------ reports */
async function vReports(ym, alive) {
  if (isEng()) return go('');
  ym = /^\d{4}-\d{2}$/.test(ym || '') ? ym : ymNow();
  page(loadingBox(), { nav: 'reports' });
  const rep = await srpc('report', ym);
  if (!alive()) return;
  S.report = rep;
  const ins = rep.month.filter(r => r.type === 'in'), outs = rep.month.filter(r => r.type === 'out');
  const total = sum(outs.map(r => r.total)), charged = outs.filter(r => r.total > 0).length;
  const maxT = Math.max(1, ...rep.trend.map(x => x.in + x.out));
  const maxTop = Math.max(1, ...rep.top.map(x => x.n));
  const next = ymShift(ym, 1), canNext = next <= ymNow();
  page(`<div class="wrap wide">
    <div class="sec-h"><h1>${t('reports_title')}</h1>
      <div class="month-nav"><a class="icon-btn" href="#/reports/${ymShift(ym, -1)}" data-go="reports/${ymShift(ym, -1)}" aria-label="${t('prev_month')}">${ICON.prev}</a><b>${esc(ymLabel(ym))}</b>${canNext ? `<a class="icon-btn" href="#/reports/${next}" data-go="reports/${next}" aria-label="${t('next_month')}">${ICON.next}</a>` : '<span class="icon-btn off"></span>'}</div></div>
    <div class="kpis">
      ${kpi(ins.length, t('k_moveins'), 'k-in')}
      ${kpi(outs.length, t('k_moveouts'), 'k-out')}
      ${kpi(money(total), t('k_charges'), 'k-money')}
      ${kpi(outs.length ? money(Math.round(total / outs.length)) : '—', t('k_avg'), '')}
      ${kpi(outs.length ? Math.round(charged / outs.length * 100) + '%' : '—', t('k_charged_pct'), '')}
      ${kpi(rep.open, t('k_open_now'), 'k-open', '')}
    </div>
    <div class="grid-2">
      <section class="card"><h2>${t('r_trend')}</h2><p class="muted small">${t('r_trend_hint')}</p>
        <div class="trend">${rep.trend.map(x => `<div class="tcol ${x.ym === ym ? 'on' : ''}" title="${esc(ymLabel(x.ym))}: ${x.in} ${t('ty_in')} · ${x.out} ${t('ty_out')}"><div class="tstack"><i class="tin" style="height:${x.in / maxT * 100}%"></i><i class="tout" style="height:${x.out / maxT * 100}%"></i></div><span>${esc(fmt(new Date(Date.UTC(+x.ym.slice(0, 4), +x.ym.slice(5) - 1, 15)), { month: 'short' }))}</span></div>`).join('')}</div>
        <div class="legend"><span class="lg in">${t('ty_in')}</span><span class="lg out">${t('ty_out')}</span></div></section>
      <section class="card"><h2>${t('r_top')}</h2><p class="muted small">${t('r_top_hint')}</p>
        ${rep.top.length ? `<div class="hbars">${rep.top.map(x => `<div class="hb"><span class="hb-l">${esc(nm(x.it))} <small class="muted">· ${esc(nm(x.sec))}</small></span><span class="hb-b"><i style="width:${x.n / maxTop * 100}%"></i></span><span class="hb-v num">${x.n} · ${omr(x.cost)}</span></div>`).join('')}</div>` : `<p class="muted">${t('no_charges')}</p>`}</section>
    </div>
    <section class="card"><h2>${t('r_by_building')}</h2>
      <table class="tbl"><thead><tr><th>${t('building')}</th><th>${t('occupied_now')}</th><th>${t('ty_in')}</th><th>${t('ty_out')}</th><th>${t('k_charges')}</th></tr></thead>
      <tbody>${rep.by_building.map(x => `<tr><td>${esc(bName(x.b))}</td><td class="num">${x.occupied}/${x.units}</td><td class="num">${x.in}</td><td class="num">${x.out}</td><td class="num">${omr(x.charges)}</td></tr>`).join('')}</tbody></table></section>
    <section class="block"><div class="sec-h"><h2>${t('r_list')} <span class="count">${rep.month.length}</span></h2><button class="btn" type="button" data-act="excel">${ICON.download}${t('excel')}</button></div>
      ${rep.month.length ? `<div class="cards">${rep.month.sort((a, b) => D(b.approved_at) - D(a.approved_at)).map(rcard).join('')}</div>` : emptyCard(t('none_month'))}</section>
  </div>`, { nav: 'reports' });
}
async function excelExport(btn) {
  await busy(btn, async () => {
    const rep = S.report; if (!rep) return;
    await loadScript(CDN.exceljs);
    const wb = new window.ExcelJS.Workbook();
    wb.creator = 'Miftah';
    const head = (ws, cols) => {
      ws.columns = cols;
      const h = ws.getRow(1); h.font = { bold: true, color: { argb: 'FFFFFFFF' } }; h.alignment = { vertical: 'middle', wrapText: true };
      h.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8B7E49' } }; });
      ws.views = [{ state: 'frozen', ySplit: 1, rightToLeft: LANG === 'ar' }];
    };
    const ws = wb.addWorksheet(t('xl_records'));
    head(ws, [{ header: t('rec_no'), key: 'no', width: 11 }, { header: t('type'), key: 'type', width: 10 }, { header: t('building'), key: 'b', width: 18 }, { header: t('flat'), key: 'flat', width: 8 },
      { header: t('tenant_name'), key: 'tenant', width: 26 }, { header: t('mobile'), key: 'mobile', width: 15 }, { header: t('date'), key: 'date', width: 14 }, { header: t('engineer'), key: 'eng', width: 18 },
      { header: t('leasing'), key: 'lea', width: 18 }, { header: t('total_due') + ' (OMR)', key: 'total', width: 14 }, { header: t('deposit') + ' (OMR)', key: 'dep', width: 12 }, { header: t('refund') + ' / ' + t('due_more'), key: 'bal', width: 14 }]);
    rep.month.forEach(r => ws.addRow({ no: recNo(r), type: t('ty_' + r.type), b: bName(r.b), flat: r.unit_no, tenant: r.tenant.name, mobile: fPhone(r.tenant.mobile), date: fDate(r.approved_at), eng: staffName(r.engineer_id), lea: staffName(r.leasing_id),
      total: r.type === 'out' ? r.total : null, dep: r.deposit, bal: r.type === 'out' && r.deposit != null ? r.deposit - r.total : null }));
    ['total', 'dep', 'bal'].forEach(k => { ws.getColumn(k).numFmt = '#,##0.000'; });
    const wd = wb.addWorksheet(t('xl_damages'));
    head(wd, [{ header: t('rec_no'), key: 'no', width: 11 }, { header: t('building'), key: 'b', width: 18 }, { header: t('flat'), key: 'flat', width: 8 }, { header: t('tenant_name'), key: 'tenant', width: 24 },
      { header: t('room'), key: 'sec', width: 18 }, { header: t('item'), key: 'item', width: 30 }, { header: t('at_movein'), key: 'base', width: 12 }, { header: t('note'), key: 'note', width: 34 }, { header: t('charged') + ' (OMR)', key: 'cost', width: 12 }]);
    rep.damages.forEach(d => wd.addRow({ no: 'OUT-' + d.no, b: bName(d.b), flat: d.unit_no, tenant: d.tenant, sec: nm(d.sec), item: nm(d.it), base: d.base_s ? t('s_' + d.base_s) : '—', note: d.note, cost: d.cost }));
    wd.getColumn('cost').numFmt = '#,##0.000';
    const buf = await wb.xlsx.writeBuffer();
    const name = `Miftah-${rep.ym}.xlsx`;
    await deliverFile(name, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });
}
// inside a claude.ai page the viewer confirms each save; saying no is not an error
async function saveVia(dl, req) {
  try { const res = await dl.save(req); if (res && res.status === 'saved') toast(t('saved_file')); }
  catch (e) {
    const c = e && e.code;
    if (c === 'declined') return;
    if (c === 'rate_limited') { toast(t('save_busy'), 'err'); return; }
    if (c === 'host_unavailable') { toast(t('save_host'), 'err'); return; }
    toast(t('save_unavailable'), 'err');
  }
}
// on its own site the browser downloads the file; inside a claude.ai page the page asks to save it
async function deliverFile(name, data, mime) {
  if (EMB) {
    const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
    if (!dl) { toast(t('save_unavailable'), 'err'); return; }
    await saveVia(dl, { filename: name, data: new Blob([data], { type: mime }) });
    return;
  }
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

/* ===== 11-settings.js ===== */
/* ------------------------------------------------------------ settings (FM manager only) */
const SET_TABS = ['prices', 'keys', 'flats', 'qr', 'team', 'general'];
async function vSettings(tab, alive) {
  tab = SET_TABS.includes(tab) ? tab : 'prices';
  page(loadingBox(), { nav: 'settings' });
  await loadBoot(true);
  if (!alive()) return;
  const st = ST();
  const tabs = `<div class="tabs no-print" role="tablist">${SET_TABS.map(k => `<a role="tab" class="${k === tab ? 'on' : ''}" href="#/settings/${k}" data-go="settings/${k}">${t('set_' + k)}</a>`).join('')}</div>`;
  let body = '';
  if (tab === 'prices') {
    const ptype = (p, name) => `<select name="${name}" data-ptype>${['fixed', 'range', 'damage', 'model', 'none'].map(x => `<option value="${x}" ${p.t === x ? 'selected' : ''}>${t('pt_' + x)}</option>`).join('')}</select>`;
    body = `<form class="stack" data-form="prices" novalidate><p class="muted small">${t('prices_hint')}</p>
      ${st.form.map((sec, si) => `<details class="card sec-ed" ${si === 0 ? 'open' : ''}><summary><span class="rn">${sec.no}</span><b>${esc(nm(sec))}</b><small class="muted">${itemsOf(sec).length} ${t('items')}${sec.beds > 1 ? ' · ' + t('from_beds', { n: sec.beds }) : ''}</small></summary>
        <div class="pr-rows">${sec.items.map((it, ii) => { const p = it.price || { t: 'none' }; const nmK = `${si}.${ii}`; return `<div class="pr-row ${it.off ? 'off' : ''}" data-pr="${nmK}">
          <input name="ar.${nmK}" value="${esc(it.ar)}" aria-label="${t('name_ar')}"><input name="en.${nmK}" value="${esc(it.en)}" dir="ltr" aria-label="${t('name_en')}">
          <span class="pr-p">${ptype(p, 't.' + nmK)}<input name="v.${nmK}" inputmode="decimal" dir="ltr" value="${p.t === 'fixed' ? p.v : p.t === 'range' ? p.min : ''}" ${p.t === 'fixed' || p.t === 'range' ? '' : 'hidden'} aria-label="${t('price')}"><input name="max.${nmK}" inputmode="decimal" dir="ltr" value="${p.t === 'range' ? p.max : ''}" ${p.t === 'range' ? '' : 'hidden'} aria-label="${t('max')}"></span>
          <label class="check sm"><input type="checkbox" name="on.${nmK}" ${it.off ? '' : 'checked'}><span>${t('in_form')}</span></label></div>`; }).join('')}</div>
        <button class="btn sm ghost" type="button" data-act="add-item" data-si="${si}">${ICON.plus}${t('add_item')}</button></details>`).join('')}
      <div class="row sticky-save"><button class="btn primary" type="submit">${t('save_prices')}</button><button class="btn ghost" type="button" data-act="reset-prices">${t('reset_prices')}</button></div></form>`;
  } else if (tab === 'keys') {
    body = `<form class="card stack" data-form="keys" novalidate><p class="muted small">${t('keys_set_hint')}</p>
      <div class="key-ed">${st.keys.map((k, i) => `<div class="pr-row" data-krow><input name="ar.${i}" value="${esc(k.ar)}" aria-label="${t('name_ar')}"><input name="en.${i}" value="${esc(k.en)}" dir="ltr" aria-label="${t('name_en')}"><label class="inline-f">${t('per_key')} <input name="p.${i}" value="${k.price}" inputmode="decimal" dir="ltr" class="amt"></label><button class="icon-btn" type="button" data-act="key-del" aria-label="${t('delete')}">${ICON.trash}</button></div>`).join('')}</div>
      <div class="row"><button class="btn sm ghost" type="button" data-act="key-add">${ICON.plus}${t('add_key')}</button></div>
      <button class="btn primary" type="submit">${t('save')}</button></form>`;
  } else if (tab === 'flats') {
    const bs = Object.keys(S.boot.buildings).sort((a, b) => (S.boot.buildings[a].sort || 9) - (S.boot.buildings[b].sort || 9));
    body = `<p class="muted small">${t('flats_set_hint')}</p>${bs.map(b => {
      const us = S.boot.units.filter(u => u.b === b);
      return `<section class="card"><div class="sec-h"><h2>${esc(bName(b))} <span class="count">${us.filter(u => u.on).length}</span></h2></div>
        <div class="unit-ed">${us.map(u => `<div class="ue ${u.on ? '' : 'off'}"><b dir="ltr">${esc(u.no)}</b><select data-act="unit-beds" data-id="${u.id}" aria-label="${t('flat_type')}">${[1, 2, 3].map(n => `<option value="${n}" ${u.beds === n ? 'selected' : ''}>${t('beds_' + n)}</option>`).join('')}</select></div>`).join('')}</div>
        <form class="row add-unit" data-form="add-unit" data-b="${b}" novalidate><input name="no" placeholder="${t('flat_no')}" dir="ltr" aria-label="${t('flat_no')}"><select name="beds">${[1, 2, 3].map(n => `<option value="${n}" ${n === 2 ? 'selected' : ''}>${t('beds_' + n)}</option>`).join('')}</select><button class="btn sm" type="submit">${ICON.plus}${t('add_flat')}</button></form></section>`;
    }).join('')}
    <form class="card stack" data-form="add-building" novalidate><h2>${t('add_building')}</h2><div class="grid3">${field(t('b_code'), `<input name="code" dir="ltr" maxlength="6" placeholder="SAY">`, { k: 'code' })}${field(t('name_ar'), `<input name="ar" placeholder="مبنى السيب">`, { k: 'ar' })}${field(t('name_en'), `<input name="en" dir="ltr" placeholder="Seeb Building">`)}</div><button class="btn" type="submit">${ICON.plus}${t('add_building')}</button></form>`;
  } else if (tab === 'qr') {
    await loadScript(VENDOR.qrcode).catch(() => {});
    if (!alive()) return;
    const bs = Object.keys(S.boot.buildings).sort((a, b) => (S.boot.buildings[a].sort || 9) - (S.boot.buildings[b].sort || 9));
    const cur = bs.includes(S.qrB) ? S.qrB : bs[0];
    const us = S.boot.units.filter(u => u.b === cur && u.on);
    const label = u => `<div class="qlbl"><div class="ql-top">${MARK}<b>${t('app')}</b><i>${esc(t('tagline'))}</i></div>
      <div class="ql-qr">${qrSvg(flatQrUrl(u.id))}</div>
      <div class="ql-unit"><b>${esc(t('flat'))} ${esc(u.no)}</b><span>${esc(bName(u.b))}</span></div><small>${t('ql_staff')}</small></div>`;
    const pages = []; for (let i = 0; i < us.length; i += 12) pages.push(us.slice(i, i + 12));
    body = `<section class="card no-print"><p class="muted small">${t('qr_hint')}</p>
      <div class="row">${bs.map(b => `<button class="chip-btn ${b === cur ? 'on' : ''}" type="button" data-act="qr-b" data-b="${b}">${esc(bName(b))}</button>`).join('')}</div>
      <div class="row"><button class="btn primary" type="button" data-act="print">${ICON.print}${t('qr_print', { n: us.length })}</button></div></section>
      ${window.qrcode ? pages.map(pg => `<div class="qpage">${pg.map(label).join('')}</div>`).join('') : `<div class="card empty">${ICON.alert}<p>${t('err_lib')}</p></div>`}`;
  } else if (tab === 'team') {
    const st2 = S.boot.staff.filter(s => s.active);
    body = `<section class="card"><p class="muted small">${t('team_hint')}</p><div class="team">${st2.map(s => `<div class="member"><span class="av">${initials(s.name)}</span><span class="mn"><b>${esc(s.name)}</b><small>${t('role_' + s.role)} · <span dir="ltr">${esc(fPhone(s.phone))}</span></small></span>${s.id === me().id ? `<span class="chip">${t('you')}</span>` : `<button class="btn sm ghost" type="button" data-act="staff-edit" data-id="${s.id}">${t('edit')}</button><button class="icon-btn" type="button" data-act="staff-del" data-id="${s.id}" aria-label="${t('delete')}">${ICON.trash}</button>`}</div>`).join('')}</div>
      <button class="btn" type="button" data-act="staff-edit" data-id="">${ICON.plus}${t('add_member')}</button></section>`;
  } else {
    const d = st.decl || DECL_DEFAULT();
    body = `<form class="card stack" data-form="general" novalidate>
      <div class="grid2">${field(t('org_ar'), `<input name="org_ar" value="${esc(st.org.ar)}">`)}${field(t('org_en'), `<input name="org_en" dir="ltr" value="${esc(st.org.en)}">`)}</div>
      <h2>${t('decl_title')}</h2><p class="muted small">${t('decl_hint')}</p>
      ${['in_ar', 'in_en', 'out_ar', 'out_en'].map(k => field(t('decl_' + k), `<textarea name="${k}" rows="4" ${k.endsWith('en') ? 'dir="ltr"' : ''}>${esc(d[k])}</textarea>`)).join('')}
      <button class="btn primary" type="submit">${t('save')}</button></form>
      ${LIVE ? `<form class="card stack" data-form="my-pin" novalidate><h2>${t('my_pin')}</h2><div class="grid3">${field(t('pin_old'), `<input name="old" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="current-password">`, { k: 'old' })}${field(t('pin_new'), `<input name="pin" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="new-password">`, { k: 'pin' })}${field(t('pin_again'), `<input name="pin2" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="new-password">`, { k: 'pin2' })}</div><button class="btn" type="submit">${t('save')}</button></form>` : ''}
      <section class="card"><h2>${t('my_sig')}</h2>${S.boot.my_sig ? `${sigImg(S.boot.my_sig)}<div class="row"><button class="btn sm ghost" type="button" data-act="sig-forget">${t('sig_forget')}</button></div>` : `<p class="muted small">${t('no_saved_sig')}</p>`}</section>`;
  }
  page(`<div class="wrap ${tab === 'qr' ? 'qr-wrap' : ''}"><h1 class="no-print">${t('n_settings')}</h1>${tabs}${body}</div>`, { nav: 'settings' });
}
function readPrices(f) {
  const st = clone(ST());
  st.form.forEach((sec, si) => sec.items.forEach((it, ii) => {
    const k = `${si}.${ii}`, val = n => (f.elements[n + '.' + k] || {}).value;
    it.ar = String(val('ar') || it.ar).trim(); it.en = String(val('en') || it.en).trim();
    const ty = val('t') || 'none', v = +val('v'), mx = +val('max');
    it.price = ty === 'fixed' ? { t: 'fixed', v: isNaN(v) ? 0 : v } : ty === 'range' ? { t: 'range', min: isNaN(v) ? 0 : v, max: isNaN(mx) || mx < v ? v : mx } : { t: ty };
    if (/^(walls|ceilings)$/.test(it.k) && ty === 'fixed') it.price.g = 'paint';
    it.off = !(f.elements['on.' + k] || {}).checked;
  }));
  return st.form;
}
function staffModal(id) {
  const s = id ? S.boot.staff.find(x => x.id === id) : null;
  modal(`<form data-form="staff" data-id="${id || ''}" novalidate>${modalHead(s ? t('edit_member') : t('add_member'))}
    ${field(t('name'), `<input name="name" value="${esc(s ? s.name : '')}" required>`, { must: 1, k: 'name' })}
    ${field(t('mobile'), `<input name="phone" inputmode="tel" dir="ltr" value="${esc(s ? s.phone : '')}" placeholder="9XXXXXXX">`, { must: 1, k: 'phone' })}
    ${s && s.role === 'manager' ? '' : field(t('role'), `<select name="role">${['leasing', 'engineer'].map(r => `<option value="${r}" ${s && s.role === r ? 'selected' : ''}>${t('role_' + r)}</option>`).join('')}</select>`)}
    ${field(t('pin'), `<input name="pin" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="off" value="${s ? '' : pin6()}">`, { must: !s, k: 'pin', hint: s ? t('pin_keep') : t('pin_give') })}
    ${mFoot(t('save'))}</form>`);
}
const pin6 = () => { const a = new Uint32Array(1); try { crypto.getRandomValues(a); } catch (e) { a[0] = Math.random() * 1e9; } return String(a[0] % 1e6).padStart(6, '0'); };
function staffDoneModal(s, pin) {
  const msg = t('wa_staff', { n: s.name, l: APP_URL, p: s.phone, c: pin });
  modal(`${modalHead(t('member_ready'), t('member_ready_hint'))}<div class="pin-card"><span>${t('mobile')}</span><b dir="ltr">${esc(fPhone(s.phone))}</b><span>${t('pin')}</span><b dir="ltr" class="pin-big">${esc(pin)}</b></div>
    <div class="m-foot"><a class="btn wa-btn" href="https://wa.me/${String(s.phone).replace(/\D/g, '')}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${ICON.wa}${t('send_wa')}</a><button class="btn" type="button" data-act="modal-close">${t('close')}</button></div>`);
}

/* ===== 12-events.js ===== */
/* ------------------------------------------------------------ events */
const ACT = {
  lang: () => setLang(LANG === 'ar' ? 'en' : 'ar'),
  logout: () => signOut(),
  home: () => go(''),
  'modal-close': () => closeModal(),
  'sig-clear': b => { const p = PADS[b.dataset.k]; if (p) p.clear(); },
  as: b => busy(b, async () => { setSession(await rpc('staff_login', b.dataset.id)); afterLogin(); }),
  scan: () => openScanner(),
  'scan-sim': b => { const m = b.closest('.modal'); if (m && m._sim) m._sim(); },
  'qr-b': b => { S.qrB = b.dataset.b; render(); },
  'demo-reset': b => busy(b, async () => { await rpc('reset'); S.session = null; S.boot = null; S.rec = null; store.del(P + 'session'); toast(t('demo_reset_done')); go('demo'); }),
  fb: b => { S.filter.b = b.dataset.b; store.set(P + 'filter', S.filter); render(); },
  state: b => {
    const el = b.closest('[data-key]'), key = el.dataset.key, s = b.dataset.s;
    const cur = (S.rec.items[key] || {}).s;
    const next = cur === s ? null : s;
    S.rec.items[key] = Object.assign({}, S.rec.items[key] || {}, { s: next });
    refreshItem(key);
    setItem(key, { s: next }, true).then(() => { if (next === 'bad') { const n = $(`.item[data-key="${CSS.escape(key)}"] [data-note]`); if (n && !n.value) n.focus(); } });
  },
  'all-ok': b => busy(b, async () => { const r = await srpc('section_ok', recId(), b.dataset.sec); await loadRec(recId(), true); render(); toast(t('marked_ok', { n: r.n })); }),
  'photo-del': b => delPhoto(b),
  zoom: b => zoomPhoto(b.dataset.p),
  kminus: b => stepKey(b.dataset.k, -1),
  kplus: b => stepKey(b.dataset.k, 1),
  'extra-add': () => { S.rec.extras = (S.rec.extras || []).concat({ d: '', amt: 0 }); refreshCharges(); const ins = $$('[data-extra-d]'); if (ins.length) ins[ins.length - 1].focus(); },
  'extra-del': b => busy(b, async () => { const i = +b.dataset.i; b.closest('.extra-row').remove(); await saveExtras(); refreshCharges(); }),
  'finish-insp': () => finishInspModal(),
  'sign-tenant': () => tenantSignModal(),
  'sign-leasing': () => leasingSignModal(),
  approve: () => approveModal(),
  'send-back': () => noteModal('send-back', t('send_back'), t('send_back_hint'), true, t('send_back')),
  'back-insp': () => noteModal('back-insp', t('back_insp'), t('back_insp_hint'), false, t('back_insp')),
  'cancel-rec': () => noteModal('cancel-rec', t('cancel_rec'), t('cancel_rec_hint'), true, t('cancel_rec'), true),
  'edit-info': () => editInfoModal(),
  'copy-tenant': () => copyText(tenantLink(S.rec), t('link_copied')),
  print: () => { try { window.print(); } catch (e) { toast(t('print_fail'), 'err'); } },
  'save-html': b => saveHtmlCopy(b),
  excel: b => excelExport(b),
  'add-item': b => busy(b, async () => {
    const form = clone(ST().form), sec = form[+b.dataset.si];
    sec.items.push({ k: 'c' + uid(), ar: t('new_item_ar'), en: 'New item', price: { t: 'none' }, opt: false });
    await srpc('save_settings', { form }); await loadBoot(true); render();
  }),
  'reset-prices': () => modal(`<form data-form="reset-prices" novalidate>${modalHead(t('reset_prices'), t('reset_prices_hint'))}${mFoot(t('reset_prices'), 'danger')}</form>`),
  'key-add': () => { const box = $('.key-ed'), i = $$('[data-krow]', box).length + Date.now() % 1000; box.insertAdjacentHTML('beforeend', `<div class="pr-row" data-krow><input name="ar.n${i}" placeholder="${t('name_ar')}"><input name="en.n${i}" dir="ltr" placeholder="${t('name_en')}"><label class="inline-f">${t('per_key')} <input name="p.n${i}" value="0" inputmode="decimal" dir="ltr" class="amt"></label><button class="icon-btn" type="button" data-act="key-del" aria-label="${t('delete')}">${ICON.trash}</button></div>`); },
  'key-del': b => b.closest('[data-krow]').remove(),
  'staff-edit': b => staffModal(b.dataset.id),
  'staff-del': b => { const s = S.boot.staff.find(x => x.id === b.dataset.id); modal(`<form data-form="staff-del" data-id="${b.dataset.id}" novalidate>${modalHead(t('remove_member'), t('remove_member_hint', { n: s ? s.name : '' }))}${mFoot(t('remove'), 'danger')}</form>`); },
  'sig-forget': b => busy(b, async () => { await srpc('sig_save', null); await loadBoot(true); render(); })
};
function stepKey(attr, d) {
  const inp = $(`[data-kin="${CSS.escape(attr)}"]`); if (!inp) return;
  const v = Math.max(0, Math.min(20, (parseInt(inp.value, 10) || 0) + d));
  inp.value = v;
  setKey(attr, v).then(() => { if (curRoute().endsWith('/keys')) render(); }).catch(e => toast(errMsg(e), 'err'));
}
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]');
  if (g && !e.defaultPrevented && !(e.metaKey || e.ctrlKey || e.shiftKey)) { e.preventDefault(); go(g.dataset.go); return; }
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'SELECT' || (b.tagName === 'INPUT' && b.type !== 'button')) return;
  const f = ACT[b.dataset.act];
  if (f) { e.preventDefault(); try { const p = f(b); if (p && p.catch) p.catch(err => toast(errMsg(err), 'err')); } catch (err) { toast(errMsg(err), 'err'); } }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.matches('input[data-photo]')) { addPhoto(el); return; }
  if (el.matches('select[data-act="unit-beds"]')) {
    const u = S.boot.units.find(x => x.id === el.dataset.id);
    busy(null, async () => { await srpc('unit_save', { id: u.id, b: u.b, no: u.no, beds: +el.value }); await loadBoot(true); toast(t('saved')); });
    return;
  }
  if (el.matches('input[name="sigmode"]')) { const f = el.closest('form'); const draw = $('.draw-sig', f); draw.hidden = el.value !== 'draw'; initPads(); return; }
  if (el.matches('input[data-act="reserve-toggle"]')) { $('[data-reserve]', el.closest('form')).hidden = !el.checked; return; }
  if (el.matches('[data-ptype]')) { const row = el.closest('.pr-row'); const v = $('input[name^="v."]', row), mx = $('input[name^="max."]', row); v.hidden = !(el.value === 'fixed' || el.value === 'range'); mx.hidden = el.value !== 'range'; return; }
  if (el.matches('input[data-extra]')) { const key = el.closest('[data-key]').dataset.key; S.rec.items[key] = Object.assign({}, S.rec.items[key], { extra: el.checked }); setItem(key, { extra: el.checked }, true); return; }
  if (el.matches('input[data-kin]')) { setKey(el.dataset.kin, el.value).then(() => render()).catch(err => toast(errMsg(err), 'err')); return; }
  if (el.matches('input[data-macc], input[data-mread]')) {
    const m = el.closest('[data-meter]').dataset.meter, patch = el.matches('[data-macc]') ? { acc: el.value } : { read: el.value };
    srpc('meter', recId(), m, patch).then(x => { S.rec.meters = Object.assign({}, S.rec.meters, { [m]: Object.assign({}, x) }); toast(t('saved')); }).catch(err => toast(errMsg(err), 'err'));
    return;
  }
  if (el.matches('input[data-deposit]')) { srpc('update', recId(), { deposit: el.value }).then(() => { S.rec.deposit = el.value === '' ? null : Math.max(0, +el.value || 0); refreshCharges(); }).catch(err => toast(errMsg(err), 'err')); return; }
  if (el.matches('[data-extra-d], [data-extra-a]')) { saveExtras().then(refreshCharges).catch(err => toast(errMsg(err), 'err')); return; }
  if (el.matches('form[data-form="new"] select[name="unit_id"]')) {
    const u = S.boot.units.find(x => x.id === el.value), line = $('[data-tenant-line]');
    if (line) line.innerHTML = u && u.tenant ? `${ICON.user}${esc(u.tenant.name)}` : '';
  }
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.matches('[data-note]')) { const key = el.closest('[data-key]').dataset.key; debounce('n' + key, () => setItem(key, { note: el.value }), 700); return; }
  if (el.matches('[data-cost]')) { const key = el.closest('[data-key]').dataset.key; debounce('c' + key, () => setItem(key, { cost: el.value }), 700); return; }
  if (el.matches('[data-tname]')) { $$('[data-decl-name]', el.closest('form')).forEach(x => { x.textContent = el.value; }); return; }
  if (el.id === 'flat-q') {
    debounce('fq', () => { S.filter.q = el.value; store.set(P + 'filter', S.filter); render().then(() => { const i = $('#flat-q'); if (i) { i.focus(); const n = i.value.length; i.setSelectionRange(n, n); } }); }, 350);
  }
});
document.addEventListener('submit', e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const btn = f.querySelector('[type="submit"]');
  const fd = n => (f.elements[n] ? String(f.elements[n].value || '').trim() : '');
  clearErrs(f);
  const done = async (fn, msg) => busy(btn, async () => { await fn(); if (msg) toast(msg); });
  switch (f.dataset.form) {
    case 'new': {
      const type = f.dataset.type;
      let ok = true;
      if (!fd('unit_id')) ok = setErr(f, 'unit_id', t('err_choose_flat'));
      if (type === 'in' && !fd('name')) ok = setErr(f, 'name', t('err_tenant_name'));
      const when = muscatIso(fd('when')); if (!when) ok = setErr(f, 'when', t('err_when'));
      if (!fd('engineer_id')) ok = setErr(f, 'engineer_id', t('err_choose_eng'));
      if (!ok) { firstErr(f); return; }
      done(async () => {
        const res = await srpc('create', { type, unit_id: fd('unit_id'), tenant: { name: fd('name'), mobile: fd('mobile'), email: fd('email') }, contract_no: fd('contract_no'), deposit: fd('deposit'), scheduled_at: when, engineer_id: fd('engineer_id'), leasing_id: fd('leasing_id') });
        await loadBoot(true); go('r/' + res.id);
      }, t('rec_created'));
      return;
    }
    case 'finish': { const s = readStaffSig(f, 'eng'); if (!s) return; done(async () => { await srpc('inspect_done', recId(), s); if (s.remember) await loadBoot(true); closeModal(); await reloadRecView(); }, t('insp_done')); return; }
    case 'sign-tenant': {
      let ok = true;
      if (!fd('name')) ok = setErr(f, 'name', t('err_tenant_name'));
      const pad = PADS.tenant; if (!pad || pad.empty()) ok = setErr(f, 'sig_tenant', t('err_sig_required'));
      const reserve = f.elements.reserve_on.checked ? fd('reserve') : '';
      if (f.elements.reserve_on.checked && !reserve) ok = setErr(f, 'reserve', t('err_reserve'));
      if (!ok) { firstErr(f); return; }
      done(async () => { await srpc('sign', recId(), 'tenant', { name: fd('name'), mobile: fd('mobile'), email: fd('email'), img: pad.data(), reserve }); closeModal(); await reloadRecView(); }, t('tenant_signed'));
      return;
    }
    case 'sign-leasing': { const s = readStaffSig(f, 'lea'); if (!s) return; done(async () => { await srpc('sign', recId(), 'leasing', s); if (s.remember) await loadBoot(true); closeModal(); await reloadRecView(); }, t('signed')); return; }
    case 'approve': { const s = readStaffSig(f, 'mgr'); if (!s) return; done(async () => { await srpc('approve', recId(), s); if (s.remember) await loadBoot(true); closeModal(); await reloadRecView(); }, t('approved')); return; }
    case 'send-back': { if (!fd('note')) { setErr(f, 'note', t('err_note')); return; } done(async () => { await srpc('send_back', recId(), fd('note')); closeModal(); await reloadRecView(); }, t('sent_back')); return; }
    case 'back-insp': done(async () => { await srpc('back', recId(), fd('note')); closeModal(); await reloadRecView(); }, t('reopened')); return;
    case 'cancel-rec': { if (!fd('note')) { setErr(f, 'note', t('err_note')); return; } done(async () => { await srpc('cancel', recId(), fd('note')); closeModal(); await loadBoot(true); await reloadRecView(); }, t('cancelled')); return; }
    case 'edit-info': {
      let ok = true;
      if (!fd('name')) ok = setErr(f, 'name', t('err_tenant_name'));
      const when = muscatIso(fd('when')); if (!when) ok = setErr(f, 'when', t('err_when'));
      if (!ok) return;
      done(async () => { await srpc('update', recId(), { tenant: { name: fd('name'), mobile: fd('mobile'), email: fd('email') }, contract_no: fd('contract_no'), scheduled_at: when, engineer_id: fd('engineer_id'), leasing_id: fd('leasing_id') }); closeModal(); await reloadRecView(); }, t('saved'));
      return;
    }
    case 'prices': done(async () => { await srpc('save_settings', { form: readPrices(f) }); await loadBoot(true); render(); }, t('saved')); return;
    case 'reset-prices': done(async () => { await srpc('save_settings', { form: FORM_DEFAULT() }); closeModal(); await loadBoot(true); render(); }, t('saved')); return;
    case 'keys': {
      const keys = $$('[data-krow]', f).map((row, i) => { const ins = $$('input', row); return { k: (ST().keys[i] && ST().keys[i].k) || 'k' + uid(), ar: ins[0].value.trim(), en: ins[1].value.trim(), price: Math.max(0, +ins[2].value || 0) }; }).filter(k => k.ar || k.en);
      done(async () => { await srpc('save_settings', { keys }); await loadBoot(true); render(); }, t('saved'));
      return;
    }
    case 'add-unit': { if (!fd('no')) return; done(async () => { await srpc('unit_save', { b: f.dataset.b, no: fd('no'), beds: +fd('beds') }); await loadBoot(true); render(); }, t('saved')); return; }
    case 'add-building': {
      let ok = true; if (!fd('code')) ok = setErr(f, 'code', t('err_required')); if (!fd('ar')) ok = setErr(f, 'ar', t('err_required')); if (!ok) return;
      done(async () => { await srpc('building_save', { code: fd('code'), ar: fd('ar'), en: fd('en') }); await loadBoot(true); render(); }, t('saved'));
      return;
    }
    case 'staff': {
      const id = f.dataset.id || null, cur = id ? S.boot.staff.find(x => x.id === id) : null;
      const pin = fd('pin').replace(/\D/g, '');
      let ok = true;
      if (!fd('name')) ok = setErr(f, 'name', t('err_required'));
      if (LIVE && fd('phone').replace(/\D/g, '').length < 8) ok = setErr(f, 'phone', t('err_phone_required'));
      if ((!cur && LIVE && !/^\d{6}$/.test(pin)) || (pin && !/^\d{6}$/.test(pin))) ok = setErr(f, 'pin', t('err_pin_format'));
      if (!ok) return;
      done(async () => {
        const s2 = await srpc('staff_save', { id, name: fd('name'), phone: fd('phone'), role: fd('role') || (cur && cur.role), active: true, pin });
        closeModal(); await loadBoot(true); render();
        if (pin && s2) staffDoneModal(Object.assign({ name: fd('name'), phone: fd('phone') }, s2), pin);
      }, t('saved'));
      return;
    }
    case 'login': {
      const phone = fd('phone'), pin = fd('pin');
      let ok = true;
      if (phone.replace(/\D/g, '').length < 8) ok = setErr(f, 'phone', t('err_phone_required'));
      if (!/^\d{6}$/.test(pin)) ok = setErr(f, 'pin', t('err_pin_format'));
      if (!ok) return;
      busy(btn, async () => { setSession(await rpc('staff_login', phone, pin)); afterLogin(); });
      return;
    }
    case 'setup': {
      let ok = true;
      if (fd('name').length < 2) ok = setErr(f, 'name', t('err_required'));
      if (fd('phone').replace(/\D/g, '').length < 8) ok = setErr(f, 'phone', t('err_phone_required'));
      if (!/^\d{6}$/.test(fd('pin'))) ok = setErr(f, 'pin', t('err_pin_format'));
      else if (fd('pin') !== fd('pin2')) ok = setErr(f, 'pin2', t('err_pin_match'));
      if (!ok) return;
      busy(btn, async () => { setSession(await rpc('setup_manager', fd('name'), fd('phone'), fd('pin'))); toast(t('setup_done')); go('settings/team'); });
      return;
    }
    case 'my-pin': {
      let ok = true;
      if (!/^\d{6}$/.test(fd('pin'))) ok = setErr(f, 'pin', t('err_pin_format'));
      else if (fd('pin') !== fd('pin2')) ok = setErr(f, 'pin2', t('err_pin_match'));
      if (!ok) return;
      done(async () => { await srpc('my_pin', fd('old'), fd('pin')); f.reset(); }, t('saved'));
      return;
    }
    case 'staff-del': done(async () => { await srpc('staff_remove', f.dataset.id); closeModal(); await loadBoot(true); render(); }, t('removed')); return;
    case 'general': done(async () => { await srpc('save_settings', { org: { ar: fd('org_ar'), en: fd('org_en') }, decl: { in_ar: fd('in_ar'), in_en: fd('in_en'), out_ar: fd('out_ar'), out_en: fd('out_en') } }); await loadBoot(true); render(); }, t('saved')); return;
    default:
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('.modal')) closeModal(); });

/* ------------------------------------------------------------ start */
(function start() {
  applyLang();
  S.after = store.get(P + 'after', null);
  const qf = QS.get('f');
  if (qf) {
    const to = 'q/' + encodeURIComponent(qf);
    if (EMB) S.route = to;
    else { try { history.replaceState(null, '', location.pathname + (QS.get('demo') === '1' ? '?demo=1' : '') + '#/' + to); } catch (e) { location.hash = '#/' + to; } }
  }
  if (!EMB) window.addEventListener('hashchange', render);
  let started = false;
  const go1 = d => { if (started) return; started = true; if (EMB) S.route = (d && d.route) || ''; render(); };
  const hot = window.claude && window.claude.hot;
  if (EMB && hot && hot.ready) { try { hot.ready(go1); } catch (e) { go1({}); } setTimeout(() => go1({}), 1200); }
  else go1(hot && hot.data);
})();
