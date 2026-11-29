/**
 * logic.js — Aturan Bisnis & Utilitas Validasi
 * Fungsi murni untuk normalisasi nomor telepon, transisi status,
 * kalkulasi estimasi waktu, dan validasi form sesuai PRD.
 */

const Logic = {
  // Batas panjang field agar data tidak membengkak dan tampilan tidak rusak
  BATAS: {
    nama: 40,
    no_telp: 15,
    catatan: 200
  },

  // Menunda eksekusi sampai jeda berlalu.
  // .flush() menjalankan paksa, .cancel() membatalkan antrean.
  debounce(fn, jeda = 300) {
    let timer = null;
    let argsTerakhir = [];
    let konteksTerakhir = null;

    const debounced = function (...args) {
      argsTerakhir = args;
      konteksTerakhir = this;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn.apply(konteksTerakhir, argsTerakhir);
      }, jeda);
    };

    debounced.flush = function () {
      if (timer === null) return;
      clearTimeout(timer);
      timer = null;
      fn.apply(konteksTerakhir, argsTerakhir);
    };

    debounced.cancel = function () {
      clearTimeout(timer);
      timer = null;
    };

    return debounced;
  },

  // Standarisasi nomor telepon Indonesia ke awalan 08
  normalizePhone(phone) {
    if (!phone) return "";
    let clean = String(phone).replace(/[^0-9+]/g, "").trim();
    if (clean.startsWith("+62")) {
      clean = "0" + clean.slice(3);
    } else if (clean.startsWith("62")) {
      clean = "0" + clean.slice(2);
    }
    return clean;
  },

  // Konversi nomor 08xx ke format internasional 628xx untuk tautan wa.me
  toWhatsAppNumber(phone) {
    const clean = this.normalizePhone(phone);
    if (clean.startsWith("0")) {
      return "62" + clean.slice(1);
    }
    return clean;
  },

  createWhatsAppLink(phone, message) {
    const waNumber = this.toWhatsAppNumber(phone);
    const encoded = encodeURIComponent(message || "Halo dari Wish You Wash Here.");
    return `https://wa.me/${waNumber}?text=${encoded}`;
  },

  formatRupiah(amount) {
    return "Rp " + Number(amount).toLocaleString("id-ID");
  },

  // Escape entitas HTML agar data pengguna aman dirender lewat innerHTML/template literal
  escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case "&": return "&amp;";
        case "<": return "&lt;";
        case ">": return "&gt;";
        case '"': return "&quot;";
        default: return "&#39;";
      }
    });
  },

  // Sanitasi ID untuk disisipkan ke atribut HTML maupun argumen JS inline
  safeId(value) {
    return String(value === null || value === undefined ? "" : value).replace(/[^A-Za-z0-9_-]/g, "");
  },

  // Format tanggal/ISO timestamp ke "DD-MM-YYYY HH:mm WIB" (zona waktu Asia/Jakarta)
  formatDateTime(input = new Date()) {
    if (input === null || input === undefined || input === "") return "";
    if (typeof input === "string" && /^\d{2}-\d{2}-\d{4}/.test(input.trim())) {
      return input.trim();
    }

    const date = input instanceof Date ? input : new Date(input);
    if (isNaN(date.getTime())) {
      return String(input);
    }

    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
      }).formatToParts(date);

      const map = {};
      parts.forEach((p) => {
        map[p.type] = p.value;
      });
      return `${map.day}-${map.month}-${map.year} ${map.hour}:${map.minute} WIB`;
    } catch {
      const pad = (n) => String(n).padStart(2, "0");
      return `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())} WIB`;
    }
  },

  calculateEstimate(durasiHari) {
    const target = new Date();
    target.setDate(target.getDate() + Number(durasiHari));
    return this.formatDateTime(target);
  },

  // Aturan transisi status sesuai siklus PRD §3.3
  getNextStatus(currentStatus) {
    switch (currentStatus) {
      case "Dipesan":
        return "Diterima";
      case "Diterima":
        return "Selesai";
      case "Selesai":
        return "Sudah Diambil";
      default:
        return null;
    }
  },

  // Peta transisi status yang sah (PRD §3.3). Pembatalan lewat Api.cancelOrder agar alasan & pelakunya tercatat.
  ALLOWED_TRANSITIONS: {
    "Dipesan": ["Diterima"],
    "Diterima": ["Selesai"],
    "Selesai": ["Sudah Diambil"],
    "Sudah Diambil": [],
    "Batal": []
  },

  canTransition(fromStatus, toStatus) {
    const allowed = this.ALLOWED_TRANSITIONS[fromStatus];
    return Array.isArray(allowed) && allowed.includes(toStatus);
  },

  // Hak pembatalan pelanggan: hanya pada status Dipesan (PRD §3.4 & FR-23)
  canUserCancel(order) {
    return order && order.status === "Dipesan";
  },

  // Hak pembatalan admin: hanya pada status Dipesan atau Diterima (PRD §3.4 & FR-25)
  canAdminCancel(order) {
    return order && (order.status === "Dipesan" || order.status === "Diterima");
  },

  validateCustomerLogin(nama, noTelp) {
    const cleanNama = (nama || "").trim();
    const cleanPhone = this.normalizePhone(noTelp);
    if (cleanNama.length < 2) {
      return { valid: false, error: "Nama pelanggan wajib diisi minimal 2 karakter." };
    }
    if (cleanNama.length > this.BATAS.nama) {
      return { valid: false, error: `Nama pelanggan maksimal ${this.BATAS.nama} karakter.` };
    }
    if (cleanPhone.length < 9 || cleanPhone.length > this.BATAS.no_telp) {
      return { valid: false, error: `Nomor telepon tidak valid (9–${this.BATAS.no_telp} digit angka).` };
    }
    return { valid: true, nama: cleanNama, no_telp: cleanPhone };
  },

  validateOrder(formData) {
    const userCheck = this.validateCustomerLogin(formData.nama, formData.no_telp);
    if (!userCheck.valid) return userCheck;

    if (!formData.paket) {
      return { valid: false, error: "Silakan pilih salah satu paket lama cuci." };
    }
    if (!formData.kategori || formData.kategori.length === 0) {
      return { valid: false, error: "Silakan pilih minimal satu kategori cucian." };
    }

    return { valid: true };
  },

  validateAdminCancel(alasan) {
    const trimmed = (alasan || "").trim();
    if (trimmed.length < 5) {
      return { valid: false, error: "Alasan pembatalan oleh admin wajib diisi minimal 5 karakter." };
    }
    return { valid: true, alasan: trimmed };
  },

  getPaketInfo(paketNama, paketList = []) {
    if (!paketNama || !Array.isArray(paketList) || paketList.length === 0) return null;
    const target = paketNama.toLowerCase();
    return paketList.find((p) => {
      if (!p || !p.nama) return false;
      const candidate = p.nama.toLowerCase();
      return candidate === target || target.includes(candidate);
    }) || null;
  },

  getPaketTarifText(paketNama, paketList = []) {
    if (!paketNama) return "";
    const info = this.getPaketInfo(paketNama, paketList);
    if (info) {
      const tarif = info.tarif_kg ?? info.tarifKg ?? 0;
      const satuan = info.satuan || "kg";
      return `Tarif: ${info.tarif_prefix ? info.tarif_prefix : ""}${this.formatRupiah(tarif)} / ${satuan}`;
    }
    if (paketNama.toLowerCase().includes("khusus") || paketNama.toLowerCase().includes("satuan")) {
      return "Tarif: Mulai Rp 15.000 / item";
    }
    return "";
  },

  // Durasi pengerjaan (hari) dari data paket, bukan dari pencocokan teks nama paket
  getDurasiHari(paketNama, paketList = []) {
    const info = this.getPaketInfo(paketNama, paketList);
    const durasi = info ? Number(info.durasi_hari ?? info.durasiHari) : 0;
    if (durasi > 0) {
      return durasi;
    }

    // Fallback untuk nama paket lama/kustom yang tidak ada di daftar layanan
    const nama = String(paketNama || "");
    if (nama.includes("Express") || nama.includes("24 Jam")) return 1;
    if (nama.includes("5 Hari")) return 5;
    return 3;
  },

  // Parser timestamp ISO atau string "DD-MM-YYYY HH:mm WIB" ke millisecond timestamp
  parseDateTime(str) {
    if (!str) return 0;
    if (typeof str === "number") return str;
    const match = String(str).match(/^(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
    if (match) {
      const [, d, m, y, h = "00", min = "00"] = match;
      return new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min)).getTime();
    }
    const ms = Date.parse(String(str));
    return isNaN(ms) ? 0 : ms;
  },

  // Logika penyortiran antrean aktif:
  // 1. Semua status 'Diterima' diprioritaskan paling atas (sedang diproses outlet)
  // 2. Setelah itu FIFO: tanggal & jam pesan paling lama / duluan di atas
  sortActiveOrders(orderList) {
    const isReceived = (status) => (status === "Diterima" ? 0 : 1);

    return [...orderList].sort((a, b) => {
      const groupA = isReceived(a.status);
      const groupB = isReceived(b.status);

      if (groupA !== groupB) {
        return groupA - groupB;
      }

      const timeA = this.parseDateTime(a.tanggal_pesan_raw || a.tanggal_pesan);
      const timeB = this.parseDateTime(b.tanggal_pesan_raw || b.tanggal_pesan);
      if (timeA !== timeB) {
        return timeA - timeB;
      }

      return String(a.order_code || a.id).localeCompare(String(b.order_code || b.id));
    });
  }
};
