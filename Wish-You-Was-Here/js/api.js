/**
 * api.js — Lapisan Akses Backend Supabase (Postgres + Auth + RPC)
 * Menghubungkan Wish You Wash Here ke Supabase menggunakan anon/publishable key + RLS.
 * Tanpa mock/dummy data hardcoded.
 */

const SUPABASE_URL = "https://tzzbffhcjgjhuuptyxsm.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_PYIZn_H6kBoDklMRp82hhg_xw6HMR6k";
const ADMIN_INTERNAL_DOMAIN = "staff.wywh.app";

const STORAGE_KEYS = {
  CUSTOMER_SESSION: "wywh_customer_session_v2",
  BIOMETRIC_PROFILE: "wywh_biometric_profile_v1",
  LEGACY_ORDERS: "wywh_orders_v1",
  LEGACY_SESSION: "wywh_session_v1"
};

const Api = {
  _client: null,

  _getClient() {
    if (this._client) return this._client;
    if (typeof window === "undefined" || !window.supabase || typeof window.supabase.createClient !== "function") {
      throw new Error("Library Supabase belum termuat. Periksa koneksi internet Anda lalu muat ulang halaman.");
    }
    this._client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    return this._client;
  },

  init() {
    // Bersihkan sisa penyimpanan lokal prototipe lama agar tidak mengganggu sesi baru
    try {
      localStorage.removeItem(STORAGE_KEYS.LEGACY_ORDERS);
      localStorage.removeItem(STORAGE_KEYS.LEGACY_SESSION);
    } catch {
      // Abaikan jika penyimpanan lokal dibatasi
    }
  },

  normalizePackage(row) {
    if (!row) return null;
    return {
      id: row.id,
      nama: row.nama,
      durasi_hari: Number(row.durasi_hari),
      durasiHari: Number(row.durasi_hari),
      tarif_kg: Number(row.tarif_kg),
      tarifKg: Number(row.tarif_kg),
      tarif_prefix: row.tarif_prefix || "",
      satuan: row.satuan || "kg",
      badge: row.badge || "",
      deskripsi: row.deskripsi || "",
      is_orderable: row.is_orderable !== false,
      sort_order: Number(row.sort_order || 0),
      is_active: row.is_active !== false
    };
  },

  normalizeOrder(row) {
    if (!row || !row.order_code) return null;
    return {
      uuid: row.id,
      id: row.order_code,
      order_code: row.order_code,
      nama: row.nama,
      no_telp: row.no_telp,
      package_id: row.package_id || null,
      paket: row.paket,
      durasi_hari: Number(row.durasi_hari || 3),
      tarif_per_kg: row.tarif_per_kg !== null && row.tarif_per_kg !== undefined ? Number(row.tarif_per_kg) : null,
      kategori: Array.isArray(row.kategori) ? row.kategori : [],
      catatan_khusus: row.catatan_khusus || "",
      status: row.status,
      dicatat_oleh: row.dicatat_oleh || "user",
      tanggal_pesan_raw: row.tanggal_pesan,
      tanggal_pesan: Logic.formatDateTime(row.tanggal_pesan),
      tanggal_diterima: row.tanggal_diterima ? Logic.formatDateTime(row.tanggal_diterima) : null,
      estimasi_selesai: row.estimasi_selesai
        ? Logic.formatDateTime(row.estimasi_selesai)
        : (row.status === "Batal" ? "-" : "Menunggu penyerahan cucian ke outlet"),
      tanggal_selesai: row.tanggal_selesai ? Logic.formatDateTime(row.tanggal_selesai) : null,
      tanggal_batal: row.tanggal_batal ? Logic.formatDateTime(row.tanggal_batal) : null,
      alasan_batal: row.alasan_batal || null,
      dibatalkan_oleh: row.dibatalkan_oleh || null
    };
  },

  // =========================================================================
  // KATALOG & PENGATURAN OUTLET (PUBLIK READ-ONLY)
  // =========================================================================
  async getPublicConfig() {
    const db = this._getClient();
    const [outletRes, packagesRes, categoriesRes] = await Promise.all([
      db.from("outlet_settings").select("*").eq("id", "default").maybeSingle(),
      db.from("service_packages").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
      db.from("laundry_categories").select("*").eq("is_active", true).order("sort_order", { ascending: true })
    ]);

    if (outletRes.error) throw new Error(outletRes.error.message);
    if (packagesRes.error) throw new Error(packagesRes.error.message);
    if (categoriesRes.error) throw new Error(categoriesRes.error.message);

    return {
      outlet: outletRes.data || null,
      packages: (packagesRes.data || []).map((p) => this.normalizePackage(p)),
      categories: categoriesRes.data || []
    };
  },

  // =========================================================================
  // MANAJEMEN SESI & AUTENTIKASI
  // =========================================================================
  getCustomerSession() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.CUSTOMER_SESSION));
      if (!parsed || parsed.role !== "user" || !parsed.nama || !parsed.no_telp) {
        return null;
      }
      return {
        role: "user",
        nama: String(parsed.nama),
        no_telp: Logic.normalizePhone(parsed.no_telp)
      };
    } catch {
      return null;
    }
  },

  setCustomerSession({ nama, no_telp }) {
    const clean = {
      role: "user",
      nama: String(nama || "").trim(),
      no_telp: Logic.normalizePhone(no_telp)
    };
    localStorage.setItem(STORAGE_KEYS.CUSTOMER_SESSION, JSON.stringify(clean));
    return clean;
  },

  clearCustomerSession() {
    localStorage.removeItem(STORAGE_KEYS.CUSTOMER_SESSION);
  },

  saveCustomerDeviceProfile({ nama, no_telp }) {
    try {
      const clean = {
        nama: String(nama || "").trim(),
        no_telp: Logic.normalizePhone(no_telp)
      };
      if (!clean.nama || !clean.no_telp) return null;
      localStorage.setItem(STORAGE_KEYS.BIOMETRIC_PROFILE, JSON.stringify(clean));
      return clean;
    } catch {
      return null;
    }
  },

  getCustomerDeviceProfile() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.BIOMETRIC_PROFILE));
      if (!parsed || !parsed.nama || !parsed.no_telp) return null;
      return {
        nama: String(parsed.nama).trim(),
        no_telp: Logic.normalizePhone(parsed.no_telp)
      };
    } catch {
      return null;
    }
  },

  async resolveSession() {
    const db = this._getClient();
    const { data: sessionData, error: sessionErr } = await db.auth.getSession();

    if (!sessionErr && sessionData && sessionData.session && sessionData.session.user) {
      const user = sessionData.session.user;
      const { data: profile, error: profErr } = await db
        .from("profiles")
        .select("username, full_name, role")
        .eq("id", user.id)
        .maybeSingle();

      if (!profErr && profile && profile.role === "admin") {
        return {
          role: "admin",
          id: user.id,
          nama: profile.full_name || "Petugas Outlet",
          username: profile.username || String(user.email || "").split("@")[0],
          email: user.email
        };
      }

      // Jika sesi Auth aktif tetapi bukan admin, keluarkan agar tidak menggantung
      await db.auth.signOut();
    }

    return this.getCustomerSession();
  },

  async loginAdmin(usernameInput, password) {
    const db = this._getClient();
    const rawUsername = String(usernameInput || "").trim();
    if (!rawUsername || !password) {
      throw new Error("Nama akun dan kata sandi wajib diisi.");
    }

    const email = rawUsername.includes("@")
      ? rawUsername.toLowerCase()
      : `${rawUsername.toLowerCase()}@${ADMIN_INTERNAL_DOMAIN}`;

    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error) {
      if (String(error.message || "").toLowerCase().includes("invalid login credentials")) {
        throw new Error("Nama akun atau kata sandi salah.");
      }
      throw new Error(error.message || "Gagal masuk ke portal petugas.");
    }

    const user = data && data.user;
    if (!user) {
      throw new Error("Sesi autentikasi tidak ditemukan.");
    }

    const { data: profile, error: profErr } = await db
      .from("profiles")
      .select("username, full_name, role")
      .eq("id", user.id)
      .maybeSingle();

    if (profErr) {
      await db.auth.signOut();
      throw new Error(profErr.message || "Gagal memverifikasi profil petugas.");
    }

    if (!profile || profile.role !== "admin") {
      await db.auth.signOut();
      throw new Error("Akun ini tidak memiliki hak akses petugas outlet.");
    }

    this.clearCustomerSession();
    return {
      role: "admin",
      id: user.id,
      nama: profile.full_name || "Petugas Outlet",
      username: profile.username || rawUsername,
      email: user.email
    };
  },

  async loginAdminWithGoogle() {
    const db = this._getClient();
    const { data, error } = await db.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: window.location.origin + window.location.pathname
      }
    });

    if (error) {
      const msg = String(error.message || "").toLowerCase();
      if (msg.includes("provider") || msg.includes("not enabled")) {
        throw new Error("Login Google belum diaktifkan di pengaturan Supabase outlet, gunakan nama akun dan kata sandi terlebih dahulu");
      }
      throw new Error(error.message || "Gagal menghubungkan ke akun Google, silakan coba lagi");
    }

    return data;
  },

  async logout() {
    this.clearCustomerSession();
    try {
      const db = this._getClient();
      await db.auth.signOut();
    } catch {
      // Abaikan jika memang tidak ada sesi Supabase Auth aktif
    }
  },

  onAuthStateChange(callback) {
    const db = this._getClient();
    return db.auth.onAuthStateChange(callback);
  },

  // =========================================================================
  // OPERASI PELANGGAN (POSTGRES RPC — TANPA PASSWORD)
  // =========================================================================
  async getCustomerOrders(phone) {
    const db = this._getClient();
    const norm = Logic.normalizePhone(phone);
    if (!norm) return [];

    const { data, error } = await db.rpc("get_customer_orders", {
      p_no_telp: norm
    });
    if (error) throw new Error(error.message);
    return (Array.isArray(data) ? data : []).map((row) => this.normalizeOrder(row)).filter(Boolean);
  },

  async getCustomerReceipt(orderCode, phone) {
    const db = this._getClient();
    const norm = Logic.normalizePhone(phone);
    if (!orderCode || !norm) return null;

    const { data, error } = await db.rpc("get_customer_receipt", {
      p_order_code: String(orderCode).trim(),
      p_no_telp: norm
    });
    if (error) throw new Error(error.message);
    if (!data || !data.id || !data.order_code) return null;
    return this.normalizeOrder(data);
  },

  async createCustomerOrder(formData) {
    const db = this._getClient();
    const { data, error } = await db.rpc("create_customer_order", {
      p_nama: String(formData.nama || "").trim(),
      p_no_telp: Logic.normalizePhone(formData.no_telp),
      p_paket: String(formData.paket || "").trim(),
      p_kategori: Array.isArray(formData.kategori) ? formData.kategori : [formData.kategori],
      p_catatan_khusus: String(formData.catatan_khusus || "").trim()
    });

    if (error) throw new Error(error.message);
    return this.normalizeOrder(data);
  },

  async cancelCustomerOrder(orderCode, phone, alasan) {
    const db = this._getClient();
    const { data, error } = await db.rpc("cancel_customer_order", {
      p_order_code: String(orderCode).trim(),
      p_no_telp: Logic.normalizePhone(phone),
      p_alasan: String(alasan || "").trim()
    });

    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true, order: this.normalizeOrder(data) };
  },

  // =========================================================================
  // OPERASI ADMIN / PETUGAS OUTLET (RLS + ADMIN RPC)
  // =========================================================================
  async getAdminActiveCount() {
    const db = this._getClient();
    const { count, error } = await db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .in("status", ["Dipesan", "Diterima", "Selesai"]);

    if (error) throw new Error(error.message);
    return Number(count || 0);
  },

  async getAdminActiveOrders() {
    const db = this._getClient();
    const { data, error } = await db
      .from("orders")
      .select("*")
      .in("status", ["Dipesan", "Diterima", "Selesai"]);

    if (error) throw new Error(error.message);
    const normalized = (data || []).map((row) => this.normalizeOrder(row)).filter(Boolean);
    return Logic.sortActiveOrders(normalized);
  },

  async getAdminHistoryOrders() {
    const db = this._getClient();
    const { data, error } = await db
      .from("orders")
      .select("*")
      .in("status", ["Sudah Diambil", "Batal"])
      .order("tanggal_pesan", { ascending: false });

    if (error) throw new Error(error.message);
    const all = (data || []).map((row) => this.normalizeOrder(row)).filter(Boolean);
    return {
      completed: all.filter((o) => o.status === "Sudah Diambil"),
      cancelled: all.filter((o) => o.status === "Batal")
    };
  },

  async getAdminOrderByCode(orderCode) {
    const db = this._getClient();
    const { data, error } = await db
      .from("orders")
      .select("*")
      .eq("order_code", String(orderCode).trim())
      .maybeSingle();

    if (error) throw new Error(error.message);
    return this.normalizeOrder(data);
  },

  async createAdminWalkInOrder(formData, packages = []) {
    const db = this._getClient();
    const matchedPkg = Logic.getPaketInfo(formData.paket, packages);
    const durasiHari = Logic.getDurasiHari(formData.paket, packages);
    const tarifKg = matchedPkg ? Number(matchedPkg.tarif_kg ?? matchedPkg.tarifKg) : null;

    const payload = {
      nama: String(formData.nama || "").trim().slice(0, Logic.BATAS.nama),
      no_telp: Logic.normalizePhone(formData.no_telp),
      package_id: matchedPkg ? matchedPkg.id : null,
      paket: String(formData.paket || "").trim(),
      durasi_hari: durasiHari,
      tarif_per_kg: tarifKg,
      kategori: Array.isArray(formData.kategori) ? formData.kategori : [formData.kategori],
      catatan_khusus: String(formData.catatan_khusus || "").trim().slice(0, Logic.BATAS.catatan),
      status: "Diterima",
      dicatat_oleh: "admin"
    };

    const { data, error } = await db.from("orders").insert(payload).select("*").single();
    if (error) throw new Error(error.message);
    return this.normalizeOrder(data);
  },

  async updateAdminOrderStatus(orderCode, targetStatus) {
    const db = this._getClient();
    const { data, error } = await db.rpc("admin_update_order_status", {
      p_order_code: String(orderCode).trim(),
      p_target_status: targetStatus
    });

    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true, order: this.normalizeOrder(data) };
  },

  async cancelAdminOrder(orderCode, alasan) {
    const db = this._getClient();
    const { data, error } = await db.rpc("admin_cancel_order", {
      p_order_code: String(orderCode).trim(),
      p_alasan: String(alasan || "").trim()
    });

    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true, order: this.normalizeOrder(data) };
  },

  // =========================================================================
  // PENCARIAN & FILTER SISI TABEL ADMIN
  // =========================================================================
  searchAndFilter(orderList, { query = "", status = "ALL", paket = "ALL" }) {
    const q = (query || "").trim().toLowerCase();
    return orderList.filter((o) => {
      const matchQuery = !q ||
        String(o.nama || "").toLowerCase().includes(q) ||
        String(o.no_telp || "").includes(q) ||
        String(o.id || "").toLowerCase().includes(q);

      const matchStatus = status === "ALL" || o.status === status;
      const matchPaket = paket === "ALL" || o.paket === paket;

      return matchQuery && matchStatus && matchPaket;
    });
  }
};
