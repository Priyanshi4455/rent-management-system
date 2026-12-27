(() => {
  'use strict';

  const STORAGE_KEY = 'rentmate_data_v1';
  const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const MONTHS_SHORT = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];

  // App state
  const now = new Date();
  let state = loadState();
  let ui = {
    view: 'monthly',
    year: now.getFullYear(),
    month: now.getMonth(), // 0-indexed
    filter: 'all',
    search: '',
    activeReceipt: null,
    historyRoomId: null,
    historyIncludePast: false
  };

  // ---------- Utility Helpers ----------

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function round2(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 100) / 100;
  }

  function formatINR(amount, forceDecimals = false) {
    const val = round2(amount);
    const hasFraction = Math.abs(val % 1) > 0.001;
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: forceDecimals ? 2 : (hasFraction ? 2 : 0),
      maximumFractionDigits: 2
    }).format(val);
  }

  function formatNumber(n) {
    const val = round2(n);
    return new Intl.NumberFormat('en-IN', {
      maximumFractionDigits: 2
    }).format(val);
  }

  function getMonthKey(year, monthIndex) {
    return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  }

  function formatMonthKey(key, short = false) {
    const [y, m] = key.split('-').map(Number);
    if (!y || !m) return key;
    return `${(short ? MONTHS_SHORT : MONTHS)[m - 1]} ${y}`;
  }

  function formatDateDisplay(isoDate) {
    if (!isoDate) return '';
    const parts = isoDate.split('-').map(Number);
    if (parts.length !== 3) return isoDate;
    const [y, m, d] = parts;
    return `${String(d).padStart(2, '0')} ${MONTHS_SHORT[m - 1]} ${y}`;
  }

  function getTodayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function monthsAgoISO(monthsAgo, dayOfMonth = 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, dayOfMonth);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function formatTenure(isoDate) {
    if (!isoDate) return '';
    const parts = isoDate.split('-').map(Number);
    if (parts.length !== 3) return '';
    const start = new Date(parts[0], parts[1] - 1, parts[2]);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (Number.isNaN(start.getTime()) || start > today) return 'Upcoming';

    let months = (today.getFullYear() - start.getFullYear()) * 12 + (today.getMonth() - start.getMonth());
    if (today.getDate() < start.getDate()) months--;
    if (months <= 0) {
      const days = Math.max(1, Math.floor((today - start) / (1000 * 60 * 60 * 24)));
      return days === 1 ? '1 day' : `${days} days`;
    }
    const years = Math.floor(months / 12);
    const remMonths = months % 12;
    if (years === 0) return remMonths === 1 ? '1 month' : `${remMonths} months`;
    if (remMonths === 0) return years === 1 ? '1 yr' : `${years} yrs`;
    return `${years} yr ${remMonths} mo`;
  }

  function getPreviousMonth(year, monthIndex) {
    if (monthIndex === 0) return { year: year - 1, month: 11 };
    return { year, month: monthIndex - 1 };
  }

  function generateId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function sanitizeIndianPhone(raw) {
    let digits = String(raw ?? '').replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
      digits = digits.slice(2);
    } else if (digits.length === 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    }
    return digits;
  }

  function computeBillPaymentState(baseRent, elecBill, rentPaid, rentMode, rentDate, elecPaid, elecMode, elecDate) {
    const base = Math.max(0, round2(baseRent));
    const elec = Math.max(0, round2(elecBill));
    const total = round2(base + elec);

    const rPaid = Boolean(rentPaid);
    const ePaid = Boolean(elecPaid);
    const rMode = rPaid ? (rentMode || 'UPI') : '';
    const rDate = rPaid ? (rentDate || '') : '';
    const eMode = ePaid ? (elecMode || 'UPI') : '';
    const eDate = ePaid ? (elecDate || '') : '';

    const paidAmount = round2((rPaid ? base : 0) + (ePaid ? elec : 0));
    const pendingAmount = Math.max(0, round2(total - paidAmount));

    const hasRentDue = base > 0;
    const hasElecDue = elec > 0;
    const rentCleared = !hasRentDue || rPaid;
    const elecCleared = !hasElecDue || ePaid;

    let status = 'unpaid';
    if (total === 0) {
      status = (rPaid && ePaid) ? 'paid' : (rPaid || ePaid ? 'partial' : 'unpaid');
    } else if (rentCleared && elecCleared) {
      status = 'paid';
    } else if ((hasRentDue && rPaid) || (hasElecDue && ePaid)) {
      status = 'partial';
    } else {
      status = 'unpaid';
    }

    // Legacy summary fields kept in sync
    let paymentMode = '';
    let paymentDate = '';
    if (status === 'paid') {
      if (rPaid && ePaid) {
        paymentMode = rMode === eMode ? rMode : `${rMode}/${eMode}`;
        paymentDate = rDate >= eDate ? rDate : eDate;
      } else if (rPaid) {
        paymentMode = rMode;
        paymentDate = rDate;
      } else if (ePaid) {
        paymentMode = eMode;
        paymentDate = eDate;
      }
    } else if (status === 'partial') {
      paymentMode = rPaid ? rMode : eMode;
      paymentDate = rPaid ? rDate : eDate;
    }

    return {
      rentPaid: rPaid,
      rentPaymentMode: rMode,
      rentPaymentDate: rDate,
      elecPaid: ePaid,
      elecPaymentMode: eMode,
      elecPaymentDate: eDate,
      paidAmount,
      pendingAmount,
      status,
      paymentMode,
      paymentDate
    };
  }

  function normalizeBill(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const baseRent = Math.max(0, round2(raw.baseRent));
    const prevReading = Math.max(0, round2(raw.prevReading));
    const currReading = Math.max(0, round2(raw.currReading));
    const unitRate = Math.max(0, round2(raw.unitRate));
    const units = round2(raw.units !== undefined ? raw.units : Math.max(0, currReading - prevReading));
    const elecBill = round2(raw.elecBill !== undefined ? raw.elecBill : units * unitRate);
    const total = round2(baseRent + elecBill);

    const hasSplitFields = typeof raw.rentPaid === 'boolean' || typeof raw.elecPaid === 'boolean';
    const legacyPaid = raw.status === 'paid';
    const rentPaid = hasSplitFields ? Boolean(raw.rentPaid) : legacyPaid;
    const elecPaid = hasSplitFields ? Boolean(raw.elecPaid) : legacyPaid;
    const rentMode = hasSplitFields ? (raw.rentPaymentMode || raw.paymentMode || 'UPI') : (raw.paymentMode || 'UPI');
    const rentDate = hasSplitFields ? (raw.rentPaymentDate || raw.paymentDate || '') : (raw.paymentDate || '');
    const elecMode = hasSplitFields ? (raw.elecPaymentMode || raw.paymentMode || 'UPI') : (raw.paymentMode || 'UPI');
    const elecDate = hasSplitFields ? (raw.elecPaymentDate || raw.paymentDate || '') : (raw.paymentDate || '');

    const pay = computeBillPaymentState(baseRent, elecBill, rentPaid, rentMode, rentDate, elecPaid, elecMode, elecDate);
    return {
      ...raw,
      baseRent,
      unitRate,
      prevReading,
      currReading,
      units,
      elecBill,
      total,
      ...pay
    };
  }

  function calculateBillNumbers(baseRent, prevReading, currReading, unitRate) {
    const base = Math.max(0, round2(baseRent));
    const prev = Math.max(0, round2(prevReading));
    const curr = round2(currReading);
    const rate = Math.max(0, round2(unitRate));
    const units = round2(curr - prev);
    const valid = units >= 0;
    const elecBill = valid ? round2(units * rate) : 0;
    const total = valid ? round2(base + elecBill) : base;
    return { baseRent: base, prevReading: prev, currReading: curr, unitRate: rate, units, elecBill, total, valid };
  }

  // ---------- Default & Sample Data ----------

  function defaultSettings() {
    return {
      electricityRate: 7,
      propertyName: 'Home Residency',
      ownerName: '',
      upiId: '',
      propertyAddress: '',
      messageLang: 'hinglish'
    };
  }

  function createEmptyState() {
    return {
      settings: defaultSettings(),
      rooms: [],
      bills: {},
      isDemoData: false,
      demoBannerDismissed: false
    };
  }

  function createDemoState() {
    const currYear = now.getFullYear();
    const currMonth = now.getMonth();
    const prev = getPreviousMonth(currYear, currMonth);
    const currKey = getMonthKey(currYear, currMonth);
    const prevKey = getMonthKey(prev.year, prev.month);
    const prevPayDate = `${prev.year}-${String(prev.month + 1).padStart(2, '0')}-05`;
    const currPayDate = `${currYear}-${String(currMonth + 1).padStart(2, '0')}-${String(Math.min(5, now.getDate())).padStart(2, '0')}`;

    const rooms = [
      {
        id: 'room_101',
        name: 'Room 101',
        floor: 'Ground Floor',
        baseRent: 6500,
        tenantName: 'Amit Kumar',
        phone: '9876543210',
        address: 'Vaishali Nagar, Jaipur',
        moveInDate: monthsAgoISO(6, 1),
        createdAt: new Date().toISOString()
      },
      {
        id: 'room_102',
        name: 'Room 102',
        floor: 'Ground Floor',
        baseRent: 7200,
        tenantName: 'Priya Verma',
        phone: '9812345678',
        address: 'Civil Lines, Kanpur',
        moveInDate: monthsAgoISO(4, 1),
        createdAt: new Date().toISOString()
      },
      {
        id: 'room_201',
        name: 'Room 201',
        floor: 'First Floor',
        baseRent: 8000,
        tenantName: 'Rohit Sharma',
        phone: '9988776655',
        address: 'Gomti Nagar, Lucknow',
        moveInDate: monthsAgoISO(2, 5),
        createdAt: new Date().toISOString()
      },
      {
        id: 'room_202',
        name: 'Room 202',
        floor: 'First Floor',
        baseRent: 6800,
        tenantName: '',
        phone: '',
        address: '',
        moveInDate: '',
        createdAt: new Date().toISOString()
      }
    ];

    const bills = {
      [prevKey]: {
        room_101: {
          baseRent: 6500, unitRate: 7, prevReading: 1120, currReading: 1195,
          units: 75, elecBill: 525, total: 7025,
          status: 'paid', paymentMode: 'UPI', paymentDate: prevPayDate,
          tenantSnapshot: { name: 'Amit Kumar', phone: '9876543210', address: 'Vaishali Nagar, Jaipur' },
          updatedAt: new Date().toISOString()
        },
        room_102: {
          baseRent: 7200, unitRate: 7, prevReading: 840, currReading: 930,
          units: 90, elecBill: 630, total: 7830,
          status: 'paid', paymentMode: 'Cash', paymentDate: prevPayDate,
          tenantSnapshot: { name: 'Priya Verma', phone: '9812345678', address: 'Civil Lines, Kanpur' },
          updatedAt: new Date().toISOString()
        },
        room_201: {
          baseRent: 8000, unitRate: 7, prevReading: 1510, currReading: 1620,
          units: 110, elecBill: 770, total: 8770,
          status: 'paid', paymentMode: 'UPI', paymentDate: prevPayDate,
          tenantSnapshot: { name: 'Rohit Sharma', phone: '9988776655', address: 'Gomti Nagar, Lucknow' },
          updatedAt: new Date().toISOString()
        }
      },
      [currKey]: {
        room_101: {
          baseRent: 6500, unitRate: 7, prevReading: 1195, currReading: 1278,
          units: 83, elecBill: 581, total: 7081,
          status: 'paid', paymentMode: 'UPI', paymentDate: currPayDate,
          tenantSnapshot: { name: 'Amit Kumar', phone: '9876543210', address: 'Vaishali Nagar, Jaipur' },
          updatedAt: new Date().toISOString()
        },
        room_102: {
          baseRent: 7200, unitRate: 7, prevReading: 930, currReading: 1024,
          units: 94, elecBill: 658, total: 7858,
          status: 'partial', paymentMode: 'Cash', paymentDate: currPayDate,
          rentPaid: true, rentPaymentMode: 'Cash', rentPaymentDate: currPayDate,
          elecPaid: false, elecPaymentMode: '', elecPaymentDate: '',
          paidAmount: 7200, pendingAmount: 658,
          tenantSnapshot: { name: 'Priya Verma', phone: '9812345678', address: 'Civil Lines, Kanpur' },
          updatedAt: new Date().toISOString()
        }
        // room_201 intentionally has no reading yet this month to showcase auto-fill Previous Reading (1620)!
      }
    };

    return {
      settings: {
        ...defaultSettings(),
        propertyName: 'Home Residency',
        ownerName: 'Property Owner'
      },
      rooms,
      bills,
      isDemoData: true,
      demoBannerDismissed: false
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const demo = createDemoState();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(demo));
        return demo;
      }
      const parsed = JSON.parse(raw);
      return normalizeState(parsed);
    } catch {
      return createEmptyState();
    }
  }

  function normalizeState(raw) {
    const settings = { ...defaultSettings(), ...(raw && typeof raw.settings === 'object' ? raw.settings : {}) };
    settings.electricityRate = Number.isFinite(Number(settings.electricityRate)) && Number(settings.electricityRate) >= 0
      ? round2(settings.electricityRate)
      : 7;
    if (!['hinglish', 'english', 'hindi'].includes(settings.messageLang)) {
      settings.messageLang = 'hinglish';
    }
    const rooms = Array.isArray(raw?.rooms) ? raw.rooms : [];
    const rawBills = raw && typeof raw.bills === 'object' && raw.bills !== null ? raw.bills : {};
    const bills = {};
    Object.keys(rawBills).forEach((monthKey) => {
      const mObj = rawBills[monthKey];
      if (!mObj || typeof mObj !== 'object') return;
      bills[monthKey] = {};
      Object.keys(mObj).forEach((roomId) => {
        const nb = normalizeBill(mObj[roomId]);
        if (nb) bills[monthKey][roomId] = nb;
      });
    });
    return {
      settings,
      rooms,
      bills,
      isDemoData: Boolean(raw?.isDemoData),
      demoBannerDismissed: Boolean(raw?.demoBannerDismissed)
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      showToast('Could not save data: browser storage may be full.', 'error');
      console.error(err);
    }
  }

  // ---------- Domain Queries ----------

  function isOccupied(room) {
    return Boolean(room.tenantName && room.tenantName.trim().length > 0);
  }

  function getBill(roomId, monthKey) {
    const raw = state.bills?.[monthKey]?.[roomId];
    return raw ? normalizeBill(raw) : null;
  }

  function getLastSavedBillBefore(roomId, beforeMonthKey) {
    const keys = Object.keys(state.bills || {})
      .filter((k) => k < beforeMonthKey && state.bills[k] && state.bills[k][roomId])
      .sort()
      .reverse();
    if (!keys.length) return null;
    return { monthKey: keys[0], bill: state.bills[keys[0]][roomId] };
  }

  function getLatestBillAny(roomId) {
    const keys = Object.keys(state.bills || {})
      .filter((k) => state.bills[k] && state.bills[k][roomId])
      .sort()
      .reverse();
    if (!keys.length) return null;
    return { monthKey: keys[0], bill: state.bills[keys[0]][roomId] };
  }

  function getEffectiveTenant(room, bill) {
    if (isOccupied(room)) {
      return {
        name: room.tenantName.trim(),
        phone: room.phone || '',
        address: room.address || ''
      };
    }
    if (bill && bill.tenantSnapshot && bill.tenantSnapshot.name) {
      return bill.tenantSnapshot;
    }
    return { name: '', phone: '', address: '' };
  }

  function countTotalBills() {
    return Object.values(state.bills || {}).reduce((sum, monthObj) => {
      return sum + (monthObj ? Object.keys(monthObj).length : 0);
    }, 0);
  }

  function getRoomBillHistory(roomId, includePastTenants = false) {
    const room = state.rooms.find((r) => r.id === roomId);
    if (!room) return { entries: [], hasPastTenantEntries: false, earliestMonthKey: null, stats: { totalBilled: 0, totalPaid: 0, totalPending: 0, paidCount: 0, partialCount: 0, unpaidCount: 0 } };

    const currNameNorm = isOccupied(room) ? room.tenantName.trim().toLowerCase() : '';
    const monthKeys = Object.keys(state.bills || {})
      .filter((k) => state.bills[k] && state.bills[k][roomId])
      .sort()
      .reverse();

    const allEntries = monthKeys.map((monthKey) => {
      const bill = normalizeBill(state.bills[monthKey][roomId]);
      const snapName = (bill.tenantSnapshot?.name || '').trim();
      const snapNorm = snapName.toLowerCase();
      // If room is occupied and bill has a different non-empty tenant snapshot, mark as past tenant
      const isPastTenant = Boolean(currNameNorm && snapNorm && snapNorm !== currNameNorm);
      return { monthKey, bill, isPastTenant, tenantName: snapName || (room.tenantName || '—') };
    });

    const hasPastTenantEntries = allEntries.some((e) => e.isPastTenant);
    const entries = (currNameNorm && !includePastTenants)
      ? allEntries.filter((e) => !e.isPastTenant)
      : allEntries;

    const earliestMonthKey = entries.length ? entries[entries.length - 1].monthKey : null;
    const stats = { totalBilled: 0, totalPaid: 0, totalPending: 0, paidCount: 0, partialCount: 0, unpaidCount: 0 };
    entries.forEach(({ bill }) => {
      stats.totalBilled = round2(stats.totalBilled + bill.total);
      stats.totalPaid = round2(stats.totalPaid + bill.paidAmount);
      stats.totalPending = round2(stats.totalPending + bill.pendingAmount);
      if (bill.status === 'paid') stats.paidCount++;
      else if (bill.status === 'partial') stats.partialCount++;
      else stats.unpaidCount++;
    });

    return { entries, hasPastTenantEntries, earliestMonthKey, stats };
  }

  // ---------- Toast ----------

  function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  // ---------- Modals ----------

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
    if (id === 'tenantHistoryModal') {
      ui.historyRoomId = null;
    }
    if (document.querySelectorAll('.modal-backdrop:not(.hidden)').length === 0) {
      document.body.style.overflow = '';
    }
  }

  // ---------- Navigation ----------

  function switchView(viewName) {
    ui.view = viewName;
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-tab, .mobile-nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    if (viewName === 'settings') {
      populateSettingsForm();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------- Month / Year Pickers ----------

  function initMonthYearSelects() {
    const monthSelect = document.getElementById('monthSelect');
    const yearSelect = document.getElementById('yearSelect');

    monthSelect.innerHTML = MONTHS.map((m, idx) => `<option value="${idx}">${m}</option>`).join('');

    const currentYear = now.getFullYear();
    const years = [];
    for (let y = currentYear - 5; y <= currentYear + 3; y++) {
      years.push(y);
    }
    yearSelect.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');

    syncMonthYearUI();
  }

  function syncMonthYearUI() {
    document.getElementById('monthSelect').value = String(ui.month);
    const yearSelect = document.getElementById('yearSelect');
    if (![...yearSelect.options].some((o) => Number(o.value) === ui.year)) {
      const opt = document.createElement('option');
      opt.value = String(ui.year);
      opt.textContent = String(ui.year);
      yearSelect.appendChild(opt);
    }
    yearSelect.value = String(ui.year);
  }

  function stepMonth(delta) {
    const d = new Date(ui.year, ui.month + delta, 1);
    ui.year = d.getFullYear();
    ui.month = d.getMonth();
    syncMonthYearUI();
    renderAll();
  }

  // ---------- WhatsApp Message Builder ----------

  function buildWhatsAppMessage(room, bill, monthKey) {
    const tenant = getEffectiveTenant(room, bill);
    const monthLabel = formatMonthKey(monthKey);
    const propName = (state.settings.propertyName || 'Home Residency').trim();
    const upi = (state.settings.upiId || '').trim();
    const isPaid = bill.status === 'paid';
    const isPartial = bill.status === 'partial';
    const lang = state.settings.messageLang || 'hinglish';

    const baseStr = formatINR(bill.baseRent);
    const elecStr = formatINR(bill.elecBill);
    const totalStr = formatINR(bill.total);
    const paidStr = formatINR(bill.paidAmount);
    const pendingStr = formatINR(bill.pendingAmount);
    const rateStr = formatINR(bill.unitRate);

    const rentCleared = bill.baseRent <= 0 || bill.rentPaid;
    const elecCleared = bill.elecBill <= 0 || bill.elecPaid;

    if (lang === 'english') {
      const statusText = isPaid
        ? `Paid (${bill.paymentMode || 'Cash'}${bill.paymentDate ? `, ${formatDateDisplay(bill.paymentDate)}` : ''})`
        : isPartial
          ? `Partial (${rentCleared ? 'Room Rent Paid' : 'Room Rent Pending'}, ${elecCleared ? 'Electricity Paid' : 'Electricity Pending'})`
          : 'Unpaid (Pending)';
      const lines = [
        `Hello ${tenant.name || 'Tenant'},`,
        `Here is your monthly rent & electricity bill for *${propName}* (*${monthLabel}*):`,
        '',
        `🏠 *Room:* ${room.name}${room.floor ? ` (${room.floor})` : ''}`,
        `📅 *Month:* ${monthLabel}`,
        `💵 *Base Rent:* ${baseStr}${isPartial ? ` (${bill.rentPaid ? 'Paid' : 'Unpaid'})` : ''}`,
        `⚡ *Electricity Meter:*`,
        `   • Previous Reading: ${formatNumber(bill.prevReading)}`,
        `   • Current Reading: ${formatNumber(bill.currReading)}`,
        `   • Units Consumed: ${formatNumber(bill.units)} units`,
        `   • Rate: ${rateStr}/unit`,
        `   • Electricity Bill: ${elecStr}${isPartial ? ` (${elecCleared ? 'Paid' : 'Unpaid'})` : ''}`,
        `━━━━━━━━━━━━━━`,
        `💰 *Total Bill:* *${totalStr}*`
      ];
      if (isPartial) {
        lines.push(`✅ *Paid So Far:* ${paidStr}`);
        lines.push(`⏳ *Balance Pending:* *${pendingStr}*`);
      }
      lines.push(`📌 *Status:* *${statusText}*`);
      if (!isPaid && upi) {
        lines.push(`📲 *UPI ID:* ${upi}`);
      }
      lines.push('', isPaid ? 'Thank you for the timely payment! 🙏' : 'Kindly clear the remaining amount at your earliest convenience. Thank you! 🙏');
      return lines.join('\n');
    }

    if (lang === 'hindi') {
      const statusHi = isPaid
        ? `भुगतान हो गया (${bill.paymentMode || 'Cash'}${bill.paymentDate ? `, ${formatDateDisplay(bill.paymentDate)}` : ''})`
        : isPartial
          ? `आंशिक भुगतान (${rentCleared ? 'किराया प्राप्त' : 'किराया बकाया'}, ${elecCleared ? 'बिजली बिल प्राप्त' : 'बिजली बिल बकाया'})`
          : 'बकाया (Unpaid)';
      const lines = [
        `नमस्ते ${tenant.name || 'जी'},`,
        `*${propName}* का *${monthLabel}* का किराया और बिजली बिल विवरण नीचे है:`,
        '',
        `🏠 *कमरा:* ${room.name}${room.floor ? ` (${room.floor})` : ''}`,
        `📅 *महीना:* ${monthLabel}`,
        `💵 *कमरे का किराया:* ${baseStr}${isPartial ? ` (${bill.rentPaid ? 'जमा' : 'बकाया'})` : ''}`,
        `⚡ *बिजली मीटर विवरण:*`,
        `   • पिछली रीडिंग: ${formatNumber(bill.prevReading)}`,
        `   • वर्तमान रीडिंग: ${formatNumber(bill.currReading)}`,
        `   • कुल यूनिट: ${formatNumber(bill.units)} यूनिट`,
        `   • दर: ${rateStr}/यूनिट`,
        `   • बिजली बिल: ${elecStr}${isPartial ? ` (${elecCleared ? 'जमा' : 'बकाया'})` : ''}`,
        `━━━━━━━━━━━━━━`,
        `💰 *कुल बिल:* *${totalStr}*`
      ];
      if (isPartial) {
        lines.push(`✅ *जमा राशि:* ${paidStr}`);
        lines.push(`⏳ *बकाया राशि:* *${pendingStr}*`);
      }
      lines.push(`📌 *स्थिति:* *${statusHi}*`);
      if (!isPaid && upi) {
        lines.push(`📲 *UPI ID:* ${upi}`);
      }
      lines.push('', isPaid ? 'समय पर भुगतान के लिए धन्यवाद! 🙏' : 'कृपया शेष राशि का जल्द भुगतान करने की कृपा करें। धन्यवाद! 🙏');
      return lines.join('\n');
    }

    // Default: polite Hinglish
    const statusMix = isPaid
      ? `Full Paid ✅ (${bill.paymentMode || 'Cash'}${bill.paymentDate ? `, ${formatDateDisplay(bill.paymentDate)}` : ''})`
      : isPartial
        ? `Partial (${rentCleared ? 'Room Rent Paid ✅' : 'Room Rent Pending ⏳'}, ${elecCleared ? 'Light Paid ✅' : 'Light Pending ⏳'})`
        : 'Unpaid / Pending ⏳';
    const lines = [
      `Namaste ${tenant.name || 'Ji'} 🙏`,
      `*${propName}* — *${monthLabel}* ka rent aur bijli bill details:`,
      '',
      `🏠 *Room:* ${room.name}${room.floor ? ` (${room.floor})` : ''}`,
      `📅 *Month:* ${monthLabel}`,
      `💵 *Base Rent:* ${baseStr}${isPartial ? ` (${bill.rentPaid ? 'Paid ✅' : 'Pending ⏳'})` : ''}`,
      `⚡ *Bijli (Electricity) Meter:*`,
      `   • Previous Reading: ${formatNumber(bill.prevReading)}`,
      `   • Current Reading: ${formatNumber(bill.currReading)}`,
      `   • Units Consumed: ${formatNumber(bill.units)} units`,
      `   • Rate: ${rateStr}/unit`,
      `   • Electricity Bill: ${elecStr}${isPartial ? ` (${elecCleared ? 'Paid ✅' : 'Pending ⏳'})` : ''}`,
      `━━━━━━━━━━━━━━`,
      `💰 *Total Bill:* *${totalStr}*`
    ];
    if (isPartial) {
      lines.push(`✅ *Paid Amount:* ${paidStr}`);
      lines.push(`⏳ *Balance Pending:* *${pendingStr}*`);
    }
    lines.push(`📌 *Payment Status:* *${statusMix}*`);
    if (!isPaid && upi) {
      lines.push(`📲 *UPI ID:* ${upi}`);
    }
    lines.push(
      '',
      isPaid
        ? 'Time par payment ke liye dhanyavaad! 🙏'
        : isPartial
          ? 'Kripya bacha hua payment jaldi kar dijiyega. Dhanyavaad! 🙏'
          : 'Kripya jaldi payment kar dijiyega. Dhanyavaad! 🙏'
    );
    return lines.join('\n');
  }

  function sendWhatsApp(roomId, monthKey) {
    const room = state.rooms.find((r) => r.id === roomId);
    const bill = getBill(roomId, monthKey);
    if (!room || !bill) return;

    const tenant = getEffectiveTenant(room, bill);
    const cleanPhone = sanitizeIndianPhone(tenant.phone);
    if (cleanPhone.length !== 10) {
      showToast('Please add a valid 10-digit WhatsApp phone number for this tenant.', 'error');
      openRoomModal(room.id);
      return;
    }

    const message = buildWhatsAppMessage(room, bill, monthKey);
    const url = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  // ---------- Receipt Rendering ----------

  function openReceiptModal(roomId, monthKey) {
    const room = state.rooms.find((r) => r.id === roomId);
    const bill = getBill(roomId, monthKey);
    if (!room || !bill) return;

    const tenant = getEffectiveTenant(room, bill);
    const propName = state.settings.propertyName || 'Home Residency';
    const propAddr = state.settings.propertyAddress || '';
    const ownerName = state.settings.ownerName || '';
    const upi = state.settings.upiId || '';
    const monthLabel = formatMonthKey(monthKey);
    const isPaid = bill.status === 'paid';
    const isPartial = bill.status === 'partial';
    const roomCode = room.name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 10) || 'RM';
    const receiptNo = `RM-${monthKey.replace('-', '')}-${roomCode}`;
    const rentCleared = bill.baseRent <= 0 || bill.rentPaid;
    const elecCleared = bill.elecBill <= 0 || bill.elecPaid;

    let statusStripDetail = '';
    if (isPaid) {
      if (bill.rentPaid && bill.elecPaid && (bill.rentPaymentMode !== bill.elecPaymentMode || bill.rentPaymentDate !== bill.elecPaymentDate)) {
        statusStripDetail = `<strong>Payment Received in Full</strong><br/>Room Rent: ${escapeHtml(bill.rentPaymentMode || 'Cash')}${bill.rentPaymentDate ? ` (${escapeHtml(formatDateDisplay(bill.rentPaymentDate))})` : ''} • Light: ${escapeHtml(bill.elecPaymentMode || 'Cash')}${bill.elecPaymentDate ? ` (${escapeHtml(formatDateDisplay(bill.elecPaymentDate))})` : ''}`;
      } else {
        statusStripDetail = `<strong>Payment Received in Full</strong><br/>Mode: ${escapeHtml(bill.paymentMode || 'Cash')}${bill.paymentDate ? ` • Date: ${escapeHtml(formatDateDisplay(bill.paymentDate))}` : ''}`;
      }
    } else if (isPartial) {
      const paidParts = [];
      if (bill.rentPaid && bill.baseRent > 0) {
        paidParts.push(`Room Rent (${escapeHtml(bill.rentPaymentMode || 'Cash')}${bill.rentPaymentDate ? `, ${escapeHtml(formatDateDisplay(bill.rentPaymentDate))}` : ''})`);
      }
      if (bill.elecPaid && bill.elecBill > 0) {
        paidParts.push(`Electricity (${escapeHtml(bill.elecPaymentMode || 'Cash')}${bill.elecPaymentDate ? `, ${escapeHtml(formatDateDisplay(bill.elecPaymentDate))}` : ''})`);
      }
      statusStripDetail = `<strong>Partial Payment Received (${escapeHtml(formatINR(bill.paidAmount))})</strong><br/>Paid: ${paidParts.join(' • ')}${upi ? ` | Pay balance via UPI: ${escapeHtml(upi)}` : ''}`;
    } else {
      statusStripDetail = `<strong>Payment Pending</strong><br/>${upi ? `Pay via UPI: ${escapeHtml(upi)}` : 'Please clear the due amount at the earliest.'}`;
    }

    const area = document.getElementById('receiptPrintArea');
    area.innerHTML = `
      <div class="receipt-sheet">
        <div class="receipt-top">
          <div class="receipt-brand">
            <h2>${escapeHtml(propName)}</h2>
            ${propAddr ? `<p>${escapeHtml(propAddr)}</p>` : ''}
            ${ownerName ? `<p>Owner: ${escapeHtml(ownerName)}</p>` : ''}
          </div>
          <div class="receipt-tag-block">
            <span class="receipt-title-badge">${isPaid ? 'Rent Receipt' : (isPartial ? 'Partial Receipt' : 'Rent Bill')}</span>
            <div class="receipt-meta-small">
              <div><strong>No:</strong> ${escapeHtml(receiptNo)}</div>
              <div><strong>Month:</strong> ${escapeHtml(monthLabel)}</div>
              <div><strong>Generated:</strong> ${escapeHtml(formatDateDisplay(getTodayISO()))}</div>
            </div>
          </div>
        </div>

        <div class="receipt-info-grid">
          <div>
            <div class="receipt-info-label">Billed To (Tenant)</div>
            <div class="receipt-info-value">${escapeHtml(tenant.name || 'Tenant')}</div>
            ${tenant.phone ? `<div class="receipt-info-sub">+91 ${escapeHtml(sanitizeIndianPhone(tenant.phone) || tenant.phone)}</div>` : ''}
            ${tenant.address ? `<div class="receipt-info-sub">${escapeHtml(tenant.address)}</div>` : ''}
          </div>
          <div>
            <div class="receipt-info-label">Room Details</div>
            <div class="receipt-info-value">${escapeHtml(room.name)}</div>
            ${room.floor ? `<div class="receipt-info-sub">${escapeHtml(room.floor)}</div>` : ''}
            <div class="receipt-info-sub">Billing Period: ${escapeHtml(monthLabel)}</div>
          </div>
        </div>

        <table class="receipt-table">
          <thead>
            <tr>
              <th>Description</th>
              <th>Calculation</th>
              <th>Status</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>Monthly Base Room Rent</strong>
                <span class="receipt-sub-detail">${escapeHtml(room.name)} • ${escapeHtml(monthLabel)}</span>
              </td>
              <td>Fixed monthly</td>
              <td><span class="receipt-item-status ${rentCleared ? 'paid' : 'unpaid'}">${rentCleared ? 'Paid' : 'Unpaid'}</span></td>
              <td><strong>${escapeHtml(formatINR(bill.baseRent))}</strong></td>
            </tr>
            <tr>
              <td>
                <strong>Electricity (Bijli) Charges</strong>
                <span class="receipt-sub-detail">Prev Reading: ${escapeHtml(formatNumber(bill.prevReading))} → Curr Reading: ${escapeHtml(formatNumber(bill.currReading))}</span>
              </td>
              <td>${escapeHtml(formatNumber(bill.units))} units × ${escapeHtml(formatINR(bill.unitRate))}/unit</td>
              <td><span class="receipt-item-status ${elecCleared ? 'paid' : 'unpaid'}">${bill.elecBill <= 0 ? 'Nil' : (elecCleared ? 'Paid' : 'Unpaid')}</span></td>
              <td><strong>${escapeHtml(formatINR(bill.elecBill))}</strong></td>
            </tr>
          </tbody>
          <tfoot>
            ${isPartial ? `
              <tr class="sub-total-row">
                <td colspan="3">Total Monthly Bill</td>
                <td>${escapeHtml(formatINR(bill.total))}</td>
              </tr>
              <tr class="sub-total-row paid-line">
                <td colspan="3">Amount Paid</td>
                <td>${escapeHtml(formatINR(bill.paidAmount))}</td>
              </tr>
              <tr class="sub-total-row due-line">
                <td colspan="3">Balance Pending</td>
                <td>${escapeHtml(formatINR(bill.pendingAmount))}</td>
              </tr>
            ` : `
              <tr>
                <td colspan="3">Total ${isPaid ? 'Paid' : 'Payable'} Amount</td>
                <td>${escapeHtml(formatINR(bill.total))}</td>
              </tr>
            `}
          </tfoot>
        </table>

        <div class="receipt-status-strip ${isPaid ? 'paid' : (isPartial ? 'partial' : 'unpaid')}">
          <div>${statusStripDetail}</div>
          <span class="receipt-stamp">${isPaid ? 'PAID' : (isPartial ? 'PARTIAL' : 'UNPAID')}</span>
        </div>

        <div class="receipt-footer">
          <div>
            <div>Computer-generated ${isPaid ? 'rent receipt' : 'monthly bill'}.</div>
            <div>Thank you for staying at ${escapeHtml(propName)}.</div>
          </div>
          <div class="receipt-sig">
            <div class="sig-line"></div>
            <div>${escapeHtml(ownerName || 'Property Owner')}</div>
          </div>
        </div>
      </div>
    `;

    openModal('receiptModal');
  }

  // ---------- Tenant Complete Record / History ----------

  function getTenantStayLabel(room, earliestMonthKey) {
    if (room.moveInDate) {
      const tenure = formatTenure(room.moveInDate);
      return `Since ${formatDateDisplay(room.moveInDate)}${tenure ? ` (${tenure})` : ''}`;
    }
    if (earliestMonthKey) {
      return `Since ${formatMonthKey(earliestMonthKey, true)} (from bills)`;
    }
    return 'Move-in date not set';
  }

  function openTenantHistoryModal(roomId) {
    const room = state.rooms.find((r) => r.id === roomId);
    if (!room) return;
    ui.historyRoomId = roomId;
    ui.historyIncludePast = false;
    renderTenantHistory();
    openModal('tenantHistoryModal');
  }

  function renderTenantHistory() {
    if (!ui.historyRoomId) return;
    const room = state.rooms.find((r) => r.id === ui.historyRoomId);
    if (!room) {
      closeModal('tenantHistoryModal');
      return;
    }

    const occ = isOccupied(room);
    const { entries, hasPastTenantEntries, earliestMonthKey, stats } = getRoomBillHistory(room.id, ui.historyIncludePast);
    const stayLabel = occ ? getTenantStayLabel(room, earliestMonthKey) : 'Room currently vacant';
    const pct = stats.totalBilled > 0 ? Math.min(100, Math.round((stats.totalPaid / stats.totalBilled) * 100)) : 0;
    const propName = state.settings.propertyName || 'Home Residency';
    const ownerName = state.settings.ownerName || '';
    const displayName = occ ? room.tenantName.trim() : `${room.name} (Past Records)`;
    const initial = (occ ? room.tenantName.trim() : room.name).charAt(0).toUpperCase() || 'T';

    document.getElementById('tenantHistoryTitle').textContent = occ ? `${room.tenantName} — Record` : `${room.name} — Bill History`;
    document.getElementById('tenantHistorySubtitle').textContent = `${room.name}${room.floor ? ` • ${room.floor}` : ''} • Base Rent ${formatINR(room.baseRent)}/mo`;

    document.getElementById('historyExportCsvBtn').classList.toggle('hidden', entries.length === 0);
    document.getElementById('historyWhatsAppBtn').classList.toggle('hidden', !occ || entries.length === 0);
    document.getElementById('historyPrintBtn').classList.toggle('hidden', entries.length === 0);

    const ledgerHtml = entries.length === 0
      ? `<div class="history-empty">No monthly bills recorded for ${escapeHtml(displayName)} yet.</div>`
      : entries.map(({ monthKey, bill, isPastTenant, tenantName }) => {
          const rentCleared = bill.baseRent <= 0 || bill.rentPaid;
          const elecCleared = bill.elecBill <= 0 || bill.elecPaid;
          const badgeClass = bill.status === 'paid' ? 'badge-paid' : (bill.status === 'partial' ? 'badge-partial' : 'badge-unpaid');
          const badgeText = bill.status === 'paid' ? 'Paid' : (bill.status === 'partial' ? 'Partial' : 'Unpaid');

          return `
            <article class="ledger-card ${bill.status}">
              <div class="ledger-head">
                <div class="ledger-month">
                  <strong>${escapeHtml(formatMonthKey(monthKey))}</strong>
                  ${isPastTenant ? `<span class="ledger-past-tag">Past Tenant: ${escapeHtml(tenantName)}</span>` : ''}
                </div>
                <span class="badge ${badgeClass}">${badgeText}</span>
              </div>

              <div class="ledger-grid">
                <div class="ledger-row">
                  <span class="ledger-row-left">
                    <span>Room Rent</span>
                    <span class="mini-tag ${rentCleared ? 'paid' : 'unpaid'}">${rentCleared ? 'Paid' : 'Unpaid'}</span>
                    ${bill.rentPaid && bill.rentPaymentDate ? `<small>(${escapeHtml(bill.rentPaymentMode || 'Cash')}, ${escapeHtml(formatDateDisplay(bill.rentPaymentDate))})</small>` : ''}
                  </span>
                  <strong>${escapeHtml(formatINR(bill.baseRent))}</strong>
                </div>
                <div class="ledger-row">
                  <span class="ledger-row-left">
                    <span>Electricity <small>(${escapeHtml(formatNumber(bill.prevReading))} → ${escapeHtml(formatNumber(bill.currReading))} • ${escapeHtml(formatNumber(bill.units))} u × ${escapeHtml(formatINR(bill.unitRate))})</small></span>
                    ${bill.elecBill > 0 ? `<span class="mini-tag ${elecCleared ? 'paid' : 'unpaid'}">${elecCleared ? 'Paid' : 'Unpaid'}</span>` : ''}
                    ${bill.elecPaid && bill.elecBill > 0 && bill.elecPaymentDate ? `<small>(${escapeHtml(bill.elecPaymentMode || 'Cash')}, ${escapeHtml(formatDateDisplay(bill.elecPaymentDate))})</small>` : ''}
                  </span>
                  <strong>${escapeHtml(formatINR(bill.elecBill))}</strong>
                </div>
              </div>

              <div class="ledger-totals">
                <div class="ledger-totals-nums">
                  <span>Bill: <strong>${escapeHtml(formatINR(bill.total))}</strong></span>
                  <span class="t-paid">Paid: ${escapeHtml(formatINR(bill.paidAmount))}</span>
                  ${bill.pendingAmount > 0 ? `<span class="t-due">Pending: ${escapeHtml(formatINR(bill.pendingAmount))}</span>` : ''}
                </div>
                <div class="ledger-actions no-print">
                  ${bill.status !== 'paid'
                    ? `<button class="btn btn-success btn-xs" type="button" data-history-action="pay" data-room-id="${escapeHtml(room.id)}" data-month-key="${escapeHtml(monthKey)}">${bill.status === 'partial' ? 'Pay Balance' : 'Mark Paid'}</button>`
                    : ''}
                  <button class="btn btn-ghost btn-xs" type="button" data-history-action="edit" data-room-id="${escapeHtml(room.id)}" data-month-key="${escapeHtml(monthKey)}">Edit</button>
                  <button class="btn btn-ghost btn-xs" type="button" data-history-action="receipt" data-room-id="${escapeHtml(room.id)}" data-month-key="${escapeHtml(monthKey)}">Receipt</button>
                  <button class="btn btn-whatsapp btn-xs" type="button" data-history-action="whatsapp" data-room-id="${escapeHtml(room.id)}" data-month-key="${escapeHtml(monthKey)}">WA</button>
                </div>
              </div>
            </article>
          `;
        }).join('');

    const container = document.getElementById('tenantHistoryContent');
    container.innerHTML = `
      <div class="statement-print-head">
        <div>
          <h2>${escapeHtml(propName)}</h2>
          ${ownerName ? `<p>Owner: ${escapeHtml(ownerName)}</p>` : ''}
        </div>
        <div style="text-align:right">
          <strong>TENANT ACCOUNT STATEMENT</strong>
          <p>Generated: ${escapeHtml(formatDateDisplay(getTodayISO()))}</p>
        </div>
      </div>

      <section class="tenant-profile-card">
        <div class="tenant-profile-top">
          <div class="tenant-avatar-row">
            <div class="tenant-avatar" aria-hidden="true">${escapeHtml(initial)}</div>
            <div>
              <h4 class="tenant-profile-name">${escapeHtml(displayName)}</h4>
              <div class="tenant-profile-sub">${escapeHtml(room.name)}${room.floor ? ` (${escapeHtml(room.floor)})` : ''} • Base Rent ${escapeHtml(formatINR(room.baseRent))}/mo</div>
            </div>
          </div>
          <span class="stay-pill">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
            ${escapeHtml(stayLabel)}
          </span>
        </div>
        <div class="tenant-profile-meta">
          ${occ && room.phone ? `<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>+91 ${escapeHtml(sanitizeIndianPhone(room.phone) || room.phone)}</span>` : ''}
          ${occ && room.address ? `<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>${escapeHtml(room.address)}</span>` : ''}
          ${occ && !room.moveInDate ? `<span class="no-print"><button class="btn-link" type="button" id="setMoveInShortcutBtn">+ Set Move-In Date</button></span>` : ''}
        </div>
      </section>

      <div class="history-stats-grid">
        <div class="history-stat">
          <span>Total Billed</span>
          <strong>${escapeHtml(formatINR(stats.totalBilled))}</strong>
          <small>Rent + Electricity</small>
        </div>
        <div class="history-stat paid">
          <span>Total Paid</span>
          <strong>${escapeHtml(formatINR(stats.totalPaid))}</strong>
          <small>${pct}% cleared</small>
        </div>
        <div class="history-stat pending ${stats.totalPending > 0 ? '' : 'clear'}">
          <span>Total Pending</span>
          <strong>${escapeHtml(formatINR(stats.totalPending))}</strong>
          <small>${stats.totalPending > 0 ? 'Balance due' : 'All clear!'}</small>
        </div>
        <div class="history-stat months">
          <span>Months Recorded</span>
          <strong>${entries.length}</strong>
          <small>${stats.paidCount} full • ${stats.partialCount} partial • ${stats.unpaidCount} unpaid</small>
        </div>
      </div>

      ${stats.totalBilled > 0 ? `
        <div class="history-progress-wrap">
          <div class="progress-meta">
            <span>Overall Payment Progress</span>
            <strong>${pct}% paid</strong>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width: ${pct}%"></div>
          </div>
        </div>
      ` : ''}

      <div class="history-section-bar">
        <h4>Month-by-Month Ledger (${entries.length})</h4>
        ${hasPastTenantEntries ? `
          <label class="include-past-toggle no-print">
            <input type="checkbox" id="includePastTenantsChk" ${ui.historyIncludePast ? 'checked' : ''} />
            <span>Include past tenants in ${escapeHtml(room.name)}</span>
          </label>
        ` : ''}
      </div>

      <div class="history-ledger">${ledgerHtml}</div>
    `;

    const pastChk = document.getElementById('includePastTenantsChk');
    if (pastChk) {
      pastChk.addEventListener('change', (e) => {
        ui.historyIncludePast = e.target.checked;
        renderTenantHistory();
      });
    }
    const moveInShortcut = document.getElementById('setMoveInShortcutBtn');
    if (moveInShortcut) {
      moveInShortcut.addEventListener('click', () => {
        openRoomModal(room.id);
        setTimeout(() => document.getElementById('tenantMoveInDate').focus(), 120);
      });
    }
  }

  function sendTenantSummaryWhatsApp(roomId) {
    const room = state.rooms.find((r) => r.id === roomId);
    if (!room || !isOccupied(room)) return;
    const cleanPhone = sanitizeIndianPhone(room.phone);
    if (cleanPhone.length !== 10) {
      showToast('Please add a valid 10-digit WhatsApp phone number for this tenant.', 'error');
      openRoomModal(room.id);
      return;
    }

    const { entries, earliestMonthKey, stats } = getRoomBillHistory(room.id, false);
    const propName = (state.settings.propertyName || 'Home Residency').trim();
    const upi = (state.settings.upiId || '').trim();
    const lang = state.settings.messageLang || 'hinglish';
    const stayText = getTenantStayLabel(room, earliestMonthKey);
    const pendingItems = entries
      .filter((e) => e.bill.pendingAmount > 0)
      .reverse()
      .map((e) => `   • ${formatMonthKey(e.monthKey, true)}: ${formatINR(e.bill.pendingAmount)} due (${e.bill.rentPaid && !e.bill.elecPaid ? 'Light' : (!e.bill.rentPaid && e.bill.elecPaid ? 'Room' : 'Full')})`);

    let msg = '';
    if (lang === 'english') {
      const lines = [
        `Hello ${room.tenantName},`,
        `Here is your complete rent account summary for *${propName}* (*${room.name}*):`,
        '',
        `📅 *Living:* ${stayText}`,
        `🧾 *Months Recorded:* ${entries.length}`,
        `💰 *Total Billed:* ${formatINR(stats.totalBilled)}`,
        `✅ *Total Paid:* ${formatINR(stats.totalPaid)}`,
        `⏳ *Total Pending:* *${formatINR(stats.totalPending)}*`
      ];
      if (pendingItems.length) {
        lines.push('', '*Pending Months:*', ...pendingItems);
      }
      if (stats.totalPending > 0 && upi) lines.push('', `📲 *UPI ID:* ${upi}`);
      lines.push('', stats.totalPending > 0 ? 'Kindly clear the pending balance at your convenience. Thank you! 🙏' : 'All dues are clear. Thank you! 🙏');
      msg = lines.join('\n');
    } else if (lang === 'hindi') {
      const lines = [
        `नमस्ते ${room.tenantName} जी,`,
        `*${propName}* (*${room.name}*) का आपका पूरा किराया विवरण:`,
        '',
        `📅 *निवास अवधि:* ${stayText}`,
        `🧾 *कुल महीने दर्ज:* ${entries.length}`,
        `💰 *कुल बिल:* ${formatINR(stats.totalBilled)}`,
        `✅ *कुल जमा:* ${formatINR(stats.totalPaid)}`,
        `⏳ *कुल बकाया:* *${formatINR(stats.totalPending)}*`
      ];
      if (pendingItems.length) {
        lines.push('', '*बकाया महीने:*', ...pendingItems);
      }
      if (stats.totalPending > 0 && upi) lines.push('', `📲 *UPI ID:* ${upi}`);
      lines.push('', stats.totalPending > 0 ? 'कृपया बकाया राशि का जल्द भुगतान करें। धन्यवाद! 🙏' : 'आपका पूरा हिसाब क्लियर है। धन्यवाद! 🙏');
      msg = lines.join('\n');
    } else {
      const lines = [
        `Namaste ${room.tenantName} Ji 🙏`,
        `*${propName}* (*${room.name}*) ka aapka complete rent & bijli summary:`,
        '',
        `📅 *Kab se reh rahe:* ${stayText}`,
        `🧾 *Total Months:* ${entries.length}`,
        `💰 *Total Bill:* ${formatINR(stats.totalBilled)}`,
        `✅ *Total Paid:* ${formatINR(stats.totalPaid)}`,
        `⏳ *Total Pending:* *${formatINR(stats.totalPending)}*`
      ];
      if (pendingItems.length) {
        lines.push('', '*Pending Months:*', ...pendingItems);
      }
      if (stats.totalPending > 0 && upi) lines.push('', `📲 *UPI ID:* ${upi}`);
      lines.push('', stats.totalPending > 0 ? 'Kripya pending balance jaldi clear kar dijiyega. Dhanyavaad! 🙏' : 'Aapka saara hisaab clear hai. Dhanyavaad! 🙏');
      msg = lines.join('\n');
    }

    window.open(`https://wa.me/91${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  }

  function exportTenantCsv(roomId) {
    const room = state.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const { entries } = getRoomBillHistory(roomId, ui.historyIncludePast);
    if (!entries.length) {
      showToast('No bills to export for this tenant.', 'error');
      return;
    }

    const headers = [
      'Month', 'Room', 'Tenant Name', 'Base Rent (INR)', 'Rent Status',
      'Prev Reading', 'Curr Reading', 'Units', 'Unit Rate (INR)',
      'Electricity Bill (INR)', 'Electricity Status',
      'Total Bill (INR)', 'Paid Amount (INR)', 'Pending Amount (INR)', 'Overall Status'
    ];
    const rows = [headers.map(csvCell).join(',')];
    entries.forEach(({ monthKey, bill, tenantName }) => {
      rows.push([
        formatMonthKey(monthKey),
        room.name,
        tenantName,
        bill.baseRent,
        bill.rentPaid ? 'Paid' : 'Unpaid',
        bill.prevReading,
        bill.currReading,
        bill.units,
        bill.unitRate,
        bill.elecBill,
        bill.elecBill <= 0 ? 'Nil' : (bill.elecPaid ? 'Paid' : 'Unpaid'),
        bill.total,
        bill.paidAmount,
        bill.pendingAmount,
        bill.status === 'paid' ? 'Paid' : (bill.status === 'partial' ? 'Partial' : 'Unpaid')
      ].map(csvCell).join(','));
    });

    const slug = (isOccupied(room) ? room.tenantName : room.name).replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
    downloadFile('\uFEFF' + rows.join('\r\n'), `rentmate-${slug}-statement-${getTodayISO()}.csv`, 'text/csv;charset=utf-8');
    showToast('Tenant statement CSV downloaded.', 'success');
  }

  function printTenantStatement() {
    document.body.classList.add('print-statement');
    const cleanup = () => document.body.classList.remove('print-statement');
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 1500);
  }

  // ---------- Rendering ----------

  function renderHeaderAndBanner() {
    document.getElementById('headerPropertyName').textContent = state.settings.propertyName || 'Home Residency';
    document.getElementById('headerRateValue').textContent = `${formatINR(state.settings.electricityRate)}/unit`;

    const banner = document.getElementById('demoBanner');
    banner.classList.toggle('hidden', !(state.isDemoData && !state.demoBannerDismissed && state.rooms.length > 0));
  }

  function renderDashboardSummary(monthKey) {
    const rooms = state.rooms;
    let totalRooms = rooms.length;
    let occupiedCount = 0;
    let expected = 0;
    let collected = 0;
    let pending = 0;
    let paidCount = 0;
    let partialCount = 0;
    let unpaidCount = 0;
    let noBillCount = 0;

    rooms.forEach((room) => {
      const occ = isOccupied(room);
      if (occ) occupiedCount++;

      const bill = getBill(room.id, monthKey);
      if (bill) {
        expected += Number(bill.total) || 0;
        collected += Number(bill.paidAmount) || 0;
        pending += Number(bill.pendingAmount) || 0;
        if (bill.status === 'paid') {
          paidCount++;
        } else if (bill.status === 'partial') {
          partialCount++;
        } else {
          unpaidCount++;
        }
      } else if (occ) {
        noBillCount++;
      }
    });

    const vacantCount = Math.max(0, totalRooms - occupiedCount);
    const pct = expected > 0 ? Math.min(100, Math.round((collected / expected) * 100)) : 0;

    document.getElementById('statExpected').textContent = formatINR(expected);
    document.getElementById('statExpectedHint').textContent =
      noBillCount > 0 ? `${noBillCount} occupied pending reading` : 'Rent + Electricity';

    document.getElementById('statCollected').textContent = formatINR(collected);
    document.getElementById('statCollectedHint').textContent =
      partialCount > 0
        ? `${paidCount} full • ${partialCount} partial`
        : `${paidCount} ${paidCount === 1 ? 'room' : 'rooms'} paid`;

    document.getElementById('statPending').textContent = formatINR(pending);
    document.getElementById('statPendingHint').textContent =
      partialCount > 0
        ? `${unpaidCount} unpaid • ${partialCount} partial`
        : `${unpaidCount} ${unpaidCount === 1 ? 'room' : 'rooms'} unpaid`;

    document.getElementById('statOccupied').textContent = `${occupiedCount} / ${totalRooms}`;
    document.getElementById('statOccupiedHint').textContent = `${vacantCount} vacant`;

    document.getElementById('collectionPercentLabel').textContent = `${pct}% collected`;
    document.getElementById('collectionProgressFill').style.width = `${pct}%`;
    document.getElementById('collectionProgressBar').setAttribute('aria-valuenow', String(pct));
  }

  function renderMonthlyCards(monthKey) {
    const grid = document.getElementById('monthlyCardsGrid');

    if (state.rooms.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-5h6v5"/></svg>
          </div>
          <h3>No rooms added yet</h3>
          <p>Add your first room and tenant details to start tracking monthly rent and electricity bills.</p>
          <button class="btn btn-primary" type="button" data-action="open-add-room">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 5v14M5 12h14"/></svg>
            Add First Room
          </button>
        </div>
      `;
      return;
    }

    const query = ui.search.trim().toLowerCase();
    const filtered = state.rooms.filter((room) => {
      const occ = isOccupied(room);
      const bill = getBill(room.id, monthKey);
      const category = bill
        ? bill.status // 'paid' | 'partial' | 'unpaid'
        : (occ ? 'nobill' : 'vacant');

      if (ui.filter !== 'all' && ui.filter !== category) return false;

      if (query) {
        const tenant = getEffectiveTenant(room, bill);
        const hay = `${room.name} ${room.floor || ''} ${tenant.name} ${tenant.phone}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          </div>
          <h3>No matching rooms</h3>
          <p>Try clearing the search query or selecting a different filter above.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = filtered.map((room) => {
      const occ = isOccupied(room);
      const bill = getBill(room.id, monthKey);
      const tenant = getEffectiveTenant(room, bill);
      const lastPrev = getLastSavedBillBefore(room.id, monthKey);

      let cardStatusClass = 'status-vacant';
      let badgeHtml = '<span class="badge badge-vacant">Vacant</span>';
      if (bill) {
        if (bill.status === 'paid') {
          cardStatusClass = 'status-paid';
          badgeHtml = '<span class="badge badge-paid">Paid</span>';
        } else if (bill.status === 'partial') {
          cardStatusClass = 'status-partial';
          badgeHtml = '<span class="badge badge-partial">Partial</span>';
        } else {
          cardStatusClass = 'status-unpaid';
          badgeHtml = '<span class="badge badge-unpaid">Unpaid</span>';
        }
      } else if (occ) {
        cardStatusClass = 'status-nobill';
        badgeHtml = '<span class="badge badge-nobill">No Reading</span>';
      }

      const tenantHtml = tenant.name
        ? `<button class="tenant-name-btn" type="button" data-action="history" data-room-id="${escapeHtml(room.id)}" title="View complete tenant record">${escapeHtml(tenant.name)}</button>${tenant.phone ? `<span class="tenant-phone">${escapeHtml(tenant.phone)}</span>` : ''}`
        : `<span>No tenant assigned</span>`;

      let bodyHtml = '';
      let actionsHtml = '';

      if (bill) {
        const rentCleared = bill.baseRent <= 0 || bill.rentPaid;
        const elecCleared = bill.elecBill <= 0 || bill.elecPaid;

        let paymentStripHtml = '';
        if (bill.status === 'paid') {
          if (bill.rentPaid && bill.elecPaid && (bill.rentPaymentMode !== bill.elecPaymentMode || bill.rentPaymentDate !== bill.elecPaymentDate)) {
            paymentStripHtml = `
              <div class="payment-meta">
                <div class="payment-meta-row">
                  <span>Room: ${escapeHtml(bill.rentPaymentMode || 'Cash')}</span>
                  <span>${escapeHtml(formatDateDisplay(bill.rentPaymentDate) || '')}</span>
                </div>
                <div class="payment-meta-row">
                  <span>Light: ${escapeHtml(bill.elecPaymentMode || 'Cash')}</span>
                  <span>${escapeHtml(formatDateDisplay(bill.elecPaymentDate) || '')}</span>
                </div>
              </div>
            `;
          } else {
            paymentStripHtml = `
              <div class="payment-meta">
                <div class="payment-meta-row">
                  <span>Paid via ${escapeHtml(bill.paymentMode || 'Cash')}</span>
                  <span>${escapeHtml(formatDateDisplay(bill.paymentDate) || '')}</span>
                </div>
              </div>
            `;
          }
        } else if (bill.status === 'partial') {
          const paidWhat = bill.rentPaid ? 'Room Rent' : 'Light Bill';
          const pendingWhat = bill.rentPaid ? 'Light Bill' : 'Room Rent';
          const paidMode = bill.rentPaid ? bill.rentPaymentMode : bill.elecPaymentMode;
          const paidDate = bill.rentPaid ? bill.rentPaymentDate : bill.elecPaymentDate;
          paymentStripHtml = `
            <div class="payment-meta partial">
              <div class="payment-meta-row">
                <span>${paidWhat} Paid (${escapeHtml(paidMode || 'Cash')})</span>
                <span>${escapeHtml(formatINR(bill.paidAmount))}${paidDate ? ` • ${escapeHtml(formatDateDisplay(paidDate))}` : ''}</span>
              </div>
              <div class="payment-meta-row pending-note">
                <span>${pendingWhat} Pending</span>
                <span>${escapeHtml(formatINR(bill.pendingAmount))}</span>
              </div>
            </div>
          `;
        }

        bodyHtml = `
          <div class="bill-breakdown">
            <div class="breakdown-row">
              <span class="breakdown-label-group">
                <span>Base Room Rent</span>
                <span class="mini-tag ${rentCleared ? 'paid' : 'unpaid'}">${rentCleared ? 'Paid' : 'Unpaid'}</span>
              </span>
              <strong>${escapeHtml(formatINR(bill.baseRent))}</strong>
            </div>
            <div class="breakdown-row">
              <span>Meter Reading <small>(${escapeHtml(formatNumber(bill.prevReading))} → ${escapeHtml(formatNumber(bill.currReading))})</small></span>
              <strong>${escapeHtml(formatNumber(bill.units))} units</strong>
            </div>
            <div class="breakdown-row">
              <span class="breakdown-label-group">
                <span>Electricity <small>(${escapeHtml(formatNumber(bill.units))} × ${escapeHtml(formatINR(bill.unitRate))})</small></span>
                ${bill.elecBill > 0 ? `<span class="mini-tag ${elecCleared ? 'paid' : 'unpaid'}">${elecCleared ? 'Paid' : 'Unpaid'}</span>` : ''}
              </span>
              <strong>${escapeHtml(formatINR(bill.elecBill))}</strong>
            </div>
            <div class="breakdown-row breakdown-total">
              <span>Total ${bill.status === 'partial' ? 'Bill' : 'Payable'}</span>
              <strong>${escapeHtml(formatINR(bill.total))}</strong>
            </div>
          </div>
          ${paymentStripHtml}
        `;

        const primaryPayBtn = bill.status === 'paid'
          ? `<button class="btn btn-ghost btn-sm" type="button" data-action="mark-unpaid" data-room-id="${escapeHtml(room.id)}">Mark Unpaid</button>`
          : bill.status === 'partial'
            ? `<button class="btn btn-success btn-sm" type="button" data-action="open-pay" data-room-id="${escapeHtml(room.id)}">
                 <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                 Pay Remaining
               </button>`
            : `<button class="btn btn-success btn-sm" type="button" data-action="open-pay" data-room-id="${escapeHtml(room.id)}">
                 <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                 Mark Paid
               </button>`;

        actionsHtml = `
          <div class="card-actions">
            ${primaryPayBtn}
            <button class="btn btn-whatsapp btn-sm" type="button" data-action="whatsapp" data-room-id="${escapeHtml(room.id)}" title="Send bill on WhatsApp">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>
              WhatsApp
            </button>
            <div class="card-actions-secondary">
              <button class="btn btn-ghost btn-xs" type="button" data-action="edit-bill" data-room-id="${escapeHtml(room.id)}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>
                Edit Bill
              </button>
              <button class="btn btn-ghost btn-xs" type="button" data-action="receipt" data-room-id="${escapeHtml(room.id)}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
                Receipt
              </button>
              <button class="btn btn-ghost btn-xs" type="button" data-action="history" data-room-id="${escapeHtml(room.id)}" title="View tenant complete record">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                Record
              </button>
            </div>
          </div>
        `;
      } else if (occ) {
        bodyHtml = `
          <div class="nobill-box">
            <div class="nobill-info">
              <strong>Base Rent: ${escapeHtml(formatINR(room.baseRent))}</strong>
              <span>${lastPrev
                ? `Last reading: ${escapeHtml(formatNumber(lastPrev.bill.currReading))} (${escapeHtml(formatMonthKey(lastPrev.monthKey, true))})`
                : 'No previous meter reading yet'}</span>
            </div>
          </div>
        `;
        actionsHtml = `
          <div class="card-actions">
            <button class="btn btn-primary btn-sm" type="button" data-action="add-bill" data-room-id="${escapeHtml(room.id)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
              Add Meter Reading &amp; Bill
            </button>
            <button class="btn btn-ghost btn-sm" type="button" data-action="history" data-room-id="${escapeHtml(room.id)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              Record
            </button>
          </div>
        `;
      } else {
        bodyHtml = `
          <div class="nobill-box">
            <div class="nobill-info">
              <strong>Base Rent: ${escapeHtml(formatINR(room.baseRent))}/mo</strong>
              <span>Room is vacant. Assign a tenant to begin billing.</span>
            </div>
          </div>
        `;
        actionsHtml = `
          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-action="edit-room" data-room-id="${escapeHtml(room.id)}">
              Assign Tenant
            </button>
          </div>
        `;
      }

      return `
        <article class="bill-card ${cardStatusClass}">
          <div class="card-top">
            <div class="room-title-group">
              <div class="room-name-row">
                <h3 class="room-name">${escapeHtml(room.name)}</h3>
                ${room.floor ? `<span class="floor-tag">${escapeHtml(room.floor)}</span>` : ''}
              </div>
              <div class="tenant-line">${tenantHtml}</div>
            </div>
            ${badgeHtml}
          </div>
          ${bodyHtml}
          ${actionsHtml}
        </article>
      `;
    }).join('');
  }

  function renderRoomsView() {
    const grid = document.getElementById('roomsGrid');

    if (state.rooms.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-5h6v5"/></svg>
          </div>
          <h3>No rooms yet</h3>
          <p>Create rooms with their base monthly rent and tenant information.</p>
          <button class="btn btn-primary" type="button" data-action="open-add-room">Add Room</button>
        </div>
      `;
      return;
    }

    grid.innerHTML = state.rooms.map((room) => {
      const occ = isOccupied(room);
      const latest = getLatestBillAny(room.id);
      const { earliestMonthKey, stats } = getRoomBillHistory(room.id, false);
      return `
        <article class="bill-card ${occ ? 'status-paid' : 'status-vacant'}">
          <div class="card-top">
            <div class="room-title-group">
              <div class="room-name-row">
                <h3 class="room-name">${escapeHtml(room.name)}</h3>
                ${room.floor ? `<span class="floor-tag">${escapeHtml(room.floor)}</span>` : ''}
              </div>
              <div class="room-rent-pill">${escapeHtml(formatINR(room.baseRent))} <span>/ month</span></div>
            </div>
            <span class="badge ${occ ? 'badge-paid' : 'badge-vacant'}">${occ ? 'Occupied' : 'Vacant'}</span>
          </div>

          <div class="room-meta-list">
            <div class="room-meta-item">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              <span>${occ ? `<strong>${escapeHtml(room.tenantName)}</strong>` : 'No tenant assigned'}</span>
            </div>
            ${occ ? `
              <div class="room-meta-item">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
                <span>${escapeHtml(getTenantStayLabel(room, earliestMonthKey))}</span>
              </div>
            ` : ''}
            ${occ && room.phone ? `
              <div class="room-meta-item">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>
                <span>+91 ${escapeHtml(sanitizeIndianPhone(room.phone) || room.phone)}</span>
              </div>
            ` : ''}
            ${occ && room.address ? `
              <div class="room-meta-item">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>
                <span>${escapeHtml(room.address)}</span>
              </div>
            ` : ''}
            ${occ && stats.totalBilled > 0 ? `
              <div class="room-meta-item">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 3h12M6 8h12M6 13l8.5 8M6 13h3a4.5 4.5 0 0 0 0-9"/></svg>
                <span>Paid: <strong style="color:var(--success)">${escapeHtml(formatINR(stats.totalPaid))}</strong> • Pending: <strong style="color:${stats.totalPending > 0 ? 'var(--danger)' : 'var(--success)'}">${escapeHtml(formatINR(stats.totalPending))}</strong></span>
              </div>
            ` : ''}
            <div class="room-meta-item">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
              <span>${latest ? `Last meter: <strong>${escapeHtml(formatNumber(latest.bill.currReading))}</strong> (${escapeHtml(formatMonthKey(latest.monthKey, true))})` : 'No meter readings saved yet'}</span>
            </div>
          </div>

          <div class="card-actions">
            <button class="btn btn-primary btn-sm" type="button" data-action="history" data-room-id="${escapeHtml(room.id)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
              View Record
            </button>
            <button class="btn btn-ghost btn-sm" type="button" data-action="edit-room" data-room-id="${escapeHtml(room.id)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>
              Edit
            </button>
            <button class="btn btn-danger-outline btn-sm" type="button" data-action="delete-room" data-room-id="${escapeHtml(room.id)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m5 0V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2"/></svg>
              Delete
            </button>
          </div>
        </article>
      `;
    }).join('');
  }

  function renderStorageStats() {
    const el = document.getElementById('storageStats');
    const billCount = countTotalBills();
    const occupiedCount = state.rooms.filter(isOccupied).length;
    el.innerHTML = `
      <div class="storage-stat">
        <strong>${state.rooms.length}</strong>
        <span>Rooms</span>
      </div>
      <div class="storage-stat">
        <strong>${occupiedCount}</strong>
        <span>Occupied</span>
      </div>
      <div class="storage-stat">
        <strong>${billCount}</strong>
        <span>Saved Bills</span>
      </div>
    `;
  }

  function populateSettingsForm() {
    document.getElementById('settingElectricityRate').value = String(state.settings.electricityRate);
    document.getElementById('settingMessageLang').value = state.settings.messageLang || 'hinglish';
    document.getElementById('settingPropertyName').value = state.settings.propertyName || '';
    document.getElementById('settingOwnerName').value = state.settings.ownerName || '';
    document.getElementById('settingUpiId').value = state.settings.upiId || '';
    document.getElementById('settingPropertyAddress').value = state.settings.propertyAddress || '';
    renderStorageStats();
  }

  function renderAll() {
    const monthKey = getMonthKey(ui.year, ui.month);
    renderHeaderAndBanner();
    renderDashboardSummary(monthKey);
    renderMonthlyCards(monthKey);
    renderRoomsView();
    renderStorageStats();
    if (ui.historyRoomId && !document.getElementById('tenantHistoryModal').classList.contains('hidden')) {
      renderTenantHistory();
    }
  }

  // ---------- Room CRUD ----------

  function openRoomModal(roomId = null) {
    const form = document.getElementById('roomForm');
    form.reset();
    document.getElementById('roomId').value = roomId || '';

    if (roomId) {
      const room = state.rooms.find((r) => r.id === roomId);
      if (!room) return;
      document.getElementById('roomModalTitle').textContent = `Edit ${room.name}`;
      document.getElementById('roomSubmitBtn').textContent = 'Update Room';
      document.getElementById('roomName').value = room.name || '';
      document.getElementById('roomFloor').value = room.floor || '';
      document.getElementById('roomBaseRent').value = String(room.baseRent ?? '');
      document.getElementById('tenantName').value = room.tenantName || '';
      document.getElementById('tenantPhone').value = room.phone || '';
      document.getElementById('tenantMoveInDate').value = room.moveInDate || '';
      document.getElementById('tenantAddress').value = room.address || '';
      document.getElementById('vacateTenantBtn').classList.toggle('hidden', !isOccupied(room));
    } else {
      document.getElementById('roomModalTitle').textContent = 'Add New Room';
      document.getElementById('roomSubmitBtn').textContent = 'Add Room';
      document.getElementById('vacateTenantBtn').classList.add('hidden');
    }

    openModal('roomModal');
    setTimeout(() => document.getElementById('roomName').focus(), 80);
  }

  function handleRoomSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('roomId').value.trim();
    const name = document.getElementById('roomName').value.trim();
    const floor = document.getElementById('roomFloor').value.trim();
    const baseRent = round2(document.getElementById('roomBaseRent').value);
    const tenantName = document.getElementById('tenantName').value.trim();
    const phoneRaw = document.getElementById('tenantPhone').value.trim();
    const phone = phoneRaw ? sanitizeIndianPhone(phoneRaw) : '';
    const moveInDate = document.getElementById('tenantMoveInDate').value || '';
    const address = document.getElementById('tenantAddress').value.trim();

    if (!name) {
      showToast('Please enter a room name or number.', 'error');
      return;
    }
    if (!Number.isFinite(baseRent) || baseRent < 0) {
      showToast('Please enter a valid monthly base rent.', 'error');
      return;
    }
    if (phoneRaw && phone.length !== 10) {
      showToast('Please enter a valid 10-digit Indian phone number.', 'error');
      return;
    }

    if (id) {
      const idx = state.rooms.findIndex((r) => r.id === id);
      if (idx === -1) return;
      state.rooms[idx] = {
        ...state.rooms[idx],
        name,
        floor,
        baseRent,
        tenantName,
        phone,
        moveInDate: tenantName ? moveInDate : '',
        address
      };
      saveState();
      closeModal('roomModal');
      renderAll();
      showToast(`${name} updated.`, 'success');
    } else {
      state.rooms.push({
        id: generateId('room'),
        name,
        floor,
        baseRent,
        tenantName,
        phone,
        moveInDate: tenantName ? moveInDate : '',
        address,
        createdAt: new Date().toISOString()
      });
      saveState();
      closeModal('roomModal');
      renderAll();
      showToast(`${name} added.`, 'success');
    }
  }

  function deleteRoom(roomId) {
    const room = state.rooms.find((r) => r.id === roomId);
    if (!room) return;
    if (!confirm(`Delete "${room.name}" and all its monthly bill history? This cannot be undone.`)) {
      return;
    }
    state.rooms = state.rooms.filter((r) => r.id !== roomId);
    Object.keys(state.bills || {}).forEach((monthKey) => {
      if (state.bills[monthKey] && state.bills[monthKey][roomId]) {
        delete state.bills[monthKey][roomId];
        if (Object.keys(state.bills[monthKey]).length === 0) {
          delete state.bills[monthKey];
        }
      }
    });
    saveState();
    renderAll();
    showToast(`${room.name} deleted.`);
  }

  // ---------- Monthly Bill CRUD ----------

  function syncSplitPaymentUI() {
    const rentChecked = document.getElementById('billRentPaid').checked;
    const elecChecked = document.getElementById('billElecPaid').checked;

    document.getElementById('rentPayCard').classList.toggle('is-paid', rentChecked);
    document.getElementById('rentPayDetails').classList.toggle('hidden', !rentChecked);
    document.getElementById('billRentStatusBadge').textContent = rentChecked ? 'Paid' : 'Unpaid';
    if (rentChecked && !document.getElementById('billRentDate').value) {
      document.getElementById('billRentDate').value = getTodayISO();
    }

    document.getElementById('elecPayCard').classList.toggle('is-paid', elecChecked);
    document.getElementById('elecPayDetails').classList.toggle('hidden', !elecChecked);
    document.getElementById('billElecStatusBadge').textContent = elecChecked ? 'Paid' : 'Unpaid';
    if (elecChecked && !document.getElementById('billElecDate').value) {
      document.getElementById('billElecDate').value = getTodayISO();
    }

    updateBillPaymentTotals();
  }

  function updateBillPaymentTotals() {
    const baseRent = document.getElementById('billBaseRent').value;
    const unitRate = document.getElementById('billUnitRate').value;
    const prevReading = document.getElementById('billPrevReading').value;
    const currReadingRaw = document.getElementById('billCurrReading').value;
    const currReading = currReadingRaw === '' ? Number(prevReading || 0) : Number(currReadingRaw);

    const calc = calculateBillNumbers(baseRent, prevReading, currReading, unitRate);
    const elecAmt = currReadingRaw !== '' && calc.valid ? calc.elecBill : 0;
    const rentPaid = document.getElementById('billRentPaid').checked;
    const elecPaid = document.getElementById('billElecPaid').checked;

    const pay = computeBillPaymentState(calc.baseRent, elecAmt, rentPaid, '', '', elecPaid, '', '');
    document.getElementById('billRentPayAmt').textContent = formatINR(calc.baseRent);
    document.getElementById('billElecPayAmt').textContent = formatINR(elecAmt);
    document.getElementById('billPaidTotal').textContent = formatINR(pay.paidAmount);
    document.getElementById('billPendingTotal').textContent = formatINR(pay.pendingAmount);
  }

  function applyPaymentPreset(preset) {
    const today = getTodayISO();
    if (preset === 'unpaid') {
      document.getElementById('billRentPaid').checked = false;
      document.getElementById('billElecPaid').checked = false;
    } else if (preset === 'rent-only') {
      document.getElementById('billRentPaid').checked = true;
      if (!document.getElementById('billRentDate').value) document.getElementById('billRentDate').value = today;
      document.getElementById('billElecPaid').checked = false;
    } else if (preset === 'full') {
      document.getElementById('billRentPaid').checked = true;
      document.getElementById('billElecPaid').checked = true;
      if (!document.getElementById('billRentDate').value) document.getElementById('billRentDate').value = today;
      if (!document.getElementById('billElecDate').value) document.getElementById('billElecDate').value = today;
    }
    syncSplitPaymentUI();
  }

  function updateBillCalculationPreview() {
    const baseRent = document.getElementById('billBaseRent').value;
    const unitRate = document.getElementById('billUnitRate').value;
    const prevReading = document.getElementById('billPrevReading').value;
    const currReadingRaw = document.getElementById('billCurrReading').value;
    const currReading = currReadingRaw === '' ? Number(prevReading || 0) : Number(currReadingRaw);

    const calc = calculateBillNumbers(baseRent, prevReading, currReading, unitRate);
    const warning = document.getElementById('meterWarning');
    const hasInput = currReadingRaw !== '';

    warning.classList.toggle('hidden', !hasInput || calc.valid);

    document.getElementById('calcBaseRent').textContent = formatINR(calc.baseRent);
    document.getElementById('calcUnitsFormula').textContent =
      hasInput ? `(${formatNumber(calc.currReading)} - ${formatNumber(calc.prevReading)})` : '(enter current reading)';
    document.getElementById('calcUnits').textContent =
      hasInput && calc.valid ? `${formatNumber(calc.units)} units` : '—';
    document.getElementById('calcElecFormula').textContent =
      hasInput && calc.valid ? `(${formatNumber(calc.units)} × ${formatINR(calc.unitRate)})` : '';
    document.getElementById('calcElecBill').textContent =
      hasInput && calc.valid ? formatINR(calc.elecBill) : '₹0';
    document.getElementById('calcTotal').textContent = formatINR(calc.total);

    updateBillPaymentTotals();
  }

  function openBillModal(roomId, monthKey) {
    const room = state.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const existing = getBill(roomId, monthKey);
    const prevSaved = getLastSavedBillBefore(roomId, monthKey);

    document.getElementById('billForm').reset();
    document.getElementById('billRoomId').value = roomId;
    document.getElementById('billMonthKey').value = monthKey;
    document.getElementById('billModalTitle').textContent = existing
      ? `Edit Bill — ${room.name}`
      : `New Bill — ${room.name}`;
    document.getElementById('billModalSubtitle').textContent =
      `${formatMonthKey(monthKey)}${isOccupied(room) ? ` • ${room.tenantName}` : ''}`;

    const hintEl = document.getElementById('prevReadingHint');
    const deleteBtn = document.getElementById('deleteBillBtn');

    if (existing) {
      document.getElementById('billBaseRent').value = String(existing.baseRent);
      document.getElementById('billUnitRate').value = String(existing.unitRate);
      document.getElementById('billPrevReading').value = String(existing.prevReading);
      document.getElementById('billCurrReading').value = String(existing.currReading);
      document.getElementById('billRentPaid').checked = Boolean(existing.rentPaid);
      document.getElementById('billRentMode').value = existing.rentPaymentMode || 'UPI';
      document.getElementById('billRentDate').value = existing.rentPaymentDate || '';
      document.getElementById('billElecPaid').checked = Boolean(existing.elecPaid);
      document.getElementById('billElecMode').value = existing.elecPaymentMode || 'UPI';
      document.getElementById('billElecDate').value = existing.elecPaymentDate || '';
      hintEl.textContent = prevSaved
        ? `Previous month ended at ${formatNumber(prevSaved.bill.currReading)}`
        : 'Saved bill';
      deleteBtn.classList.remove('hidden');
    } else {
      document.getElementById('billBaseRent').value = String(room.baseRent);
      document.getElementById('billUnitRate').value = String(state.settings.electricityRate);
      if (prevSaved) {
        document.getElementById('billPrevReading').value = String(prevSaved.bill.currReading);
        hintEl.textContent = `Auto-filled from ${formatMonthKey(prevSaved.monthKey, true)}`;
      } else {
        document.getElementById('billPrevReading').value = '0';
        hintEl.textContent = 'First reading for this room';
      }
      document.getElementById('billCurrReading').value = '';
      document.getElementById('billRentPaid').checked = false;
      document.getElementById('billRentMode').value = 'UPI';
      document.getElementById('billRentDate').value = getTodayISO();
      document.getElementById('billElecPaid').checked = false;
      document.getElementById('billElecMode').value = 'UPI';
      document.getElementById('billElecDate').value = getTodayISO();
      deleteBtn.classList.add('hidden');
    }

    syncSplitPaymentUI();
    updateBillCalculationPreview();
    openModal('billModal');
    setTimeout(() => document.getElementById('billCurrReading').focus(), 80);
  }

  function handleBillSubmit(e) {
    e.preventDefault();
    const roomId = document.getElementById('billRoomId').value;
    const monthKey = document.getElementById('billMonthKey').value;
    const room = state.rooms.find((r) => r.id === roomId);
    if (!room) return;

    const baseRent = document.getElementById('billBaseRent').value;
    const unitRate = document.getElementById('billUnitRate').value;
    const prevReading = document.getElementById('billPrevReading').value;
    const currReading = document.getElementById('billCurrReading').value;

    const calc = calculateBillNumbers(baseRent, prevReading, currReading, unitRate);
    if (!calc.valid) {
      showToast('Current reading cannot be less than previous reading.', 'error');
      return;
    }

    const rentPaid = document.getElementById('billRentPaid').checked;
    const rentMode = document.getElementById('billRentMode').value;
    const rentDate = rentPaid ? (document.getElementById('billRentDate').value || getTodayISO()) : '';

    const elecPaid = document.getElementById('billElecPaid').checked;
    const elecMode = document.getElementById('billElecMode').value;
    const elecDate = elecPaid ? (document.getElementById('billElecDate').value || getTodayISO()) : '';

    const pay = computeBillPaymentState(calc.baseRent, calc.elecBill, rentPaid, rentMode, rentDate, elecPaid, elecMode, elecDate);

    if (!state.bills[monthKey]) state.bills[monthKey] = {};
    const existing = state.bills[monthKey][roomId];
    const tenantSnapshot = isOccupied(room)
      ? { name: room.tenantName.trim(), phone: room.phone || '', address: room.address || '' }
      : (existing?.tenantSnapshot || { name: '', phone: '', address: '' });

    state.bills[monthKey][roomId] = {
      baseRent: calc.baseRent,
      unitRate: calc.unitRate,
      prevReading: calc.prevReading,
      currReading: calc.currReading,
      units: calc.units,
      elecBill: calc.elecBill,
      total: calc.total,
      ...pay,
      tenantSnapshot,
      updatedAt: new Date().toISOString()
    };

    saveState();
    closeModal('billModal');
    renderAll();

    const statusLabel = pay.status === 'paid'
      ? 'Paid'
      : pay.status === 'partial'
        ? `Partial (Pending ${formatINR(pay.pendingAmount)})`
        : 'Unpaid';
    showToast(`Bill saved for ${room.name} — ${statusLabel}.`, 'success');
  }

  function deleteActiveBill() {
    const roomId = document.getElementById('billRoomId').value;
    const monthKey = document.getElementById('billMonthKey').value;
    const room = state.rooms.find((r) => r.id === roomId);
    if (!room || !getBill(roomId, monthKey)) return;

    if (!confirm(`Delete the ${formatMonthKey(monthKey)} bill for ${room.name}?`)) return;
    delete state.bills[monthKey][roomId];
    if (Object.keys(state.bills[monthKey]).length === 0) {
      delete state.bills[monthKey];
    }
    saveState();
    closeModal('billModal');
    renderAll();
    showToast(`Bill deleted for ${room.name}.`);
  }

  // ---------- Quick Pay / Unpaid ----------

  function updatePayModalDisplay() {
    const roomId = document.getElementById('payRoomId').value;
    const monthKey = document.getElementById('payMonthKey').value;
    const bill = getBill(roomId, monthKey);
    if (!bill) return;

    const scope = document.querySelector('input[name="payScope"]:checked')?.value || 'full';
    let amt = bill.pendingAmount;
    let hint = '';
    if (scope === 'rent') {
      amt = bill.baseRent;
      hint = bill.elecBill > 0 ? `Electricity (${formatINR(bill.elecBill)}) will stay Unpaid` : 'Marks full bill as Paid';
    } else if (scope === 'elec') {
      amt = bill.elecBill;
      hint = bill.rentPaid ? 'Clears remaining balance (Full Paid)' : `Room Rent (${formatINR(bill.baseRent)}) will stay Unpaid`;
    } else {
      amt = bill.pendingAmount;
      hint = 'Clears all remaining dues';
    }
    document.getElementById('payAmountDisplay').textContent = formatINR(amt);
    document.getElementById('payScopeHint').textContent = hint;
  }

  function openPayModal(roomId, monthKey) {
    const room = state.rooms.find((r) => r.id === roomId);
    const bill = getBill(roomId, monthKey);
    if (!room || !bill) return;

    const tenant = getEffectiveTenant(room, bill);
    const rentUnpaid = !bill.rentPaid && bill.baseRent > 0;
    const elecUnpaid = !bill.elecPaid && bill.elecBill > 0;

    document.getElementById('payRoomId').value = roomId;
    document.getElementById('payMonthKey').value = monthKey;
    document.getElementById('payModalTitle').textContent = bill.status === 'partial' ? 'Pay Remaining Bill' : 'Record Payment';
    document.getElementById('payModalSubtitle').textContent =
      `${room.name}${tenant.name ? ` • ${tenant.name}` : ''} • ${formatMonthKey(monthKey)}`;

    document.getElementById('scopeFullAmt').textContent = formatINR(bill.pendingAmount);
    document.getElementById('scopeRentAmt').textContent = formatINR(bill.baseRent);
    document.getElementById('scopeElecAmt').textContent = formatINR(bill.elecBill);

    const bothUnpaid = rentUnpaid && elecUnpaid;
    document.getElementById('scopeFullWrap').classList.toggle('hidden', !bothUnpaid);
    document.getElementById('scopeRentWrap').classList.toggle('hidden', !rentUnpaid);
    document.getElementById('scopeElecWrap').classList.toggle('hidden', !elecUnpaid);

    let defaultScope = 'full';
    if (!bothUnpaid) {
      defaultScope = rentUnpaid ? 'rent' : (elecUnpaid ? 'elec' : 'full');
    }
    const scopeRadio = document.querySelector(`input[name="payScope"][value="${defaultScope}"]`);
    if (scopeRadio) scopeRadio.checked = true;

    document.getElementById('payDate').value = getTodayISO();
    const upiRadio = document.querySelector('input[name="payMode"][value="UPI"]');
    if (upiRadio) upiRadio.checked = true;

    updatePayModalDisplay();
    openModal('payModal');
  }

  function handlePaySubmit(e) {
    e.preventDefault();
    const roomId = document.getElementById('payRoomId').value;
    const monthKey = document.getElementById('payMonthKey').value;
    const bill = getBill(roomId, monthKey);
    const room = state.rooms.find((r) => r.id === roomId);
    if (!bill || !room) return;

    const scope = document.querySelector('input[name="payScope"]:checked')?.value || 'full';
    const selectedMode = document.querySelector('input[name="payMode"]:checked')?.value || 'UPI';
    const paymentDate = document.getElementById('payDate').value || getTodayISO();

    let rentPaid = bill.rentPaid;
    let rentMode = bill.rentPaymentMode;
    let rentDate = bill.rentPaymentDate;
    let elecPaid = bill.elecPaid;
    let elecMode = bill.elecPaymentMode;
    let elecDate = bill.elecPaymentDate;

    if (scope === 'full') {
      if (!rentPaid) { rentPaid = true; rentMode = selectedMode; rentDate = paymentDate; }
      if (!elecPaid) { elecPaid = true; elecMode = selectedMode; elecDate = paymentDate; }
    } else if (scope === 'rent') {
      rentPaid = true; rentMode = selectedMode; rentDate = paymentDate;
    } else if (scope === 'elec') {
      elecPaid = true; elecMode = selectedMode; elecDate = paymentDate;
    }

    const pay = computeBillPaymentState(bill.baseRent, bill.elecBill, rentPaid, rentMode, rentDate, elecPaid, elecMode, elecDate);
    state.bills[monthKey][roomId] = {
      ...bill,
      ...pay,
      updatedAt: new Date().toISOString()
    };

    saveState();
    closeModal('payModal');
    renderAll();

    const toastMsg = pay.status === 'paid'
      ? `${room.name} fully Paid (${selectedMode}).`
      : scope === 'rent'
        ? `${room.name} Room Rent marked Paid (${selectedMode}). Light bill pending.`
        : `${room.name} Light Bill marked Paid (${selectedMode}). Room rent pending.`;
    showToast(toastMsg, 'success');
  }

  function markBillUnpaid(roomId, monthKey) {
    const bill = getBill(roomId, monthKey);
    const room = state.rooms.find((r) => r.id === roomId);
    if (!bill || !room) return;

    if (!confirm(`Mark both Room Rent and Electricity Bill as Unpaid for ${room.name} (${formatMonthKey(monthKey)})?`)) {
      return;
    }

    const pay = computeBillPaymentState(bill.baseRent, bill.elecBill, false, '', '', false, '', '');
    state.bills[monthKey][roomId] = {
      ...bill,
      ...pay,
      updatedAt: new Date().toISOString()
    };

    saveState();
    renderAll();
    showToast(`${room.name} marked as Unpaid.`);
  }

  // ---------- Settings & Backup ----------

  function handleSettingsSubmit(e) {
    e.preventDefault();
    const rate = round2(document.getElementById('settingElectricityRate').value);
    if (!Number.isFinite(rate) || rate < 0) {
      showToast('Please enter a valid electricity rate per unit.', 'error');
      return;
    }

    state.settings = {
      electricityRate: rate,
      messageLang: document.getElementById('settingMessageLang').value || 'hinglish',
      propertyName: document.getElementById('settingPropertyName').value.trim() || 'Home Residency',
      ownerName: document.getElementById('settingOwnerName').value.trim(),
      upiId: document.getElementById('settingUpiId').value.trim(),
      propertyAddress: document.getElementById('settingPropertyAddress').value.trim()
    };
    saveState();
    renderAll();
    showToast('Settings saved successfully.', 'success');
  }

  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportJsonBackup() {
    const payload = {
      app: 'RentMate',
      version: 1,
      exportedAt: new Date().toISOString(),
      ...state
    };
    downloadFile(
      JSON.stringify(payload, null, 2),
      `rentmate-backup-${getTodayISO()}.json`,
      'application/json'
    );
    showToast('JSON backup downloaded.', 'success');
  }

  function csvCell(val) {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function exportCsvReport() {
    const headers = [
      'Month', 'Room', 'Floor', 'Tenant Name', 'Phone',
      'Base Rent (INR)', 'Rent Status', 'Prev Reading', 'Curr Reading', 'Units',
      'Unit Rate (INR)', 'Electricity Bill (INR)', 'Electricity Status',
      'Total Payable (INR)', 'Paid Amount (INR)', 'Pending Amount (INR)',
      'Overall Status', 'Payment Mode', 'Payment Date'
    ];
    const rows = [headers.map(csvCell).join(',')];

    const monthKeys = Object.keys(state.bills || {}).sort().reverse();
    monthKeys.forEach((mKey) => {
      const monthBills = state.bills[mKey] || {};
      Object.keys(monthBills).forEach((roomId) => {
        const bill = normalizeBill(monthBills[roomId]);
        if (!bill) return;
        const room = state.rooms.find((r) => r.id === roomId) || { name: 'Deleted Room', floor: '' };
        const tenant = getEffectiveTenant(room, bill);
        const overall = bill.status === 'paid' ? 'Paid' : (bill.status === 'partial' ? 'Partial' : 'Unpaid');
        rows.push([
          formatMonthKey(mKey),
          room.name,
          room.floor || '',
          tenant.name || '',
          tenant.phone || '',
          bill.baseRent,
          bill.rentPaid ? 'Paid' : 'Unpaid',
          bill.prevReading,
          bill.currReading,
          bill.units,
          bill.unitRate,
          bill.elecBill,
          bill.elecBill <= 0 ? 'Nil' : (bill.elecPaid ? 'Paid' : 'Unpaid'),
          bill.total,
          bill.paidAmount,
          bill.pendingAmount,
          overall,
          bill.paymentMode || '',
          bill.paymentDate || ''
        ].map(csvCell).join(','));
      });
    });

    if (rows.length === 1) {
      showToast('No bills saved yet to export.', 'error');
      return;
    }

    // Add UTF-8 BOM for proper Excel compatibility
    downloadFile('\uFEFF' + rows.join('\r\n'), `rentmate-report-${getTodayISO()}.csv`, 'text/csv;charset=utf-8');
    showToast('CSV report downloaded.', 'success');
  }

  function handleImportJson(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.rooms)) {
          throw new Error('Invalid backup format.');
        }
        const normalized = normalizeState(parsed);
        const importedBills = Object.values(normalized.bills || {}).reduce(
          (acc, m) => acc + (m ? Object.keys(m).length : 0),
          0
        );
        if (!confirm(
          `Restore backup with ${normalized.rooms.length} rooms and ${importedBills} saved bills?\n\nThis will replace current data in this browser.`
        )) {
          return;
        }
        state = normalized;
        state.isDemoData = false;
        saveState();
        populateSettingsForm();
        renderAll();
        showToast('Backup restored successfully!', 'success');
      } catch {
        showToast('Could not read backup file. Please select a valid RentMate JSON file.', 'error');
      }
    };
    reader.readAsText(file);
  }

  // ---------- Event Bindings ----------

  function bindEvents() {
    // Navigation
    document.querySelectorAll('.nav-tab, .mobile-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    document.getElementById('headerRateBadge').addEventListener('click', () => {
      switchView('settings');
      setTimeout(() => document.getElementById('settingElectricityRate').focus(), 120);
    });

    document.getElementById('headerAddRoomBtn').addEventListener('click', () => openRoomModal());
    document.getElementById('addRoomBtnMain').addEventListener('click', () => openRoomModal());

    // Demo banner
    document.getElementById('clearDemoBtn').addEventListener('click', () => {
      if (!confirm('Clear sample rooms and bills to start fresh?')) return;
      state = createEmptyState();
      saveState();
      populateSettingsForm();
      renderAll();
      showToast('Sample data cleared. Add your first room!');
    });
    document.getElementById('dismissDemoBannerBtn').addEventListener('click', () => {
      state.demoBannerDismissed = true;
      saveState();
      renderHeaderAndBanner();
    });

    // Month / Year controls
    document.getElementById('prevMonthBtn').addEventListener('click', () => stepMonth(-1));
    document.getElementById('nextMonthBtn').addEventListener('click', () => stepMonth(1));
    document.getElementById('jumpTodayBtn').addEventListener('click', () => {
      ui.year = now.getFullYear();
      ui.month = now.getMonth();
      syncMonthYearUI();
      renderAll();
    });
    document.getElementById('monthSelect').addEventListener('change', (e) => {
      ui.month = Number(e.target.value);
      renderAll();
    });
    document.getElementById('yearSelect').addEventListener('change', (e) => {
      ui.year = Number(e.target.value);
      renderAll();
    });

    // Filters & Search
    document.querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        ui.filter = chip.dataset.filter;
        document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
        renderMonthlyCards(getMonthKey(ui.year, ui.month));
      });
    });

    document.getElementById('monthlySearchInput').addEventListener('input', (e) => {
      ui.search = e.target.value;
      renderMonthlyCards(getMonthKey(ui.year, ui.month));
    });

    // Delegated Card Actions
    document.querySelector('.main-content').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const roomId = btn.dataset.roomId;
      const monthKey = getMonthKey(ui.year, ui.month);

      switch (action) {
        case 'open-add-room':
          openRoomModal();
          break;
        case 'edit-room':
          openRoomModal(roomId);
          break;
        case 'delete-room':
          deleteRoom(roomId);
          break;
        case 'add-bill':
        case 'edit-bill':
          openBillModal(roomId, monthKey);
          break;
        case 'open-pay':
          openPayModal(roomId, monthKey);
          break;
        case 'mark-unpaid':
          markBillUnpaid(roomId, monthKey);
          break;
        case 'whatsapp':
          sendWhatsApp(roomId, monthKey);
          break;
        case 'receipt':
          openReceiptModal(roomId, monthKey);
          break;
        case 'history':
          openTenantHistoryModal(roomId);
          break;
      }
    });

    // Tenant History modal actions
    document.getElementById('tenantHistoryContent').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-history-action]');
      if (!btn) return;
      const action = btn.dataset.historyAction;
      const rId = btn.dataset.roomId;
      const mKey = btn.dataset.monthKey;
      if (action === 'pay') openPayModal(rId, mKey);
      else if (action === 'edit') openBillModal(rId, mKey);
      else if (action === 'receipt') openReceiptModal(rId, mKey);
      else if (action === 'whatsapp') sendWhatsApp(rId, mKey);
    });
    document.getElementById('historyEditRoomBtn').addEventListener('click', () => {
      if (ui.historyRoomId) openRoomModal(ui.historyRoomId);
    });
    document.getElementById('historyExportCsvBtn').addEventListener('click', () => {
      if (ui.historyRoomId) exportTenantCsv(ui.historyRoomId);
    });
    document.getElementById('historyWhatsAppBtn').addEventListener('click', () => {
      if (ui.historyRoomId) sendTenantSummaryWhatsApp(ui.historyRoomId);
    });
    document.getElementById('historyPrintBtn').addEventListener('click', printTenantStatement);

    // Room Form
    document.getElementById('roomForm').addEventListener('submit', handleRoomSubmit);
    document.getElementById('vacateTenantBtn').addEventListener('click', () => {
      if (!confirm('Clear tenant details to mark this room as Vacant?')) return;
      document.getElementById('tenantName').value = '';
      document.getElementById('tenantPhone').value = '';
      document.getElementById('tenantMoveInDate').value = '';
      document.getElementById('tenantAddress').value = '';
      showToast('Tenant fields cleared. Click Update Room to save.');
    });

    // Bill Form
    document.getElementById('billForm').addEventListener('submit', handleBillSubmit);
    ['billBaseRent', 'billUnitRate', 'billPrevReading', 'billCurrReading'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateBillCalculationPreview);
    });
    document.getElementById('billRentPaid').addEventListener('change', syncSplitPaymentUI);
    document.getElementById('billElecPaid').addEventListener('change', syncSplitPaymentUI);
    document.querySelectorAll('.preset-btn[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => applyPaymentPreset(btn.dataset.preset));
    });
    document.getElementById('deleteBillBtn').addEventListener('click', deleteActiveBill);

    // Quick Pay Form
    document.getElementById('payForm').addEventListener('submit', handlePaySubmit);
    document.querySelectorAll('input[name="payScope"]').forEach((radio) => {
      radio.addEventListener('change', updatePayModalDisplay);
    });

    // Receipt Print
    document.getElementById('printReceiptBtn').addEventListener('click', () => window.print());

    // Settings & Backup
    document.getElementById('settingsForm').addEventListener('submit', handleSettingsSubmit);
    document.getElementById('exportJsonBtn').addEventListener('click', exportJsonBackup);
    document.getElementById('exportCsvBtn').addEventListener('click', exportCsvReport);
    document.getElementById('importJsonInput').addEventListener('change', handleImportJson);
    document.getElementById('loadDemoBtn').addEventListener('click', () => {
      if (state.rooms.length > 0 && !confirm('Replace current data with sample rooms and bills?')) {
        return;
      }
      state = createDemoState();
      saveState();
      populateSettingsForm();
      renderAll();
      switchView('monthly');
      showToast('Sample data loaded.', 'success');
    });
    document.getElementById('clearAllDataBtn').addEventListener('click', () => {
      if (!confirm('Delete ALL rooms, tenants, and bills from this browser? Export a backup first if needed.')) {
        return;
      }
      state = createEmptyState();
      saveState();
      populateSettingsForm();
      renderAll();
      showToast('All data cleared.');
    });

    // Close modals via buttons, backdrop click, or Escape
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const openModals = [...document.querySelectorAll('.modal-backdrop:not(.hidden)')];
        if (!openModals.length) return;
        // Close topmost modal first (respecting z-index)
        openModals.sort((a, b) => (parseInt(getComputedStyle(b).zIndex, 10) || 0) - (parseInt(getComputedStyle(a).zIndex, 10) || 0));
        closeModal(openModals[0].id);
      }
    });
  }

  // ---------- PWA Service Worker & Install Prompt ----------

  let deferredInstallPrompt = null;

  function isStandaloneMode() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function updateInstallUI() {
    const headerBtn = document.getElementById('headerInstallBtn');
    const settingsBtn = document.getElementById('settingsInstallBtn');
    const statusText = document.getElementById('installStatusText');
    const instructions = document.getElementById('installInstructions');

    if (isStandaloneMode()) {
      headerBtn.classList.add('hidden');
      settingsBtn.classList.add('hidden');
      instructions.classList.add('hidden');
      statusText.textContent = 'RentMate is already installed on this device and ready for offline use.';
      return;
    }

    if (deferredInstallPrompt) {
      headerBtn.classList.remove('hidden');
      settingsBtn.classList.remove('hidden');
      statusText.textContent = 'Ready to install! Tap below to add RentMate to your home screen.';
    } else {
      headerBtn.classList.add('hidden');
      settingsBtn.classList.add('hidden');
      instructions.classList.remove('hidden');
    }
  }

  async function triggerInstallPrompt() {
    if (!deferredInstallPrompt) {
      switchView('settings');
      return;
    }
    deferredInstallPrompt.prompt();
    const result = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    updateInstallUI();
    if (result && result.outcome === 'accepted') {
      showToast('RentMate installed on your device!', 'success');
    }
  }

  function initPWA() {
    updateInstallUI();

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      updateInstallUI();
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      updateInstallUI();
      showToast('RentMate app installed successfully!', 'success');
    });

    document.getElementById('headerInstallBtn').addEventListener('click', triggerInstallPrompt);
    document.getElementById('settingsInstallBtn').addEventListener('click', triggerInstallPrompt);

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration skipped:', err);
      });
    }
  }

  // ---------- Init ----------

  initMonthYearSelects();
  populateSettingsForm();
  bindEvents();
  initPWA();
  renderAll();
})();
