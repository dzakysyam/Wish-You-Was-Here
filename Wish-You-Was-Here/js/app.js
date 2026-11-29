/**
 * app.js | Pengontrol Tampilan, Hash Router, dan Integrasi Supabase
 * Mengelola perutean hash (#/...), pemisahan hak akses (non-login, pelanggan, admin),
 * pemuatan data asinkron (loading/empty/error states), etalase 3D interaktif,
 * papan pricelist dinamis, dan tombol WhatsApp mengapung
 */

// Alias pendek untuk escaping data pengguna pada render template literal
const esc = (value) => Logic.escapeHtml(value);
const sid = (value) => Logic.safeId(value);
const statusClass = (status) => Logic.safeId(String(status || "").toLowerCase().replace(/\s+/g, ""));

const App = {
  currentScreen: "home",
  activeHistoryTab: "selesai",
  selectedOrderId: null,
  selectedReceiptOrder: null,
  pendingRedirect: null,
  pendingOrder: null,
  loginPrompt: null,
  isProcessing: false,
  pageSize: 10,
  activePage: 1,
  historyPage: 1,
  _routeSeq: 0,

  session: null,
  sessionReady: false,

  // Data master dari Supabase (tanpa mock data)
  outletInfo: null,
  paketLayanan: [],
  kategoriCucian: [],
  catalogLoading: true,
  catalogError: null,

  // Data layar dinamis dari Supabase
  customerOrders: [],
  adminActiveOrders: [],
  adminCompletedHistory: [],
  adminCancelledHistory: [],
  adminActiveCount: 0,
  viewLoading: false,
  viewError: null,

  activeFilter: {
    query: "",
    status: "ALL",
    paket: "ALL"
  },

  async init() {
    Api.init();
    this.bindGlobalEvents();
    this.refreshFilteredTablesDebounced = Logic.debounce(() => this.refreshFilteredTables(), 300);

    // Tampilkan kerangka loading awal selagi memuat sesi & katalog dari Supabase
    this.render();

    try {
      await Promise.all([
        this.refreshSessionState(),
        this.loadCatalog({ renderAfter: false })
      ]);
      this.sessionReady = true;

      try {
        Api.onAuthStateChange((event) => {
          if (event === "SIGNED_OUT") {
            this.session = Api.getCustomerSession();
            if (this.currentScreen.startsWith("admin-")) {
              this.navigateTo("home");
            } else {
              this.render();
            }
          }
        });
      } catch {
        // Abaikan jika listener auth gagal dipasang
      }
    } catch (err) {
      this.sessionReady = true;
      this.catalogError = err && err.message ? err.message : "Gagal menghubungkan ke Supabase.";
    }

    await this.handleRoute();
  },

  async refreshSessionState() {
    this.session = await Api.resolveSession();
    if (this.session && this.session.role === "admin") {
      try {
        this.adminActiveCount = await Api.getAdminActiveCount();
      } catch {
        this.adminActiveCount = 0;
      }
    } else {
      this.adminActiveCount = 0;
    }
  },

  async loadCatalog({ renderAfter = true } = {}) {
    this.catalogLoading = true;
    this.catalogError = null;
    if (renderAfter) this.render();

    try {
      const cfg = await Api.getPublicConfig();
      this.outletInfo = cfg.outlet;
      this.paketLayanan = cfg.packages;
      this.kategoriCucian = cfg.categories;
    } catch (err) {
      this.catalogError = err && err.message ? err.message : "Gagal memuat layanan dari Supabase.";
    } finally {
      this.catalogLoading = false;
      if (renderAfter) this.render();
    }
  },

  // =========================================================================
  // HASH ROUTER (#/...)
  // =========================================================================
  parseHash() {
    const raw = location.hash ? location.hash.slice(1) : "/";
    const path = raw.startsWith("/") ? raw : "/" + raw;
    const parts = path.split("/").filter(Boolean);

    if (parts.length === 0) return { screen: "home", orderId: null };
    if (parts[0] === "login" && parts[1] === "admin") return { screen: "login-admin", orderId: null };
    if (parts[0] === "login") return { screen: "login", orderId: null };
    if (parts[0] === "order") return { screen: "order", orderId: null };
    if (parts[0] === "my-orders") return { screen: "my-orders", orderId: null };
    if (parts[0] === "nota" && parts[1]) return { screen: "nota", orderId: decodeURIComponent(parts[1]) };
    if (parts[0] === "admin" && parts[1] === "active") return { screen: "admin-active", orderId: null };
    if (parts[0] === "admin" && parts[1] === "history") return { screen: "admin-history", orderId: null };
    if (parts[0] === "admin" && parts[1] === "walkin") return { screen: "admin-walkin", orderId: null };

    return { screen: "not-found", orderId: null };
  },

  buildHash(screen, orderId = null) {
    switch (screen) {
      case "home": return "#/";
      case "login": return "#/login";
      case "login-admin": return "#/login/admin";
      case "order": return "#/order";
      case "my-orders": return "#/my-orders";
      case "nota": return orderId ? `#/nota/${encodeURIComponent(orderId)}` : "#/my-orders";
      case "admin-active": return "#/admin/active";
      case "admin-history": return "#/admin/history";
      case "admin-walkin": return "#/admin/walkin";
      default: return "#/";
    }
  },

  navigateTo(screen, orderId = null) {
    const targetHash = this.buildHash(screen, orderId);
    if (location.hash !== targetHash) {
      location.hash = targetHash;
      return;
    }
    this.handleRoute();
  },

  async handleRoute() {
    const routeSeq = ++this._routeSeq;
    const { screen, orderId } = this.parseHash();

    if (!this.sessionReady) {
      this.currentScreen = screen;
      this.render();
      return;
    }

    try {
      await this.refreshSessionState();
    } catch (err) {
      this.viewError = err && err.message ? err.message : "Gagal memeriksa sesi.";
    }
    if (routeSeq !== this._routeSeq) return;

    const session = this.session;

    // Pelanggan wajib masuk dulu sebelum buka formulir / pesanan / nota
    if (!session && (screen === "order" || screen === "my-orders" || screen === "nota")) {
      this.pendingRedirect = { screen, orderId };
      this.loginPrompt = screen === "order"
        ? "Masuk dengan nama dan nomor telepon untuk mulai membuat pesanan"
        : "Masuk dengan nama dan nomor telepon untuk melihat nota digital Anda";
      this.navigateTo("login");
      return;
    }

    // Jika pelanggan sudah login, jangan tampilkan layar login lagi
    if (session && session.role === "user" && (screen === "login" || screen === "login-admin")) {
      if (location.hash !== "#/my-orders") {
        location.hash = "#/my-orders";
        return;
      }
    }

    // Admin terisolasi pada modul operasional (PRD)
    if (session && session.role === "admin" && ["home", "order", "my-orders", "nota", "login", "login-admin", "not-found"].includes(screen)) {
      if (location.hash !== "#/admin/active") {
        location.hash = "#/admin/active";
        return;
      }
    }

    const layarSebelumnya = this.currentScreen;
    if (screen !== layarSebelumnya && (screen === "admin-active" || screen === "admin-history")) {
      this.activeFilter = { query: "", status: "ALL", paket: "ALL" };
      this.activePage = 1;
      this.historyPage = 1;
      if (this.refreshFilteredTablesDebounced) {
        this.refreshFilteredTablesDebounced.cancel();
      }
    }

    this.currentScreen = screen;
    this.selectedOrderId = (screen === "nota" && orderId) ? orderId : null;
    this.selectedReceiptOrder = null;
    this.viewError = null;

    await this.loadScreenData(routeSeq);
    if (routeSeq !== this._routeSeq) return;

    window.scrollTo({ top: 0, behavior: "smooth" });
  },

  async loadScreenData(routeSeq = this._routeSeq) {
    const session = this.session;
    this.viewError = null;

    if (this.currentScreen === "my-orders") {
      if (!session || session.role !== "user") {
        this.render();
        return;
      }
      this.viewLoading = true;
      this.render();
      try {
        const orders = await Api.getCustomerOrders(session.no_telp);
        if (routeSeq !== this._routeSeq) return;
        this.customerOrders = orders;
      } catch (err) {
        if (routeSeq !== this._routeSeq) return;
        this.viewError = err && err.message ? err.message : "Gagal memuat daftar pesanan.";
      } finally {
        if (routeSeq === this._routeSeq) {
          this.viewLoading = false;
          this.render();
        }
      }
      return;
    }

    if (this.currentScreen === "nota") {
      if (!session || session.role !== "user") {
        this.render();
        return;
      }
      if (!this.selectedOrderId) {
        this.navigateTo("my-orders");
        return;
      }
      this.viewLoading = true;
      this.render();
      try {
        const order = await Api.getCustomerReceipt(this.selectedOrderId, session.no_telp);
        if (routeSeq !== this._routeSeq) return;
        if (!order) {
          this.selectedOrderId = null;
          this.selectedReceiptOrder = null;
          this.viewLoading = false;
          this.showToast("Nota pesanan tidak ditemukan atau bukan milik akun Anda", "error");
          this.navigateTo("my-orders");
          return;
        }
        this.selectedReceiptOrder = order;
      } catch (err) {
        if (routeSeq !== this._routeSeq) return;
        this.viewError = err && err.message ? err.message : "Gagal memuat nota digital.";
      } finally {
        if (routeSeq === this._routeSeq) {
          this.viewLoading = false;
          this.render();
        }
      }
      return;
    }

    if (this.currentScreen === "admin-active") {
      if (!session || session.role !== "admin") {
        this.render();
        return;
      }
      this.viewLoading = true;
      this.render();
      try {
        const activeOrders = await Api.getAdminActiveOrders();
        if (routeSeq !== this._routeSeq) return;
        this.adminActiveOrders = activeOrders;
        this.adminActiveCount = activeOrders.length;
      } catch (err) {
        if (routeSeq !== this._routeSeq) return;
        this.viewError = err && err.message ? err.message : "Gagal memuat pesanan aktif.";
      } finally {
        if (routeSeq === this._routeSeq) {
          this.viewLoading = false;
          this.render();
        }
      }
      return;
    }

    if (this.currentScreen === "admin-history") {
      if (!session || session.role !== "admin") {
        this.render();
        return;
      }
      this.viewLoading = true;
      this.render();
      try {
        const [history, activeCount] = await Promise.all([
          Api.getAdminHistoryOrders(),
          Api.getAdminActiveCount()
        ]);
        if (routeSeq !== this._routeSeq) return;
        this.adminCompletedHistory = history.completed;
        this.adminCancelledHistory = history.cancelled;
        this.adminActiveCount = activeCount;
      } catch (err) {
        if (routeSeq !== this._routeSeq) return;
        this.viewError = err && err.message ? err.message : "Gagal memuat riwayat pesanan.";
      } finally {
        if (routeSeq === this._routeSeq) {
          this.viewLoading = false;
          this.render();
        }
      }
      return;
    }

    this.viewLoading = false;
    this.render();
  },

  bindGlobalEvents() {
    window.addEventListener("hashchange", () => {
      this.handleRoute();
    });

    document.addEventListener("click", (e) => {
      const navBtn = e.target.closest("[data-nav]");
      if (navBtn) {
        e.preventDefault();
        const targetScreen = navBtn.getAttribute("data-nav");
        const orderId = navBtn.getAttribute("data-order-id");
        this.navigateTo(targetScreen, orderId);
        return;
      }

      if (e.target.id === "modal-layer") {
        this.closeModal();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.closeModal();
      }
    });

    // Sinkronisasi sesi pelanggan lintas tab
    window.addEventListener("storage", (e) => {
      if (e.key !== STORAGE_KEYS.CUSTOMER_SESSION && e.key !== null) return;
      if (this.session && this.session.role === "admin") return;
      this.handleRoute();
    });
  },

  showToast(message, type = "info") {
    const toastArea = document.getElementById("toast-area");
    if (!toastArea) return;

    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    toastArea.innerHTML = "";

    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.setAttribute("role", "alert");
    toast.textContent = message;

    toastArea.appendChild(toast);
    this._toastTimer = setTimeout(() => {
      toast.style.opacity = "0";
      setTimeout(() => toast.remove(), 200);
    }, 3200);
  },

  openModal(title, bodyHtml, footerHtml, options = {}) {
    const layer = document.getElementById("modal-layer");
    const box = document.getElementById("modal-box");
    if (!layer || !box) return;

    box.className = options.wide ? "modal modal-wide" : "modal";
    box.innerHTML = `
      <div class="modal-header">
        <span id="modal-title">${title}</span>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-footer">${footerHtml}</div>
    `;
    layer.hidden = false;

    if (typeof window !== "undefined" && window.lucide) {
      window.lucide.createIcons();
    }
  },

  closeModal() {
    const layer = document.getElementById("modal-layer");
    if (layer) {
      layer.hidden = true;
      const box = document.getElementById("modal-box");
      if (box) box.innerHTML = "";
    }
  },

  getOutletField(key, fallback = "") {
    if (this.outletInfo && this.outletInfo[key]) {
      return this.outletInfo[key];
    }
    return fallback;
  },

  renderLoadingBox(message = "Memuat data dari server") {
    return `
      <div style="background: #ffffff; border: 1px solid var(--color-border); box-shadow: var(--shadow-sm); padding: 2.25rem; text-align: center; color: var(--color-text-secondary); border-radius: var(--radius-xs);">
        <div style="font-weight: 700; color: var(--color-primary); margin-bottom: 0.375rem;">${esc(message)}</div>
        <div style="font-size: var(--font-size-caption);">Mohon tunggu sebentar</div>
      </div>
    `;
  },

  renderErrorBox(message, retryAction = "App.handleManualRefresh()") {
    return `
      <div style="background: var(--color-error-subtle); border: 1px solid #f5c2c7; padding: 1.5rem; text-align: center; color: var(--color-error-text); border-radius: var(--radius-xs);">
        <strong style="display: block; margin-bottom: 0.375rem;">Gagal Memuat Data</strong>
        <p style="font-size: var(--font-size-sm); margin-bottom: 1rem;">${esc(message)}</p>
        <button type="button" class="btn btn-secondary btn-sm" onclick="${retryAction}">Coba Lagi</button>
      </div>
    `;
  },

  render() {
    const container = document.getElementById("screen");
    if (!container) return;

    if (typeof Animations !== "undefined") {
      Animations.cleanup();
    }
    if (typeof Login3D !== "undefined") {
      Login3D.cleanup();
    }

    const fokusTersimpan = this.simpanFokus();
    const session = this.session;
    const isHomeFull = this.sessionReady && this.currentScreen === "home";

    container.innerHTML = `
      <div class="site-wrapper">
        ${this.renderTopCyanBar(session)}
        ${this.renderMetallicNavBar(session)}

        <main class="main-content-area ${isHomeFull ? "is-home-bleed" : ""}" id="main-area">
          ${!this.sessionReady
            ? `<div class="container">${this.renderLoadingBox("Menghubungkan ke server")}</div>`
            : isHomeFull
              ? this.renderScreenContent(session)
              : `<div class="container">${this.renderScreenContent(session)}</div>`}
        </main>

        ${this.renderOperationalFooter()}
        <footer class="site-bottom-copyright">
          <div class="container">
            &copy; 2026 ${esc(this.getOutletField("nama", "Wish You Wash Here"))} &bull; ${esc(this.getOutletField("tagline", "Layanan Laundry Kiloan Mandiri"))}
          </div>
        </footer>

        <!-- Tombol WhatsApp Mengapung di Kanan Bawah -->
        <button class="floating-wa-btn" onclick="App.showWhatsAppHelpModal()" aria-label="Bantuan WhatsApp">
          <i data-lucide="message-circle" class="floating-wa-icon"></i>
          <span class="floating-wa-text">WhatsApp</span>
        </button>
      </div>
    `;

    if (typeof window !== "undefined" && window.lucide) {
      window.lucide.createIcons();
    }

    this.pulihkanFokus(fokusTersimpan);

    if (this.sessionReady && typeof Animations !== "undefined") {
      Animations.mount(this.currentScreen);
    }
    if (this.sessionReady && (this.currentScreen === "login" || this.currentScreen === "login-admin") && typeof Login3D !== "undefined") {
      Login3D.mount(this.currentScreen === "login-admin" ? "admin" : "customer");
    }
  },

  simpanFokus() {
    const el = document.activeElement;
    if (!el || el === document.body) return null;

    const tag = String(el.tagName || "").toUpperCase();
    if (!["INPUT", "SELECT", "TEXTAREA"].includes(tag)) return null;
    if (!el.id) return null;

    return {
      id: el.id,
      selectionStart: typeof el.selectionStart === "number" ? el.selectionStart : null,
      selectionEnd: typeof el.selectionEnd === "number" ? el.selectionEnd : null
    };
  },

  pulihkanFokus(info) {
    if (!info || !info.id) return;

    const el = document.getElementById(info.id);
    if (!el || typeof el.focus !== "function") return;

    requestAnimationFrame(() => {
      el.focus({ preventScroll: true });

      if (info.selectionStart !== null && typeof el.setSelectionRange === "function") {
        try {
          el.setSelectionRange(info.selectionStart, info.selectionEnd);
        } catch {
          // Beberapa tipe input tidak mendukung seleksi teks
        }
      }
    });
  },

  renderTopCyanBar(session) {
    const isCustomer = session && session.role === "user";
    const isAdmin = session && session.role === "admin";
    const outletName = this.getOutletField("nama", "Wish You Wash Here");
    const outletTagline = this.getOutletField("tagline", "Layanan Laundry Kiloan");

    let authSectionHtml = "";
    if (isCustomer) {
      authSectionHtml = `
        <div class="user-badge">
          <span>Pelanggan: <strong>${esc(session.nama)}</strong> (${esc(session.no_telp)})</span>
          <button class="btn btn-secondary btn-sm" onclick="App.handleLogout()">Keluar</button>
        </div>
      `;
    } else if (isAdmin) {
      authSectionHtml = `
        <div class="user-badge" style="background: rgba(0,0,0,0.35); border-color: #ffd166;">
          <span>Petugas: <strong>${esc(session.nama)}</strong></span>
          <button class="btn btn-secondary btn-sm" onclick="App.handleLogout()">Keluar</button>
        </div>
      `;
    } else {
      authSectionHtml = `
        <button class="btn btn-secondary btn-sm" onclick="App.showCustomerLoginModal()">
          Masuk Pelanggan
        </button>
        <button class="btn btn-primary btn-sm" style="border: 1px solid #ffffff;" onclick="App.showAdminLoginModal()">
          Portal Petugas
        </button>
      `;
    }

    return `
      <header class="top-cyan-bar">
        <div class="container">
          <div class="brand-identity" data-nav="${isAdmin ? 'admin-active' : 'home'}">
            <div class="brand-logo-icon" aria-hidden="true">
              <i data-lucide="washing-machine"></i>
            </div>
            <div class="brand-text">
              <h1>${esc(outletName)}</h1>
              <span>${esc(outletTagline)}</span>
            </div>
          </div>

          <div class="top-auth-actions">
            ${authSectionHtml}
          </div>
        </div>
      </header>
    `;
  },

  renderMetallicNavBar(session) {
    const isAdmin = session && session.role === "admin";
    const isCustomer = session && session.role === "user";

    let tabsHtml = "";

    if (isAdmin) {
      tabsHtml = `
        <button class="tab-btn ${this.currentScreen === 'admin-active' ? 'active' : ''}" data-nav="admin-active">
          Kelola Pesanan Aktif <span class="badge badge-dipesan num" id="active-badge">${this.adminActiveCount}</span>
        </button>
        <button class="tab-btn ${this.currentScreen === 'admin-history' ? 'active' : ''}" data-nav="admin-history">
          Riwayat Pesanan
        </button>
        <button class="tab-btn ${this.currentScreen === 'admin-walkin' ? 'active' : ''}" data-nav="admin-walkin">
          Catat Pesanan Baru
        </button>
      `;
    } else if (isCustomer) {
      tabsHtml = `
        <button class="tab-btn ${this.currentScreen === 'home' ? 'active' : ''}" data-nav="home">
          Beranda &amp; Harga
        </button>
        <button class="tab-btn ${this.currentScreen === 'order' ? 'active' : ''}" data-nav="order">
          Pesan Laundry
        </button>
        <button class="tab-btn ${this.currentScreen === 'my-orders' || this.currentScreen === 'nota' ? 'active' : ''}" data-nav="my-orders">
          Pesanan Saya (Nota)
        </button>
      `;
    } else {
      tabsHtml = `
        <button class="tab-btn ${this.currentScreen === 'home' ? 'active' : ''}" data-nav="home">
          Beranda &amp; Harga
        </button>
      `;
    }

    return `
      <nav class="metallic-nav-bar" aria-label="Navigasi Utama">
        <div class="container">
          <div class="nav-tabs-group">
            ${tabsHtml}
          </div>
        </div>
      </nav>
    `;
  },

  renderScreenContent(session) {
    switch (this.currentScreen) {
      case "home":
        return this.viewHome();
      case "login":
        return this.viewAuthSplit("customer");
      case "login-admin":
        return this.viewAuthSplit("admin");
      case "order":
        return this.viewOrderForm(session);
      case "my-orders":
      case "nota":
        return this.viewMyOrders(session);
      case "admin-active":
        if (!session || session.role !== "admin") {
          return this.viewUnauthorized("admin");
        }
        return this.viewAdminActive();
      case "admin-history":
        if (!session || session.role !== "admin") {
          return this.viewUnauthorized("admin");
        }
        return this.viewAdminHistory();
      case "admin-walkin":
        if (!session || session.role !== "admin") {
          return this.viewUnauthorized("admin");
        }
        return this.viewAdminWalkIn();
      case "not-found":
        return this.viewNotFound();
      default:
        return this.viewHome();
    }
  },

  // 1. Layar Beranda (Fullscreen MP4 Background, Overlapping Sheets, Velocity Scroll, Pinned 3D Drum, Horizontal Flow, Pricelist)
  viewHome() {
    const outletName = this.getOutletField("nama", "Wish You Wash Here");
    const promoJudul = this.getOutletField("promo_judul", "");
    const promoDeskripsi = this.getOutletField("promo_deskripsi", "");

    let pricelistBodyHtml = "";
    if (this.catalogLoading) {
      pricelistBodyHtml = `
        <div class="pricelist-item" style="text-align: center; color: var(--color-text-secondary); padding: 2rem;">
          Memuat daftar harga layanan
        </div>
      `;
    } else if (this.catalogError) {
      pricelistBodyHtml = `
        <div class="pricelist-item" style="text-align: center; color: var(--color-error-text); background: var(--color-error-subtle); padding: 1.5rem;">
          <div style="margin-bottom: 0.75rem;">${esc(this.catalogError)}</div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="App.loadCatalog()">Coba Muat Ulang</button>
        </div>
      `;
    } else if (this.paketLayanan.length === 0) {
      pricelistBodyHtml = `
        <div class="pricelist-item" style="text-align: center; color: var(--color-text-secondary); padding: 2rem;">
          Daftar paket layanan belum tersedia saat ini
        </div>
      `;
    } else {
      pricelistBodyHtml = this.paketLayanan.map((pkg) => `
        <div class="pricelist-item">
          <div class="pricelist-item-top">
            <span class="pricelist-pkg-name">${esc(pkg.nama)}</span>
            <span class="pricelist-dots" aria-hidden="true"></span>
            <div class="pricelist-item-price">
              <span class="pricelist-price-num num"${pkg.tarif_prefix ? ' style="font-size: 1.1875rem;"' : ''}>
                ${esc(pkg.tarif_prefix)}${esc(Logic.formatRupiah(pkg.tarif_kg))}
              </span>
              <span class="pricelist-price-unit">/ ${esc(pkg.satuan)}</span>
            </div>
          </div>
          <div class="pricelist-pkg-desc">${esc(pkg.deskripsi)}</div>
        </div>
      `).join("");
    }

    const marqueeItemsHtml = [
      esc(outletName),
      "Cuci Terpisah Per Pelanggan",
      "Wangi Tahan Lama",
      "Timbang Transparan",
      "Nota Digital Resmi",
      "Bayar Saat Ambil"
    ].map((item) => `<span class="marquee-item">${item}</span>`)
     .join('<span class="marquee-sep" aria-hidden="true">&bull;</span>') +
     '<span class="marquee-sep" aria-hidden="true">&bull;</span>';

    const craftSteps = [
      {
        icon: "shield-check",
        badge: "01 &bull; Higienis",
        caption: "1 mesin hanya memproses cucian 1 pelanggan",
        tag: "01 &bull; Higienis",
        title: "Satu Mesin Satu Pelanggan",
        desc: "Cucian Anda tidak pernah digabung dengan pelanggan lain sehingga warna pakaian terjaga dan bebas risiko tertukar"
      },
      {
        icon: "scale",
        badge: "02 &bull; Transparan",
        caption: "Berat cucian ditimbang langsung di depan Anda",
        tag: "02 &bull; Transparan",
        title: "Timbang Langsung di Depan Anda",
        desc: "Berat pakaian ditimbang terbuka saat penyerahan di outlet sehingga tarif selalu jujur sesuai timbangan asli"
      },
      {
        icon: "droplets",
        badge: "03 &bull; Harum &amp; Awet",
        caption: "Deterjen lembut menjaga serat kain tetap halus",
        tag: "03 &bull; Harum &amp; Awet",
        title: "Deterjen Lembut dan Pengering Terkontrol",
        desc: "Suhu pengeringan disesuaikan jenis kain agar serat tetap halus, bebas bau apek, dan wangi segar tahan lama"
      },
      {
        icon: "smartphone",
        badge: "04 &bull; Anti Hilang",
        caption: "Nota resmi dan progres cucian tersimpan di ponsel",
        tag: "04 &bull; Anti Hilang",
        title: "Nota Digital Resmi di Ponsel",
        desc: "Seluruh rincian paket, estimasi selesai, dan status terbaru tersimpan otomatis lewat nomor WhatsApp Anda"
      }
    ];

    const flowSteps = [
      {
        num: "01",
        icon: "smartphone",
        tag: "Cepat 30 Detik",
        title: "Pesan Online Tanpa Antre",
        desc: "Masuk dengan nama dan nomor WhatsApp lalu pilih paket cuci dan kategori pakaian langsung dari ponsel"
      },
      {
        num: "02",
        icon: "receipt",
        tag: "Bukti Sah",
        title: "Simpan Nota Digital",
        desc: "Kode pesanan langsung diterbitkan sebagai bukti resmi yang siap di-screenshot untuk serah terima"
      },
      {
        num: "03",
        icon: "scale",
        tag: "Timbang Terbuka",
        title: "Antar Cucian ke Outlet",
        desc: "Bawa pakaian ke outlet dan tunjukkan kode pesanan untuk penimbangan cepat tanpa perlu mengisi ulang data"
      },
      {
        num: "04",
        icon: "check-circle-2",
        tag: "Tanpa Uang Muka",
        title: "Ambil Bersih dan Bayar di Tempat",
        desc: "Pantau status hingga bertanda Selesai lalu ambil pakaian wangi rapi Anda dan bayar langsung di kasir"
      }
    ];

    return `
      <!-- 1. Hero Fullscreen MP4 Background + Depth + Counting -->
      <section class="hero-fullscreen-video" aria-label="Beranda Utama">
        <video
          class="hero-bg-video"
          src="assets/videos/outlet_laundry.mp4"
          poster="assets/images/outlet_laundry.png"
          autoplay
          muted
          loop
          playsinline
          preload="auto"
          aria-hidden="true"
        ></video>
        <div class="hero-bg-scrim" aria-hidden="true"></div>
        <div class="hero-bg-glow" aria-hidden="true"></div>

        <div class="hero-bubble-3d hero-bubble-1" data-parallax="-38" aria-hidden="true"></div>
        <div class="hero-bubble-3d hero-bubble-2" data-parallax="30" aria-hidden="true"></div>
        <div class="hero-bubble-3d hero-bubble-3" data-parallax="-24" aria-hidden="true"></div>

        <div class="container hero-fullscreen-inner">
          <div class="hero-trust-row">
            <span class="hero-trust-pill"><i data-lucide="shield-check"></i> 1 Mesin 1 Pelanggan</span>
            <span class="hero-trust-pill"><i data-lucide="scale"></i> Timbang Transparan</span>
            <span class="hero-trust-pill"><i data-lucide="zap"></i> Opsi Express 24 Jam</span>
          </div>

          <h2 class="hero-title">${esc(outletName)}</h2>

          <p class="hero-lead" data-blur-in>
            Pakaian bersih higienis, wangi tahan lama, dan
            <span class="hl-wipe" data-highlighter><span class="hl-wipe-bg" aria-hidden="true"></span><span class="hl-wipe-text">nota digital anti hilang</span></span>
          </p>

          <p class="hero-desc">
            Pesan dari ponsel tanpa antre di kasir, serahkan cucian untuk ditimbang langsung di depan Anda, dan bayar di outlet saat pakaian siap diambil
          </p>

          <div class="hero-actions">
            <button type="button" class="btn btn-primary" data-nav="order">
              <span>Pesan Laundry Sekarang</span>
              <i data-lucide="arrow-right"></i>
            </button>
            <button type="button" class="btn hero-btn-glass" onclick="document.getElementById('pricelist-section')?.scrollIntoView({ behavior: 'smooth' })">
              <span>Lihat Daftar Harga</span>
            </button>
          </div>

          <div class="hero-metrics-grid">
            <div class="hero-metric-card">
              <div class="hero-metric-val"><span class="metric-num num" data-count-to="24">24</span><span class="metric-unit"> Jam</span></div>
              <div class="hero-metric-label">Opsi layanan kilat tersedia</div>
            </div>
            <div class="hero-metric-card">
              <div class="hero-metric-val"><span class="metric-num num" data-count-to="100">100</span><span class="metric-unit">%</span></div>
              <div class="hero-metric-label">Mesin terpisah per pelanggan</div>
            </div>
            <div class="hero-metric-card">
              <div class="hero-metric-val"><span class="metric-num num" data-count-to="0">0</span><span class="metric-unit"> Kertas</span></div>
              <div class="hero-metric-label">Nota digital aman di ponsel</div>
            </div>
            <div class="hero-metric-card">
              <div class="hero-metric-val"><span class="metric-num num" data-count-to="4">4</span><span class="metric-unit"> Tahap</span></div>
              <div class="hero-metric-label">Progres terpantau real-time</div>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. Overlapping Sheet 1: Velocity Marquee + Pinned 3D Drum Showcase -->
      <div class="overlap-sheet overlap-sheet-light">
        <div class="container">
          <section class="wywh-marquee" aria-label="Sorotan Layanan">
            <div class="marquee-viewport">
              <div class="marquee-track" data-marquee-track>
                <div class="marquee-group">${marqueeItemsHtml}</div>
                <div class="marquee-group" aria-hidden="true">${marqueeItemsHtml}</div>
              </div>
            </div>
          </section>

          <section class="pinned-showcase-section" id="pinned-craft-section" aria-label="Standar Perawatan Pakaian">
            <div class="section-intro-head">
              <h2 data-scramble>Standar Perawatan Pakaian</h2>
              <p data-blur-in>Dirancang agar setiap helai pakaian kembali segar, rapi, dan aman tanpa tertukar</p>
            </div>

            <div class="pinned-showcase-grid">
              <div class="pinned-stage-col">
                <div class="washer-3d-card" data-tilt-card>
                  <div class="washer-3d-top">
                    <div class="washer-3d-leds" aria-hidden="true">
                      <span class="washer-led is-cyan"></span>
                      <span class="washer-led"></span>
                      <span class="washer-led"></span>
                    </div>
                    <span class="washer-3d-badge" data-washer-badge>${craftSteps[0].badge}</span>
                  </div>

                  <div class="washer-3d-door" aria-hidden="true">
                    <div class="washer-3d-drum" data-washer-drum>
                      <div class="washer-drum-ring"></div>
                      <div class="washer-3d-bubbles">
                        <span class="w-bubble wb-1"></span>
                        <span class="w-bubble wb-2"></span>
                        <span class="w-bubble wb-3"></span>
                        <span class="w-bubble wb-4"></span>
                        <span class="w-bubble wb-5"></span>
                      </div>
                    </div>
                    <div class="washer-door-gloss"></div>
                  </div>

                  <div class="washer-3d-caption" data-washer-caption>
                    ${craftSteps[0].caption}
                  </div>
                </div>
              </div>

              <div class="pinned-steps-col">
                ${craftSteps.map((step, idx) => `
                  <article class="craft-card-3d ${idx === 0 ? "is-active" : ""}" data-craft-step="${idx}" data-craft-badge="${step.badge}" data-craft-caption="${step.caption}" data-tilt-card>
                    <div class="craft-card-head">
                      <span class="craft-card-tag">${step.tag}</span>
                      <span class="craft-card-icon" aria-hidden="true"><i data-lucide="${step.icon}"></i></span>
                    </div>
                    <h3>${step.title}</h3>
                    <p>${step.desc}</p>
                  </article>
                `).join("")}
              </div>
            </div>
          </section>
        </div>
      </div>

      <!-- 3. Overlapping Sheet 2: Horizontal Scroll Alur 4 Langkah -->
      <div class="overlap-sheet overlap-sheet-tint">
        <div class="container">
          <section class="hscroll-section" id="horizontal-flow-section" aria-label="Alur Pemesanan 4 Langkah">
            <div class="hscroll-header">
              <div>
                <h2 data-scramble>Alur Pesan 4 Langkah</h2>
                <p class="hscroll-sub">Gulir halaman untuk menyusuri tiap langkah cepat dari ponsel hingga cucian siap pakai</p>
              </div>
              <div class="hscroll-progress-wrap" aria-hidden="true">
                <div class="hscroll-progress-bar">
                  <div class="hscroll-progress-fill" data-hscroll-progress></div>
                </div>
              </div>
            </div>

            <div class="hscroll-viewport" data-hscroll-viewport>
              <div class="hscroll-track" data-hscroll-track>
                ${flowSteps.map((st) => `
                  <article class="hscroll-card-3d" data-tilt-card>
                    <div class="hscroll-card-top">
                      <span class="hscroll-step-num num">${st.num}</span>
                      <span class="hscroll-step-tag"><i data-lucide="${st.icon}"></i> ${st.tag}</span>
                    </div>
                    <h3>${st.title}</h3>
                    <p>${st.desc}</p>
                  </article>
                `).join("")}
              </div>
            </div>
          </section>
        </div>
      </div>

      <!-- 4. Overlapping Sheet 3: Daftar Harga Layanan (Supabase) + Promo + CTA -->
      <div class="overlap-sheet overlap-sheet-surface">
        <div class="container">
          <section class="section-heading-bar" id="pricelist-section">
            <h2 data-scramble>Daftar Harga Layanan</h2>
          </section>

          <div class="pricelist-board">
            ${pricelistBodyHtml}
            <div class="pricelist-board-footer">
              <span>Penimbangan berat dilakukan terbuka saat penyerahan di outlet</span>
              <span>Pembayaran di tempat saat cucian diambil</span>
            </div>
          </div>

          ${promoDeskripsi ? `
            <aside class="promo-callout-box" aria-label="Informasi Promo">
              <div class="promo-callout-header">
                <i data-lucide="sparkles"></i>
                <strong>Promo &amp; Potongan Harga Aktif</strong>
              </div>
              <div class="promo-callout-body">
                <p>
                  ${promoJudul ? `<strong>${esc(promoJudul)}</strong> ` : ""}${esc(promoDeskripsi)}
                </p>
              </div>
            </aside>
          ` : ""}

          <section class="home-cta-banner" data-tilt-card>
            <div class="home-cta-copy">
              <h3>Cucian Menumpuk? Bereskan Hari Ini Tanpa Antre</h3>
              <p>Terbitkan nota digital Anda dalam hitungan detik dan pantau progresnya langsung dari ponsel</p>
            </div>
            <button type="button" class="btn btn-primary" data-nav="order">
              <span>Mulai Pesan Laundry</span>
              <i data-lucide="arrow-right"></i>
            </button>
          </section>
        </div>
      </div>
    `;
  },

  // 2. Layar Formulir Pemesanan
  viewOrderForm(session) {
    const isCustomer = session && session.role === "user";
    const defaultNama = isCustomer ? session.nama : "";
    const defaultPhone = isCustomer ? session.no_telp : "";
    const orderablePackages = this.paketLayanan.filter((p) => p.is_orderable !== false);
    const hasRegular = orderablePackages.some((p) => p.nama === "Cuci Reguler (3 Hari)");
    const canSubmit = !this.catalogLoading && !this.catalogError && orderablePackages.length > 0 && this.kategoriCucian.length > 0;

    let paketHtml = "";
    if (this.catalogLoading) {
      paketHtml = `<div style="padding: 0.875rem; color: var(--color-text-secondary); font-size: var(--font-size-sm);">Memuat daftar paket</div>`;
    } else if (this.catalogError) {
      paketHtml = this.renderErrorBox(this.catalogError, "App.loadCatalog()");
    } else if (orderablePackages.length === 0) {
      paketHtml = `
        <div style="border: 1px dashed var(--color-border); padding: 0.875rem; border-radius: var(--radius-sm); background: #fafafa; color: var(--color-text-secondary); font-size: var(--font-size-sm);">
          Belum ada paket layanan yang dapat dipesan
        </div>
      `;
    } else {
      paketHtml = orderablePackages.map((p, idx) => {
        const checked = hasRegular ? p.nama === "Cuci Reguler (3 Hari)" : idx === 0;
        return `
          <label class="checkbox-item" style="border: 1px solid var(--color-border-subtle); padding: 0.625rem 0.875rem; border-radius: var(--radius-sm); background: #fafafa;">
            <input type="radio" name="form-paket" value="${esc(p.nama)}" ${checked ? "checked" : ""} required>
            <div>
              <strong>${esc(p.nama)}</strong> &bull; <span class="num">${Logic.formatRupiah(p.tarif_kg)}/${esc(p.satuan)}</span>
              <div style="font-size: var(--font-size-caption); color: var(--color-text-secondary);">${esc(p.deskripsi)}</div>
            </div>
          </label>
        `;
      }).join("");
    }

    let kategoriHtml = "";
    if (this.catalogLoading) {
      kategoriHtml = `<div style="grid-column: 1 / -1; padding: 0.875rem; color: var(--color-text-secondary); font-size: var(--font-size-sm);">Memuat kategori cucian</div>`;
    } else if (this.kategoriCucian.length === 0) {
      kategoriHtml = `
        <div style="grid-column: 1 / -1; border: 1px dashed var(--color-border); padding: 0.875rem; border-radius: var(--radius-sm); background: #fafafa; color: var(--color-text-secondary); font-size: var(--font-size-sm);">
          Kategori cucian belum tersedia
        </div>
      `;
    } else {
      kategoriHtml = this.kategoriCucian.map((k, idx) => `
        <label class="checkbox-item" style="border: 1px solid var(--color-border-subtle); padding: 0.5rem 0.75rem; border-radius: var(--radius-sm);">
          <input type="checkbox" name="form-kategori" value="${esc(k.nama)}" ${idx === 0 ? "checked" : ""}>
          <span style="font-size: var(--font-size-sm);">${esc(k.nama)}</span>
        </label>
      `).join("");
    }

    return `
      <div style="max-width: 680px; margin: 0 auto; background: #ffffff; border: 1px solid var(--color-border); box-shadow: var(--shadow-md); padding: 1.75rem; border-radius: var(--radius-xs);">
        <div style="border-bottom: 2px solid var(--color-primary); padding-bottom: 0.75rem; margin-bottom: 1.25rem;">
          <h2 data-scramble style="font-size: 1.25rem; font-weight: 700; color: #222222;">Formulir Pemesanan Cucian</h2>
          <p style="font-size: var(--font-size-sm); color: var(--color-text-secondary); margin-top: 0.25rem;">
            Lengkapi pilihan paket dan rincian cucian Anda dalam hitungan detik
          </p>
        </div>

        <form id="order-form" onsubmit="App.handleOrderSubmit(event)">
          <div class="form-group">
            <label class="form-label" for="form-nama">
              Nama Lengkap <span class="required">*</span>
            </label>
            <input type="text" id="form-nama" class="form-input" required maxlength="${Logic.BATAS.nama}" placeholder="Contoh: Rian Pratama" value="${esc(defaultNama)}" ${isCustomer ? 'readonly style="background-color: #f1f3f5; cursor: not-allowed; color: #495057;"' : ''}>
          </div>

          <div class="form-group">
            <label class="form-label" for="form-phone">
              Nomor Telepon (WhatsApp) <span class="required">*</span>
            </label>
            <input type="tel" id="form-phone" class="form-input" required maxlength="${Logic.BATAS.no_telp}" placeholder="Contoh: 081234567890" value="${esc(defaultPhone)}" ${isCustomer ? 'readonly style="background-color: #f1f3f5; cursor: not-allowed; color: #495057;"' : ''}>
            <div class="form-hint">
              ${isCustomer ? 'Identitas otomatis dikunci sesuai akun Anda agar nota pesanan tidak tertukar' : 'Nomor digunakan untuk identifikasi nota digital dan kontak petugas bila diperlukan'}
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">
              Pilihan Paket Lama Cuci <span class="required">*</span>
            </label>
            <div style="display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.25rem;">
              ${paketHtml}
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">
              Kategori Cucian <span class="required">*</span>
            </label>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem;">
              ${kategoriHtml}
            </div>
            <div style="margin-top: 0.625rem; background: #fff8e6; border: 1px solid #fed888; border-radius: var(--radius-sm); padding: 0.5rem 0.75rem; font-size: var(--font-size-xs); color: #7a5800; line-height: 1.4;">
              <strong>Catatan Kategori Khusus:</strong> Untuk item tekstil tebal atau berukuran besar (seperti bedcover, selimut tebal, sprei tebal, atau boneka), tarif dihitung per satuan di outlet (mulai Rp 15.000 / item)
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="form-catatan">Catatan Khusus (Opsional)</label>
            <textarea id="form-catatan" class="form-textarea" maxlength="${Logic.BATAS.catatan}" placeholder="Contoh: Pisahkan kemeja putih, kurangi pewangi"></textarea>
          </div>

          <div style="display: flex; justify-content: flex-end; gap: 0.75rem; margin-top: 1.5rem; border-top: 1px solid var(--color-border-subtle); padding-top: 1rem;">
            <button type="button" class="btn btn-secondary" data-nav="home">Batal</button>
            <button type="submit" class="btn btn-primary" ${canSubmit ? "" : "disabled"}>Lanjut ke Konfirmasi Pesanan &rarr;</button>
          </div>
        </form>
      </div>
    `;
  },

  // 3. Layar Pesanan Saya / Nota Digital
  viewMyOrders(session) {
    const isCustomer = session && session.role === "user";
    if (!isCustomer) {
      return this.viewUnauthorized("customer");
    }

    if (this.viewLoading) {
      return `<div style="max-width: 800px; margin: 0 auto;">${this.renderLoadingBox("Mengambil data pesanan Anda")}</div>`;
    }

    if (this.viewError) {
      return `<div style="max-width: 800px; margin: 0 auto;">${this.renderErrorBox(this.viewError)}</div>`;
    }

    if (this.currentScreen === "nota" && this.selectedReceiptOrder) {
      return this.renderDigitalReceipt(this.selectedReceiptOrder);
    }

    const phone = session.no_telp;
    const orders = this.customerOrders;

    return `
      <div style="max-width: 800px; margin: 0 auto;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.25rem; background: #ffffff; padding: 0.875rem 1.25rem; border: 1px solid var(--color-border); border-radius: var(--radius-xs); flex-wrap: wrap; gap: 0.75rem;">
          <div>
            <h2 style="font-size: 1.1875rem; font-weight: 700;">Pesanan Saya (<span class="num">${esc(phone)}</span>)</h2>
            <div style="font-size: var(--font-size-caption); color: var(--color-text-secondary);">${orders.length} pesanan tercatat</div>
          </div>
          <div style="display: flex; gap: 0.5rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="App.handleManualRefresh()">Refresh</button>
            <button type="button" class="btn btn-primary btn-sm" data-nav="order">+ Pesan Baru</button>
          </div>
        </div>

        ${orders.length === 0 ? `
          <div style="background: #ffffff; border: 1px solid var(--color-border); padding: 2.5rem; text-align: center; color: var(--color-text-secondary); border-radius: var(--radius-xs);">
            Belum ada riwayat pesanan dengan nomor telepon ini
            <div style="margin-top: 1rem;">
              <button class="btn btn-primary" data-nav="order">Buat Pesanan Sekarang</button>
            </div>
          </div>
        ` : `
          <div style="display: flex; flex-direction: column; gap: 1rem;">
            ${orders.map((order) => `
              <div style="background: #ffffff; border: 1px solid var(--color-border); box-shadow: var(--shadow-sm); padding: 1.125rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.75rem; border-radius: var(--radius-xs);">
                <div>
                  <div style="display: flex; align-items: center; gap: 0.625rem; margin-bottom: 0.375rem; flex-wrap: wrap;">
                    <span class="receipt-id-badge" style="margin: 0; font-size: 0.875rem;">#${esc(order.id)}</span>
                    <strong>${esc(order.paket)}</strong>
                    <span class="badge badge-${statusClass(order.status)}">${esc(order.status)}</span>
                  </div>
                  <div style="font-size: var(--font-size-sm); color: var(--color-text-secondary);">
                    Waktu Pesan: <span class="num">${esc(order.tanggal_pesan)}</span> &bull; Estimasi: <span class="num">${esc(order.estimasi_selesai)}</span>
                  </div>
                </div>
                <div>
                  <button class="btn btn-primary btn-sm" onclick="App.navigateTo('nota', '${sid(order.id)}')">
                    Buka Nota Digital
                  </button>
                </div>
              </div>
            `).join("")}
          </div>
        `}
      </div>
    `;
  },

  renderDigitalReceipt(order, { modal = false } = {}) {
    const isDipesan = order.status === "Dipesan";
    const isDiterima = order.status === "Diterima";
    const isSelesai = order.status === "Selesai";
    const isDiambil = order.status === "Sudah Diambil";
    const isBatal = order.status === "Batal";
    const dicatatOleh = order.dicatat_oleh === "admin" ? "Petugas" : "Pelanggan";
    const outletName = this.getOutletField("nama", "Wish You Wash Here");
    const outletTagline = this.getOutletField("tagline", "Layanan Laundry Kiloan");

    return `
      ${modal ? "" : `
        <div style="margin-bottom: 1rem; max-width: 620px; margin-left: auto; margin-right: auto; display: flex; justify-content: space-between; align-items: center; gap: 0.5rem;">
          <button type="button" class="btn btn-secondary btn-sm" data-nav="my-orders">
            &larr; Kembali ke Daftar Pesanan
          </button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="App.handleManualRefresh()">
            Refresh Status
          </button>
        </div>
      `}

      <div class="digital-receipt-card" id="digital-receipt-view">
        <div class="receipt-header">
          <h2>${esc(outletName)}</h2>
          <div style="font-size: var(--font-size-caption); color: var(--color-text-secondary);">${esc(outletTagline)}</div>
          <div class="receipt-id-badge">NOTA RESMI #${esc(order.id)}</div>
        </div>

        ${isBatal ? `
          <div style="background: #fdf2f2; border: 2px dashed #f98080; border-radius: var(--radius-sm); padding: 0.875rem 1rem; text-align: center; margin-bottom: 1rem; color: #9b1c1c;">
            <strong style="display: block; font-size: 1rem; letter-spacing: 0.5px;">NOTA DIBATALKAN / TIDAK BERLAKU</strong>
            <span style="font-size: var(--font-size-xs); color: #c81e1e;">Pesanan ini telah dibatalkan dan tidak dapat digunakan sebagai bukti pengambilan cucian di outlet</span>
          </div>
        ` : `
          <div class="receipt-screenshot-note">
            <strong>Tunjukkan screenshot atau halaman ini kepada petugas saat mengantar dan mengambil cucian di outlet</strong>
          </div>
        `}

        <div class="status-tracker" aria-label="Status Pesanan">
          <div class="step-node ${isDipesan ? 'active' : (!isBatal ? 'completed' : '')}">
            <div class="step-circle">1</div>
            <div class="step-label">Dipesan</div>
          </div>
          <div class="step-node ${isDiterima ? 'active' : (isSelesai || isDiambil ? 'completed' : '')}">
            <div class="step-circle">2</div>
            <div class="step-label">Diterima</div>
          </div>
          <div class="step-node ${isSelesai ? 'active' : (isDiambil ? 'completed' : '')}">
            <div class="step-circle">3</div>
            <div class="step-label">Selesai</div>
          </div>
          <div class="step-node ${isDiambil ? 'completed active' : ''}">
            <div class="step-circle">4</div>
            <div class="step-label">Diambil</div>
          </div>
        </div>

        <div style="margin: 1.25rem 0; background: #ffffff; padding: 0.75rem; border: 1px solid var(--color-border-subtle); border-radius: var(--radius-sm);">
          <div class="receipt-row">
            <span class="label">Nama Pemesan</span>
            <span class="val">${esc(order.nama)}</span>
          </div>
          <div class="receipt-row">
            <span class="label">Nomor Telepon</span>
            <span class="val num">${esc(order.no_telp)}</span>
          </div>
          <div class="receipt-row">
            <span class="label">Dicatat Oleh</span>
            <span class="val">${dicatatOleh}</span>
          </div>
          <div class="receipt-row">
            <span class="label">Paket Layanan</span>
            <span class="val">
              <strong>${esc(order.paket)}</strong>
              <div style="font-size: var(--font-size-xs); color: var(--color-primary); font-weight: 600; margin-top: 0.125rem;">
                ${order.tarif_per_kg ? "Tarif: " + Logic.formatRupiah(order.tarif_per_kg) + " / kg" : Logic.getPaketTarifText(order.paket, this.paketLayanan)}
              </div>
            </span>
          </div>
          <div class="receipt-row">
            <span class="label">Rincian Kategori</span>
            <span class="val">${esc((order.kategori || []).join(", "))}</span>
          </div>
          <div class="receipt-row">
            <span class="label">Waktu Pemesanan</span>
            <span class="val num">${esc(order.tanggal_pesan)}</span>
          </div>
          <div class="receipt-row">
            <span class="label">Estimasi Selesai</span>
            <span class="val num" style="color: var(--color-primary); font-weight: 700;">${esc(order.estimasi_selesai)}</span>
          </div>
          <div class="receipt-row">
            <span class="label">Ketentuan Bayar</span>
            <span class="val" style="font-weight: 500; color: var(--color-text-secondary);">Bayar di outlet saat pengambilan cucian</span>
          </div>
          <div class="receipt-row">
            <span class="label">Status Saat Ini</span>
            <span class="val"><span class="badge badge-${statusClass(order.status)}">${esc(order.status)}</span></span>
          </div>
          ${order.catatan_khusus ? `
            <div class="receipt-row" style="flex-direction: column; align-items: flex-start; gap: 0.25rem;">
              <span class="label">Catatan Khusus:</span>
              <span class="val" style="text-align: left; font-weight: normal; font-style: italic;">"${esc(order.catatan_khusus)}"</span>
            </div>
          ` : ""}

          ${isBatal ? `
            <div class="receipt-row" style="background: var(--color-error-subtle); padding: 0.5rem; margin-top: 0.5rem; border-radius: var(--radius-xs);">
              <span class="label" style="color: var(--color-error-text); font-weight: bold;">Alasan Pembatalan:</span>
              <span class="val" style="color: var(--color-error-text);">${esc(order.alasan_batal)} (oleh ${esc(order.dibatalkan_oleh)})</span>
            </div>
          ` : ""}
        </div>

        ${modal ? "" : `
          <div style="display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 0.625rem; margin-top: 1rem;">
            ${Logic.canUserCancel(order) ? `
              <button class="btn btn-danger btn-sm" onclick="App.showCustomerCancelModal('${sid(order.id)}')">
                Batalkan Pesanan Ini
              </button>
            ` : ""}
          </div>
        `}
      </div>
    `;
  },

  // 4. Layar Petugas - Kelola Pesanan Aktif
  viewAdminActive() {
    const activeOrders = this.adminActiveOrders;
    const orderablePackages = this.paketLayanan.filter((p) => p.is_orderable !== false);

    return `
      <div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.25rem; flex-wrap: wrap; gap: 0.75rem;">
          <div>
            <h2 data-scramble style="font-size: 1.3125rem; font-weight: 700;">Pengelolaan Pesanan Aktif</h2>
            <div style="font-size: var(--font-size-sm); color: var(--color-text-secondary);">
              Daftar status Dipesan, Diterima, dan Selesai (Total: <span class="num">${activeOrders.length}</span> pesanan)
              &bull; Urutan otomatis: <strong>Diterima</strong> paling atas, lalu waktu pesan paling lama
              &bull; Klik baris untuk melihat detail pesanan
            </div>
          </div>
          <div style="display: flex; gap: 0.625rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="App.handleManualRefresh()">
              Refresh Data
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-nav="admin-history">
              Lihat Riwayat &rarr;
            </button>
          </div>
        </div>

        <!-- Bar Pencarian & Filter Cepat -->
        <div style="background: #ffffff; border: 1px solid var(--color-border); padding: 0.875rem; margin-bottom: 1.25rem; display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; border-radius: var(--radius-xs);">
          <div style="flex: 2; min-width: 240px;">
            <input type="text" id="admin-active-search" class="form-input" placeholder="Cari Nama, Nomor Telepon, atau ID" value="${esc(this.activeFilter.query)}" oninput="App.handleSearchInput(event)">
          </div>
          <div style="flex: 1; min-width: 160px;">
            <select class="form-select" onchange="App.handleStatusFilter(event)">
              <option value="ALL" ${this.activeFilter.status === "ALL" ? "selected" : ""}>Semua Status Aktif</option>
              <option value="Dipesan" ${this.activeFilter.status === "Dipesan" ? "selected" : ""}>Dipesan</option>
              <option value="Diterima" ${this.activeFilter.status === "Diterima" ? "selected" : ""}>Diterima</option>
              <option value="Selesai" ${this.activeFilter.status === "Selesai" ? "selected" : ""}>Selesai</option>
            </select>
          </div>
          <div style="flex: 1; min-width: 180px;">
            <select class="form-select" onchange="App.handlePaketFilter(event)">
              <option value="ALL" ${this.activeFilter.paket === "ALL" ? "selected" : ""}>Semua Paket</option>
              ${orderablePackages.map((p) => `
                <option value="${esc(p.nama)}" ${this.activeFilter.paket === p.nama ? "selected" : ""}>${esc(p.nama)}</option>
              `).join("")}
            </select>
          </div>
        </div>

        ${this.viewLoading ? this.renderLoadingBox("Memuat pesanan aktif") :
          this.viewError ? this.renderErrorBox(this.viewError) : `
          <div class="table-container" id="admin-active-table">
            ${this.renderAdminActiveTable()}
          </div>
        `}
      </div>
    `;
  },

  renderAdminActiveTable() {
    const activeOrders = this.adminActiveOrders;
    const filteredOrders = Api.searchAndFilter(activeOrders, this.activeFilter);
    const halaman = this.paginateItems(filteredOrders, this.activePage);
    this.activePage = halaman.hal;

    return `
      <table class="data-table" aria-label="Tabel Pesanan Aktif">
        <thead>
          <tr>
            <th>ID</th>
            <th>Pelanggan</th>
            <th>Kontak</th>
            <th>Paket</th>
            <th>Status</th>
            <th>Aksi Petugas</th>
          </tr>
        </thead>
        <tbody>
          ${halaman.items.length === 0 ? `
            <tr>
              <td colspan="6" style="text-align: center; padding: 2.5rem; color: var(--color-text-secondary);">
                ${activeOrders.length === 0
                  ? "Belum ada pesanan aktif saat ini"
                  : "Tidak ada pesanan aktif yang cocok dengan kriteria pencarian"}
              </td>
            </tr>
          ` : halaman.items.map((order) => `
            <tr onclick="App.handleAdminRowClick(event, '${sid(order.id)}')" title="Klik untuk melihat detail pesanan" style="cursor: pointer;">
              <td class="num font-bold">#${esc(order.id)}</td>
              <td><strong>${esc(order.nama)}</strong></td>
              <td>
                <a class="num" href="${Logic.createWhatsAppLink(order.no_telp, `Halo Kak ${order.nama}, mengenai pesanan laundry #${order.id} di ${this.getOutletField("nama", "Wish You Wash Here")}`)}" target="_blank" rel="noopener" title="Klik untuk hubungi via WhatsApp">
                  ${esc(order.no_telp)}
                </a>
              </td>
              <td><strong>${esc(order.paket)}</strong></td>
              <td>
                <span class="badge badge-${statusClass(order.status)}">${esc(order.status)}</span>
              </td>
              <td>
                <div style="display: flex; gap: 0.375rem; flex-wrap: wrap;">
                  ${this.renderAdminActionButtons(order)}
                </div>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
      ${this.renderPagination(halaman, "active", "pesanan")}
    `;
  },

  paginateItems(list, halamanAktif) {
    const perHal = this.pageSize || 10;
    const totalItem = list.length;
    const totalHal = Math.max(1, Math.ceil(totalItem / perHal));
    const hal = Math.min(Math.max(1, Number(halamanAktif) || 1), totalHal);
    const mulai = (hal - 1) * perHal;

    return {
      items: list.slice(mulai, mulai + perHal),
      hal,
      totalHal,
      totalItem,
      perHal
    };
  },

  setAdminPage(target, halaman) {
    if (target === "active") {
      this.activePage = halaman;
      const container = document.getElementById("admin-active-table");
      if (container) container.innerHTML = this.renderAdminActiveTable();
      return;
    }

    this.historyPage = halaman;
    const container = document.getElementById("admin-history-table");
    if (container) container.innerHTML = this.renderAdminHistoryTable();
  },

  renderPagination({ hal, totalHal, totalItem, perHal }, target, label) {
    if (totalItem === 0) return "";

    const mulai = (hal - 1) * perHal + 1;
    const akhir = Math.min(hal * perHal, totalItem);

    let tombolHalaman = "";
    for (let i = 1; i <= totalHal; i++) {
      tombolHalaman += `
        <button type="button" class="page-btn" aria-current="${i === hal ? 'page' : 'false'}"
                onclick="App.setAdminPage('${target}', ${i})" aria-label="Halaman ${i}">
          ${i}
        </button>`;
    }

    return `
      <nav class="pagination" aria-label="Navigasi halaman">
        <div class="pagination-info">
          Menampilkan <strong>${mulai}–${akhir}</strong> dari <strong>${totalItem}</strong> ${label}
        </div>
        <div class="pagination-nav">
          <button type="button" class="page-btn page-btn--nav" ${hal <= 1 ? "disabled" : ""}
                  onclick="App.setAdminPage('${target}', ${hal - 1})" aria-label="Halaman sebelumnya">&lsaquo;</button>
          ${tombolHalaman}
          <button type="button" class="page-btn page-btn--nav" ${hal >= totalHal ? "disabled" : ""}
                  onclick="App.setAdminPage('${target}', ${hal + 1})" aria-label="Halaman selanjutnya">&rsaquo;</button>
        </div>
      </nav>
    `;
  },

  handleAdminRowClick(event, orderId) {
    if (event.target.closest && event.target.closest("button, a, input, select, textarea")) {
      return;
    }
    this.showAdminOrderDetail(orderId);
  },

  async showAdminOrderDetail(orderId) {
    let order = this.adminActiveOrders.find((o) => String(o.id) === String(orderId)) || null;
    if (!order) {
      try {
        order = await Api.getAdminOrderByCode(orderId);
      } catch (err) {
        this.showToast(err && err.message ? err.message : "Gagal memuat detail pesanan", "error");
        return;
      }
    }

    if (!order) {
      this.showToast("Pesanan tidak ditemukan", "error");
      return;
    }

    this.openModal(
      `Detail Pesanan #${esc(order.id)}`,
      this.renderDigitalReceipt(order, { modal: true }),
      `<button class="btn btn-secondary btn-sm" onclick="App.closeModal()">Tutup</button>`,
      { wide: true }
    );
  },

  renderAdminActionButtons(order) {
    const id = sid(order.id);
    if (order.status === "Dipesan") {
      return `
        <button class="btn btn-primary btn-sm" onclick="App.confirmStatusTransition('${id}', 'Diterima')">
          Terima Cucian
        </button>
        <button class="btn btn-danger btn-sm" onclick="App.showAdminCancelModal('${id}')">
          Batalkan
        </button>
      `;
    }
    if (order.status === "Diterima") {
      return `
        <button class="btn btn-success btn-sm" onclick="App.confirmStatusTransition('${id}', 'Selesai')">
          Tandai Selesai
        </button>
        <button class="btn btn-danger btn-sm" onclick="App.showAdminCancelModal('${id}')">
          Batalkan
        </button>
      `;
    }
    if (order.status === "Selesai") {
      return `
        <button class="btn btn-primary btn-sm" style="background: #455a64; border-color: #37474f;" onclick="App.confirmStatusTransition('${id}', 'Sudah Diambil')">
          Serahkan ke Pelanggan
        </button>
      `;
    }
    return "-";
  },

  // 5. Layar Petugas - Riwayat Pesanan
  viewAdminHistory() {
    const isTabSelesai = this.activeHistoryTab === "selesai";

    return `
      <div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.25rem; flex-wrap: wrap; gap: 0.75rem;">
          <div>
            <h2 data-scramble style="font-size: 1.3125rem; font-weight: 700;">Riwayat Pesanan</h2>
            <div style="font-size: var(--font-size-sm); color: var(--color-text-secondary);">
              Arsip pesanan yang telah selesai atau dibatalkan
            </div>
          </div>
          <div style="display: flex; gap: 0.625rem;">
            <button type="button" class="btn btn-secondary btn-sm" onclick="App.handleManualRefresh()">
              Refresh Data
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-nav="admin-active">
              &larr; Kembali ke Pesanan Aktif
            </button>
          </div>
        </div>

        <div style="display: flex; gap: 0.5rem; margin-bottom: 1.25rem; border-bottom: 2px solid var(--color-border); padding-bottom: 0.25rem;">
          <button type="button" class="btn ${isTabSelesai ? 'btn-primary' : 'btn-secondary'} btn-sm" onclick="App.activeHistoryTab = 'selesai'; App.historyPage = 1; App.render();">
            Tab Selesai (${this.adminCompletedHistory.length})
          </button>
          <button type="button" class="btn ${!isTabSelesai ? 'btn-danger' : 'btn-secondary'} btn-sm" onclick="App.activeHistoryTab = 'batal'; App.historyPage = 1; App.render();">
            Tab Batal (${this.adminCancelledHistory.length})
          </button>
        </div>

        <div style="background: #ffffff; border: 1px solid var(--color-border); padding: 0.875rem; margin-bottom: 1.25rem; border-radius: var(--radius-xs);">
          <input type="text" id="admin-history-search" class="form-input" placeholder="Cari nama, nomor telepon, atau ID pada arsip riwayat" value="${esc(this.activeFilter.query)}" oninput="App.handleSearchInput(event)">
        </div>

        ${this.viewLoading ? this.renderLoadingBox("Memuat riwayat pesanan") :
          this.viewError ? this.renderErrorBox(this.viewError) : `
          <div class="table-container" id="admin-history-table">
            ${this.renderAdminHistoryTable()}
          </div>
        `}
      </div>
    `;
  },

  renderAdminHistoryTable() {
    const isTabSelesai = this.activeHistoryTab === "selesai";
    const historyList = isTabSelesai ? this.adminCompletedHistory : this.adminCancelledHistory;
    const filteredList = Api.searchAndFilter(historyList, { query: this.activeFilter.query });
    const halaman = this.paginateItems(filteredList, this.historyPage);
    this.historyPage = halaman.hal;

    if (isTabSelesai) {
      return `
        <table class="data-table" aria-label="Tabel Riwayat Selesai">
          <thead>
            <tr>
              <th>ID</th>
              <th>Nama Pelanggan</th>
              <th>Nomor HP</th>
              <th>Paket Layanan</th>
              <th>Kategori</th>
              <th>Waktu Penyerahan</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${halaman.items.length === 0 ? `
              <tr><td colspan="7" style="text-align: center; padding: 2.5rem; color: var(--color-text-secondary);">Belum ada riwayat pesanan selesai</td></tr>
            ` : halaman.items.map((o) => `
              <tr>
                <td class="num font-bold">#${esc(o.id)}</td>
                <td><strong>${esc(o.nama)}</strong></td>
                <td class="num">${esc(o.no_telp)}</td>
                <td>${esc(o.paket)}</td>
                <td>${esc((o.kategori || []).join(", "))}</td>
                <td class="num">${esc(o.tanggal_selesai || o.estimasi_selesai)}</td>
                <td><span class="badge badge-${statusClass(o.status)}">${esc(o.status)}</span></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        ${this.renderPagination(halaman, "history", "pesanan")}
      `;
    }

    return `
      <table class="data-table" aria-label="Tabel Riwayat Batal">
        <thead>
          <tr>
            <th>ID</th>
            <th>Nama Pelanggan</th>
            <th>Nomor HP</th>
            <th>Paket</th>
            <th>Alasan Pembatalan</th>
            <th>Dibatalkan Oleh</th>
            <th>Waktu Batal</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${halaman.items.length === 0 ? `
            <tr><td colspan="8" style="text-align: center; padding: 2.5rem; color: var(--color-text-secondary);">Belum ada riwayat pesanan batal</td></tr>
          ` : halaman.items.map((o) => `
            <tr>
              <td class="num font-bold">#${esc(o.id)}</td>
              <td><strong>${esc(o.nama)}</strong></td>
              <td class="num">${esc(o.no_telp)}</td>
              <td>${esc(o.paket)}</td>
              <td style="color: var(--color-error); font-weight: 600;">${esc(o.alasan_batal)}</td>
              <td><span class="badge badge-secondary">${esc(o.dibatalkan_oleh)}</span></td>
              <td class="num">${esc(o.tanggal_batal || "-")}</td>
              <td><span class="badge badge-${statusClass(o.status)}">${esc(o.status)}</span></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
      ${this.renderPagination(halaman, "history", "pesanan")}
    `;
  },

  // 6. Layar Petugas - Catat Pesanan Baru (pelanggan datang langsung ke outlet)
  viewAdminWalkIn() {
    const orderablePackages = this.paketLayanan.filter((p) => p.is_orderable !== false);
    const hasRegular = orderablePackages.some((p) => p.nama === "Cuci Reguler (3 Hari)");
    const canSubmit = !this.catalogLoading && !this.catalogError && orderablePackages.length > 0 && this.kategoriCucian.length > 0;

    return `
      <div style="max-width: 720px; margin: 0 auto;">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 1.25rem; flex-wrap: wrap; gap: 0.75rem;">
          <div>
            <h2 data-scramble style="font-size: 1.3125rem; font-weight: 700;">Catat Pesanan Baru</h2>
            <div style="font-size: var(--font-size-sm); color: var(--color-text-secondary); max-width: 52ch;">
              Untuk pelanggan yang datang langsung ke outlet tanpa memesan lewat web
              &bull; Pesanan langsung berstatus <strong>Diterima</strong>
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-nav="admin-active">
            &larr; Kembali ke Pesanan Aktif
          </button>
        </div>

        <form id="walkin-form" onsubmit="App.handleWalkInSubmit(event)" style="background: #ffffff; border: 1px solid var(--color-border); box-shadow: var(--shadow-sm); padding: 1.5rem; border-radius: var(--radius-xs);">
          <div class="form-group">
            <label class="form-label" for="walkin-nama">Nama Pelanggan <span class="required">*</span></label>
            <input type="text" id="walkin-nama" class="form-input" required maxlength="${Logic.BATAS.nama}" placeholder="Contoh: Rian Pratama" autocomplete="off">
          </div>

          <div class="form-group">
            <label class="form-label" for="walkin-phone">Nomor Telepon (WhatsApp) <span class="required">*</span></label>
            <input type="tel" id="walkin-phone" class="form-input" required maxlength="${Logic.BATAS.no_telp}" placeholder="Contoh: 081234567890" autocomplete="off">
            <div class="form-hint">Nomor ini dipakai pelanggan untuk membuka nota dan memantau status di web</div>
          </div>

          <div class="form-group">
            <label class="form-label">Paket Lama Cuci <span class="required">*</span></label>
            <div style="display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.25rem;">
              ${this.catalogLoading ? `
                <div style="padding: 0.875rem; color: var(--color-text-secondary); font-size: var(--font-size-sm);">Memuat daftar paket</div>
              ` : orderablePackages.length === 0 ? `
                <div style="border: 1px dashed var(--color-border); padding: 0.875rem; border-radius: var(--radius-sm); background: #fafafa; color: var(--color-text-secondary); font-size: var(--font-size-sm);">
                  Daftar paket layanan belum tersedia
                </div>
              ` : orderablePackages.map((p, idx) => {
                const checked = hasRegular ? p.nama === "Cuci Reguler (3 Hari)" : idx === 0;
                return `
                  <label class="checkbox-item" style="border: 1px solid var(--color-border-subtle); padding: 0.625rem 0.875rem; border-radius: var(--radius-sm); background: #fafafa;">
                    <input type="radio" name="walkin-paket" value="${esc(p.nama)}" ${checked ? "checked" : ""} required>
                    <div>
                      <strong>${esc(p.nama)}</strong> &bull; <span class="num">${Logic.formatRupiah(p.tarif_kg)}/${esc(p.satuan)}</span>
                      <div style="font-size: var(--font-size-caption); color: var(--color-text-secondary);">Selesai dalam ${p.durasi_hari} hari</div>
                    </div>
                  </label>
                `;
              }).join("")}
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Kategori Cucian <span class="required">*</span></label>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem;">
              ${this.catalogLoading ? `
                <div style="grid-column: 1 / -1; padding: 0.875rem; color: var(--color-text-secondary); font-size: var(--font-size-sm);">Memuat kategori cucian</div>
              ` : this.kategoriCucian.length === 0 ? `
                <div style="grid-column: 1 / -1; border: 1px dashed var(--color-border); padding: 0.875rem; border-radius: var(--radius-sm); background: #fafafa; color: var(--color-text-secondary); font-size: var(--font-size-sm);">
                  Kategori cucian belum tersedia
                </div>
              ` : this.kategoriCucian.map((k, idx) => `
                <label class="checkbox-item" style="border: 1px solid var(--color-border-subtle); padding: 0.5rem 0.75rem; border-radius: var(--radius-sm);">
                  <input type="checkbox" name="walkin-kategori" value="${esc(k.nama)}" ${idx === 0 ? "checked" : ""}>
                  <span style="font-size: var(--font-size-sm);">${esc(k.nama)}</span>
                </label>
              `).join("")}
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="walkin-catatan">Catatan Khusus (Opsional)</label>
            <textarea id="walkin-catatan" class="form-textarea" maxlength="${Logic.BATAS.catatan}" placeholder="Contoh: Pisahkan kemeja putih, kurangi pewangi"></textarea>
          </div>

          <div style="display: flex; justify-content: flex-end; gap: 0.75rem; border-top: 1px solid var(--color-border-subtle); padding-top: 1rem; margin-top: 0.5rem;">
            <button type="button" class="btn btn-secondary" data-nav="admin-active">Batal</button>
            <button type="submit" id="walkin-submit" class="btn btn-primary" ${canSubmit ? "" : "disabled"}>Catat Pesanan</button>
          </div>
        </form>
      </div>
    `;
  },

  async handleWalkInSubmit(e) {
    e.preventDefault();
    if (this.isProcessing) return;

    const nama = document.getElementById("walkin-nama")?.value || "";
    const no_telp = document.getElementById("walkin-phone")?.value || "";
    const paket = document.querySelector('input[name="walkin-paket"]:checked')?.value;
    const kategori = Array.from(document.querySelectorAll('input[name="walkin-kategori"]:checked')).map((cb) => cb.value);
    const catatan_khusus = document.getElementById("walkin-catatan")?.value || "";

    const validation = Logic.validateOrder({ nama, no_telp, paket, kategori });
    if (!validation.valid) {
      this.showToast(validation.error, "error");
      return;
    }

    this.isProcessing = true;
    const tombol = document.getElementById("walkin-submit");
    if (tombol) {
      tombol.disabled = true;
      tombol.classList.add("is-loading");
    }

    try {
      const order = await Api.createAdminWalkInOrder(
        { nama, no_telp, paket, kategori, catatan_khusus },
        this.paketLayanan
      );
      this.adminActiveCount = await Api.getAdminActiveCount();
      this.showToast(`Pesanan #${order.id} atas nama ${order.nama} tercatat`, "success");
      this.render();
    } catch (err) {
      this.showToast(err && err.message ? err.message : "Gagal mencatat pesanan", "error");
    } finally {
      this.isProcessing = false;
      const sisaTombol = document.getElementById("walkin-submit");
      if (sisaTombol) {
        sisaTombol.disabled = false;
        sisaTombol.classList.remove("is-loading");
      }
    }
  },

  viewUnauthorized(mode = "customer") {
    const isAdminRoute = mode === "admin";
    return `
      <div style="max-width: 500px; margin: 3rem auto; background: #ffffff; border: 1px solid var(--color-border); padding: 2.25rem; text-align: center; border-radius: var(--radius-xs);">
        <h2 style="color: var(--color-error); font-size: 1.25rem; font-weight: 700; margin-bottom: 0.5rem;">Akses Dibatasi</h2>
        <p style="color: var(--color-text-secondary); margin-bottom: 1.5rem;">
          ${isAdminRoute
            ? "Halaman ini khusus untuk petugas outlet terautentikasi"
            : "Halaman ini khusus untuk pelanggan, silakan masuk dengan nama dan nomor telepon Anda"}
        </p>
        <div style="display: flex; justify-content: center; gap: 0.625rem; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary" data-nav="home">Kembali ke Beranda</button>
          <button type="button" class="btn btn-primary" onclick="${isAdminRoute ? 'App.showAdminLoginModal()' : 'App.showCustomerLoginModal()'}">
            ${isAdminRoute ? "Portal Petugas" : "Masuk Pelanggan"}
          </button>
        </div>
      </div>
    `;
  },

  viewNotFound() {
    return `
      <div style="max-width: 500px; margin: 3rem auto; background: #ffffff; border: 1px solid var(--color-border); padding: 2.25rem; text-align: center; border-radius: var(--radius-xs);">
        <h2 style="color: var(--color-primary); font-size: 1.25rem; font-weight: 700; margin-bottom: 0.5rem;">Halaman Tidak Ditemukan</h2>
        <p style="color: var(--color-text-secondary); margin-bottom: 1.5rem;">
          Alamat halaman yang Anda buka tidak tersedia
        </p>
        <button type="button" class="btn btn-primary" data-nav="home">Kembali ke Beranda</button>
      </div>
    `;
  },

  renderOperationalFooter() {
    const alamat = this.getOutletField("alamat", "Jl. [Nama Jalan / Lokasi Outlet]");
    const jamBuka = this.getOutletField("jam_buka", "Belum dikonfigurasi");

    return `
      <section class="operational-footer-strip">
        <div class="container">
          <div class="op-info-item">
            <i data-lucide="map-pin"></i>
            <div>
              <strong>Alamat Outlet:</strong> <span>${esc(alamat)}</span>
            </div>
          </div>

          <div class="op-info-item">
            <i data-lucide="clock"></i>
            <div>
              <strong>Jam Layanan:</strong> <span>${esc(jamBuka)}</span>
            </div>
          </div>

          <div class="op-info-item">
            <i data-lucide="credit-card"></i>
            <div>
              <strong>Pembayaran:</strong> <span>Bayar di tempat saat pengambilan cucian</span>
            </div>
          </div>
        </div>
      </section>
    `;
  },

  showWhatsAppHelpModal() {
    const noWa = this.getOutletField("no_wa", "");
    const outletName = this.getOutletField("nama", "Wish You Wash Here");

    this.openModal(
      "Bantuan Kontak WhatsApp Outlet",
      `
        <div style="font-size: var(--font-size-body); color: var(--color-text); line-height: 1.6;">
          <p style="margin-bottom: 0.75rem;">
            Kontak WhatsApp ini khusus untuk <strong>menanyakan informasi layanan atau bantuan kendala pesanan</strong>
          </p>
          <div style="background: #fff8e6; border: 1px solid #ffd166; padding: 0.75rem; border-radius: var(--radius-sm); font-size: var(--font-size-sm); color: #7a5800;">
            <strong>Catatan Penting:</strong> Pemesanan cucian <strong>wajib dilakukan melalui web</strong> agar nomor nota digital resmi terbit sebagai bukti sah pengambilan
          </div>
        </div>
      `,
      `
        <button class="btn btn-secondary btn-sm" onclick="App.closeModal()">Batal</button>
        ${noWa ? `
          <a class="btn btn-outline-wa btn-sm" href="https://wa.me/${encodeURIComponent(noWa)}?text=${encodeURIComponent(`Halo admin, saya ingin menanyakan informasi layanan laundry ${outletName}`)}" target="_blank" rel="noopener" onclick="App.closeModal()">
            Lanjut ke WhatsApp &rarr;
          </a>
        ` : `
          <span style="font-size: var(--font-size-xs); color: var(--color-text-secondary); align-self: center;">Nomor WhatsApp outlet belum tersedia</span>
        `}
      `
    );
  },

  handleOrderSubmit(e) {
    e.preventDefault();
    const nama = document.getElementById("form-nama").value;
    const no_telp = document.getElementById("form-phone").value;
    const paket = document.querySelector('input[name="form-paket"]:checked')?.value;
    const kategoriChecked = Array.from(document.querySelectorAll('input[name="form-kategori"]:checked')).map((cb) => cb.value);
    const catatan_khusus = document.getElementById("form-catatan")?.value || "";

    const validation = Logic.validateOrder({
      nama,
      no_telp,
      paket,
      kategori: kategoriChecked
    });

    if (!validation.valid) {
      this.showToast(validation.error, "error");
      return;
    }

    this.pendingOrder = {
      nama,
      no_telp,
      paket,
      kategori: kategoriChecked,
      catatan_khusus
    };

    const pkgInfo = Logic.getPaketInfo(paket, this.paketLayanan);
    const tarifText = pkgInfo ? `${Logic.formatRupiah(pkgInfo.tarif_kg)} / ${pkgInfo.satuan}` : "";

    this.openModal(
      "Konfirmasi Rincian Pesanan",
      `
        <div style="font-size: var(--font-size-body); color: var(--color-text);">
          <p style="margin-bottom: 0.875rem; color: var(--color-text-secondary); font-size: var(--font-size-sm);">
            Mohon periksa kembali formulir Anda sebelum pesanan diterbitkan:
          </p>

          <div style="background: #f7f9fa; border: 1px solid var(--color-border-subtle); border-radius: var(--radius-sm); padding: 0.875rem; margin-bottom: 1rem;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem; font-size: var(--font-size-sm);">
              <span style="color: var(--color-text-secondary);">Nama Pemesan:</span>
              <strong>${esc(nama)}</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem; font-size: var(--font-size-sm);">
              <span style="color: var(--color-text-secondary);">Nomor Telepon:</span>
              <strong class="num">${esc(Logic.normalizePhone(no_telp))}</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem; font-size: var(--font-size-sm);">
              <span style="color: var(--color-text-secondary);">Paket Dipilih:</span>
              <strong style="color: var(--color-primary);">${esc(paket)} (${esc(tarifText)})</strong>
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 0.5rem; font-size: var(--font-size-sm);">
              <span style="color: var(--color-text-secondary);">Kategori Cucian:</span>
              <span style="max-width: 60%; text-align: right;">${esc(kategoriChecked.join(", "))}</span>
            </div>
            ${catatan_khusus.trim() ? `
              <div style="display: flex; justify-content: space-between; margin-top: 0.5rem; padding-top: 0.5rem; border-top: 1px dashed var(--color-border-subtle); font-size: var(--font-size-sm);">
                <span style="color: var(--color-text-secondary);">Catatan Khusus:</span>
                <span style="max-width: 60%; text-align: right; font-style: italic;">"${esc(catatan_khusus.trim())}"</span>
              </div>
            ` : ""}
          </div>

          <div style="background: #e8f4fd; border: 1px solid #b6defb; padding: 0.75rem; border-radius: var(--radius-sm); font-size: var(--font-size-xs); color: #005a87; margin-bottom: 1rem; line-height: 1.5;">
            Setelah pesanan diterbitkan, bawa cucian Anda ke outlet untuk penimbangan langsung dan selesaikan pembayaran saat pakaian diambil
          </div>
        </div>
      `,
      `
        <button type="button" class="btn btn-secondary btn-sm" onclick="App.closeModal()">
          Periksa Kembali
        </button>
        <button type="button" class="btn btn-primary btn-sm" onclick="App.confirmAndCreateOrder()">
          Ya, Terbitkan Pesanan
        </button>
      `
    );
  },

  confirmAndCreateOrder() {
    if (!this.pendingOrder) return;
    const orderData = this.pendingOrder;

    this.runAction(async () => {
      const newOrder = await Api.createCustomerOrder(orderData);
      if (!this.session) {
        this.session = Api.setCustomerSession({
          nama: newOrder.nama,
          no_telp: newOrder.no_telp
        });
      }
      this.pendingOrder = null;
      this.closeModal();
      this.showToast(`Pesanan #${newOrder.id} berhasil diterbitkan!`, "success");
      this.navigateTo("nota", newOrder.id);
    });
  },

  // Halaman Login / Daftar Split Interaktif dengan Identitas Brand, Maskot 3D, dan Fisika Pegas
  viewAuthSplit(initialMode = "customer") {
    const isAdmin = initialMode === "admin";
    const outletName = this.getOutletField("nama", "Wish You Wash Here");
    const jamBuka = this.getOutletField("jam_buka", "Buka setiap hari");

    return `
      <section class="auth-split-page" aria-label="Halaman Masuk dan Daftar">
        <div class="auth-back-row">
          <button type="button" class="btn btn-secondary btn-sm" data-nav="home">
            <i data-lucide="arrow-left"></i>
            <span>Kembali ke Beranda</span>
          </button>
          <span class="auth-live-outlet-tag">
            <span class="auth-live-dot" aria-hidden="true"></span>
            <span>${esc(outletName)} &bull; ${esc(jamBuka)}</span>
          </span>
        </div>

        <div class="auth-split-card ${isAdmin ? "is-admin-mode" : ""}">
          <!-- Panel Overlay 3D Geser dengan Identitas Brand -->
          <div class="auth-overlay-container">
            <div class="auth-overlay-inner">
              <div class="auth-brand-header">
                <div class="auth-brand-mark" aria-hidden="true">
                  <i data-lucide="washing-machine"></i>
                </div>
                <div class="auth-brand-meta">
                  <strong>${esc(outletName)}</strong>
                  <span><span class="auth-live-dot" aria-hidden="true"></span> Outlet aktif menerima pesanan</span>
                </div>
              </div>

              <div class="mascot-3d-stage" aria-hidden="true">
                <div class="mascot-3d-rig">
                  <div class="mascot-3d-head">
                    <div class="mascot-ear mascot-ear-left"></div>
                    <div class="mascot-ear mascot-ear-right"></div>
                    <div class="mascot-shine"></div>

                    <div class="mascot-face">
                      <div class="mascot-eyes">
                        <div class="mascot-eye">
                          <div class="mascot-eyeball"><div class="mascot-pupil"></div></div>
                          <div class="mascot-eyelid"></div>
                        </div>
                        <div class="mascot-eye">
                          <div class="mascot-eyeball"><div class="mascot-pupil"></div></div>
                          <div class="mascot-eyelid"></div>
                        </div>
                      </div>
                      <div class="mascot-cheek mascot-cheek-left"></div>
                      <div class="mascot-cheek mascot-cheek-right"></div>
                      <div class="mascot-mouth"></div>
                    </div>

                    <div class="mascot-hand mascot-hand-left"></div>
                    <div class="mascot-hand mascot-hand-right"></div>
                  </div>
                </div>
              </div>

              <div class="mascot-status-pill">Layanan aktif 24 jam via web</div>

              <div class="overlay-copy-block overlay-copy-for-customer">
                <h3>Petugas Outlet?</h3>
                <p>Kelola penerimaan cucian, pembaruan progres, dan arsip transaksi outlet dalam satu panel kerja</p>
                <button type="button" class="btn-overlay-switch" id="switch-to-admin-btn" onclick="Login3D.setMode('admin')">
                  <span>Masuk Portal Petugas</span>
                  <i data-lucide="arrow-right"></i>
                </button>
              </div>

              <div class="overlay-copy-block overlay-copy-for-admin">
                <h3>Pelanggan Laundry?</h3>
                <p>Masuk atau daftar cepat tanpa kata sandi cukup memakai nama dan nomor WhatsApp Anda</p>
                <button type="button" class="btn-overlay-switch" id="switch-to-customer-btn" onclick="Login3D.setMode('customer')">
                  <i data-lucide="arrow-left"></i>
                  <span>Masuk / Daftar Pelanggan</span>
                </button>
              </div>
            </div>
          </div>

          <!-- Tab Navigasi Mobile -->
          <div class="auth-mobile-tabs" role="tablist" aria-label="Pilih Peran Masuk">
            <button type="button" class="auth-mobile-tab ${!isAdmin ? "active" : ""}" role="tab" aria-selected="${!isAdmin}" data-auth-tab="customer" onclick="Login3D.setMode('customer')">
              Pelanggan
            </button>
            <button type="button" class="auth-mobile-tab ${isAdmin ? "active" : ""}" role="tab" aria-selected="${isAdmin}" data-auth-tab="admin" onclick="Login3D.setMode('admin')">
              Portal Petugas
            </button>
          </div>

          <!-- Panel Kiri: Masuk / Daftar Cepat Pelanggan -->
          <div class="auth-form-pane auth-form-customer">
            <div class="auth-pane-eyebrow">Akses Pelanggan</div>
            <h2 class="auth-pane-title">Masuk / Daftar Cepat</h2>
            <p class="auth-pane-subtitle">
              Tanpa kata sandi, langsung terhubung ke nota digital dan riwayat cucian Anda
            </p>

            ${this.loginPrompt ? `
              <div class="auth-prompt-box">${esc(this.loginPrompt)}</div>
            ` : ""}

            <div id="auth-cust-error" class="auth-humane-alert" role="alert" hidden></div>

            <form id="customer-login-form" onsubmit="App.handleCustomerLogin(event)">
              <div class="form-group">
                <label class="form-label" for="login-cust-nama">Nama Lengkap <span class="required">*</span></label>
                <div class="input-icon-wrap">
                  <i data-lucide="user" class="input-prefix-icon"></i>
                  <input type="text" id="login-cust-nama" class="form-input" required maxlength="${Logic.BATAS.nama}" placeholder="Contoh: Rian Pratama" autocomplete="name">
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="login-cust-phone">Nomor Telepon (WhatsApp) <span class="required">*</span></label>
                <div class="input-icon-wrap">
                  <i data-lucide="phone" class="input-prefix-icon"></i>
                  <input type="tel" id="login-cust-phone" class="form-input" required maxlength="${Logic.BATAS.no_telp}" placeholder="Contoh: 081234567890" autocomplete="tel">
                </div>
                <div id="live-phone-preview" class="live-phone-preview">
                  Otomatis dinormalisasi ke awalan 08 agar nota selalu tepat
                </div>
              </div>
              <button type="submit" class="btn btn-primary" style="width: 100%; margin-top: 0.25rem;">
                <span>Masuk &amp; Lanjutkan</span>
                <i data-lucide="arrow-right"></i>
              </button>
            </form>

            <div class="auth-divider"><span>atau</span></div>

            <button type="button" class="btn-shortcut" id="shortcut-biometric-btn" onclick="Login3D.handleBiometricShortcut()">
              <i data-lucide="fingerprint"></i>
              <span>Masuk Cepat dengan Sidik Jari</span>
            </button>
          </div>

          <!-- Panel Kanan: Portal Petugas (Supabase Auth) -->
          <div class="auth-form-pane auth-form-admin">
            <div class="auth-pane-eyebrow">Akses Operasional</div>
            <h2 class="auth-pane-title">Portal Petugas Outlet</h2>
            <p class="auth-pane-subtitle">
              Masuk dengan akun staf terautentikasi untuk menangani pesanan aktif outlet
            </p>

            <div id="auth-admin-error" class="auth-humane-alert" role="alert" hidden></div>

            <form id="admin-login-form" onsubmit="App.handleAdminLogin(event)">
              <div class="form-group">
                <label class="form-label" for="login-admin-user">Nama Akun <span class="required">*</span></label>
                <div class="input-icon-wrap">
                  <i data-lucide="at-sign" class="input-prefix-icon"></i>
                  <input type="text" id="login-admin-user" class="form-input" required placeholder="Masukkan nama akun" autocomplete="username">
                </div>
              </div>
              <div class="form-group">
                <label class="form-label" for="login-admin-pass">Kata Sandi <span class="required">*</span></label>
                <div class="password-field-wrap input-icon-wrap">
                  <i data-lucide="lock" class="input-prefix-icon"></i>
                  <input type="password" id="login-admin-pass" class="form-input" required placeholder="Masukkan kata sandi" autocomplete="current-password">
                  <button type="button" id="toggle-admin-pass" class="password-toggle-btn" onclick="Login3D.togglePasswordVisibility()" aria-label="Lihat kata sandi" aria-pressed="false">
                    <i data-lucide="eye"></i>
                  </button>
                </div>
              </div>
              <button type="submit" id="admin-login-submit" class="btn btn-primary" style="width: 100%; margin-top: 0.25rem;">
                <span>Masuk Portal Petugas</span>
                <i data-lucide="arrow-right"></i>
              </button>
            </form>

            <div class="auth-divider"><span>atau</span></div>

            <button type="button" class="btn-shortcut" id="shortcut-google-btn" onclick="Login3D.handleGoogleShortcut()">
              <svg class="google-g-mark" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"/>
                <path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.25 0-6-2.19-6.98-5.15H1.01v3.14C3.03 21.17 7.21 24 12 24z"/>
                <path fill="#FBBC05" d="M5.02 14.02c-.25-.74-.39-1.53-.39-2.34s.14-1.6.39-2.34V6.2H1.01C.37 7.48 0 8.91 0 10.68s.37 3.2 1.01 4.48l4.01-3.14z"/>
                <path fill="#EA4335" d="M12 4.75c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.07 1.19 15.3 0 12 0 7.21 0 3.03 2.83 1.01 6.86l4.01 3.14c.98-2.96 3.73-5.25 6.98-5.25z"/>
              </svg>
              <span>Masuk dengan Google</span>
            </button>
          </div>
        </div>
      </section>
    `;
  },

  showCustomerLoginModal(customPrompt = null) {
    this.loginPrompt = customPrompt || null;
    this.navigateTo("login");
  },

  completeCustomerLogin({ nama, no_telp }, { viaShortcut = false } = {}) {
    this.session = Api.setCustomerSession({ nama, no_telp });
    Api.saveCustomerDeviceProfile({ nama, no_telp });

    this.selectedOrderId = null;
    this.selectedReceiptOrder = null;
    this.pendingOrder = null;
    this.loginPrompt = null;
    this.activeFilter = { query: "", status: "ALL", paket: "ALL" };

    this.closeModal();
    this.showToast(
      viaShortcut ? `Berhasil masuk kembali sebagai ${nama}` : `Selamat datang, ${nama}`,
      "success"
    );

    if (this.pendingRedirect) {
      const redirect = this.pendingRedirect;
      this.pendingRedirect = null;
      this.navigateTo(redirect.screen, redirect.orderId);
    } else {
      this.navigateTo("my-orders");
    }
  },

  handleCustomerLogin(e) {
    e.preventDefault();
    const nama = document.getElementById("login-cust-nama").value;
    const phone = document.getElementById("login-cust-phone").value;

    const check = Logic.validateCustomerLogin(nama, phone);
    if (!check.valid) {
      const humaneMsg = check.error.includes("Nama")
        ? "Yuk isi nama lengkap minimal 2 huruf agar nota cucian mudah dikenali petugas"
        : "Nomor WhatsApp sepertinya kurang pas, pastikan berisi 9 hingga 15 digit angka";
      if (typeof Login3D !== "undefined") {
        Login3D.showInlineError("customer", humaneMsg);
      } else {
        this.showToast(humaneMsg, "error");
      }
      return;
    }

    this.completeCustomerLogin({ nama: check.nama, no_telp: check.no_telp });
  },

  showAdminLoginModal() {
    this.loginPrompt = null;
    this.navigateTo("login-admin");
  },

  async handleAdminLogin(e) {
    e.preventDefault();
    if (this.isProcessing) return;

    const u = (document.getElementById("login-admin-user") || document.getElementById("admin-user"))?.value.trim() || "";
    const p = (document.getElementById("login-admin-pass") || document.getElementById("admin-pass"))?.value || "";
    const submitBtn = document.getElementById("admin-login-submit");

    this.isProcessing = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.classList.add("is-loading");
    }

    try {
      const adminSession = await Api.loginAdmin(u, p);
      this.session = adminSession;
      this.selectedOrderId = null;
      this.selectedReceiptOrder = null;
      this.pendingRedirect = null;
      this.loginPrompt = null;
      this.activeFilter = { query: "", status: "ALL", paket: "ALL" };
      this.closeModal();
      this.showToast("Login petugas berhasil", "success");
      this.navigateTo("admin-active");
    } catch (err) {
      const rawMsg = err && err.message ? err.message : "";
      const humaneMsg = rawMsg.toLowerCase().includes("salah") || rawMsg.toLowerCase().includes("invalid")
        ? "Nama akun atau kata sandi belum cocok, silakan periksa kembali ketikan Anda"
        : (rawMsg || "Belum bisa masuk saat ini, silakan periksa koneksi lalu coba lagi");
      if (typeof Login3D !== "undefined") {
        Login3D.showInlineError("admin", humaneMsg);
      } else {
        this.showToast(humaneMsg, "error");
      }
    } finally {
      this.isProcessing = false;
      const btn = document.getElementById("admin-login-submit");
      if (btn) {
        btn.disabled = false;
        btn.classList.remove("is-loading");
      }
    }
  },

  async handleLogout() {
    await Api.logout();
    this.session = null;
    this.selectedOrderId = null;
    this.selectedReceiptOrder = null;
    this.pendingRedirect = null;
    this.pendingOrder = null;
    this.loginPrompt = null;
    this.customerOrders = [];
    this.adminActiveOrders = [];
    this.adminCompletedHistory = [];
    this.adminCancelledHistory = [];
    this.adminActiveCount = 0;
    this.activeFilter = { query: "", status: "ALL", paket: "ALL" };
    this.closeModal();
    this.showToast("Anda telah keluar", "info");
    this.navigateTo("home");
  },

  confirmStatusTransition(orderId, targetStatus) {
    const order = this.adminActiveOrders.find((o) => String(o.id) === String(orderId));
    if (!order) return;

    let pesanKonfirmasi = `Ubah status pesanan #${esc(order.id)} (${esc(order.nama)}) menjadi "${esc(targetStatus)}"?`;
    if (targetStatus === "Sudah Diambil") {
      pesanKonfirmasi = `Pesanan #${esc(order.id)} telah diserahkan dan dibayar oleh pelanggan? Pesanan otomatis dipindahkan ke Riwayat (tab Selesai)`;
    }

    this.openModal(
      `Konfirmasi: ${esc(targetStatus)}`,
      `
        <p style="font-size: var(--font-size-body); color: var(--color-text); line-height: 1.5;">
          ${pesanKonfirmasi}
        </p>
      `,
      `
        <button class="btn btn-secondary btn-sm" onclick="App.closeModal()">Batal</button>
        <button class="btn btn-primary btn-sm" onclick="App.executeStatusTransition('${sid(orderId)}', '${targetStatus}')">
          Ya, Lanjutkan
        </button>
      `
    );
  },

  setModalButtonsBusy(busy) {
    document.querySelectorAll("#modal-box .modal-footer .btn").forEach((btn) => {
      btn.disabled = busy;
      btn.classList.toggle("is-loading", busy);
    });
  },

  runAction(action) {
    if (this.isProcessing) return;

    this.isProcessing = true;
    this.setModalButtonsBusy(true);

    window.setTimeout(async () => {
      try {
        await action();
      } catch (err) {
        this.showToast(err && err.message ? err.message : "Terjadi kesalahan saat memproses", "error");
      } finally {
        this.isProcessing = false;
        const layer = document.getElementById("modal-layer");
        if (layer && !layer.hidden) {
          this.setModalButtonsBusy(false);
        }
      }
    }, 150);
  },

  executeStatusTransition(orderId, targetStatus) {
    const allowed = ["Diterima", "Selesai", "Sudah Diambil"];
    if (!allowed.includes(targetStatus)) {
      this.closeModal();
      this.showToast("Status tujuan tidak valid", "error");
      return;
    }

    this.runAction(async () => {
      const res = await Api.updateAdminOrderStatus(orderId, targetStatus);
      this.closeModal();
      if (res.success) {
        this.showToast(`Status pesanan #${orderId} berhasil diubah ke ${targetStatus}`, "success");
      } else {
        this.showToast(res.error, "error");
      }
      await this.loadScreenData();
    });
  },

  showCustomerCancelModal(orderId) {
    this.openModal(
      "Batalkan Pesanan",
      `
        <p style="font-size: var(--font-size-body); color: var(--color-text); margin-bottom: 0.875rem;">
          Apakah Anda yakin ingin membatalkan pesanan #${esc(orderId)}? Pembatalan hanya dapat dilakukan selama cucian belum diserahkan ke outlet
        </p>
        <div class="form-group">
          <label class="form-label" for="cancel-user-reason">Alasan Pembatalan (Opsional):</label>
          <textarea id="cancel-user-reason" class="form-textarea" placeholder="Tulis alasan jika ada"></textarea>
        </div>
      `,
      `
        <button class="btn btn-secondary btn-sm" onclick="App.closeModal()">Kembali</button>
        <button class="btn btn-danger btn-sm" onclick="App.executeCustomerCancel('${sid(orderId)}')">
          Konfirmasi Batalkan
        </button>
      `
    );
  },

  executeCustomerCancel(orderId) {
    const reason = document.getElementById("cancel-user-reason")?.value || "";
    const phone = this.session && this.session.no_telp;

    this.runAction(async () => {
      const res = await Api.cancelCustomerOrder(orderId, phone, reason);
      this.closeModal();
      if (res.success) {
        this.showToast("Pesanan Anda telah dibatalkan", "info");
      } else {
        this.showToast(res.error, "error");
      }
      await this.loadScreenData();
    });
  },

  showAdminCancelModal(orderId) {
    this.openModal(
      `Batalkan Pesanan #${esc(orderId)}`,
      `
        <p style="font-size: var(--font-size-body); color: var(--color-text); margin-bottom: 0.875rem;">
          Pesanan yang dibatalkan akan dipindahkan ke Riwayat (tab Batal)
        </p>
        <div class="form-group">
          <label class="form-label" for="cancel-admin-reason">
            Alasan Pembatalan <span class="required">* (Wajib diisi)</span>:
          </label>
          <textarea id="cancel-admin-reason" class="form-textarea" required placeholder="Contoh: Pelanggan tidak merespons konfirmasi WhatsApp selama 24 jam"></textarea>
        </div>
      `,
      `
        <button class="btn btn-secondary btn-sm" onclick="App.closeModal()">Batal</button>
        <button class="btn btn-danger btn-sm" onclick="App.executeAdminCancel('${sid(orderId)}')">
          Batalkan Pesanan
        </button>
      `
    );
  },

  executeAdminCancel(orderId) {
    const reason = document.getElementById("cancel-admin-reason")?.value || "";
    const validation = Logic.validateAdminCancel(reason);
    if (!validation.valid) {
      this.showToast(validation.error, "error");
      return;
    }

    this.runAction(async () => {
      const res = await Api.cancelAdminOrder(orderId, validation.alasan);
      this.closeModal();
      if (res.success) {
        this.showToast(`Pesanan #${orderId} dibatalkan dan dipindahkan ke Riwayat Batal`, "info");
      } else {
        this.showToast(res.error, "error");
      }
      await this.loadScreenData();
    });
  },

  handleSearchInput(e) {
    this.activeFilter.query = e.target.value;
    if (this.refreshFilteredTablesDebounced) {
      this.refreshFilteredTablesDebounced();
    } else {
      this.refreshFilteredTables();
    }
  },

  handleStatusFilter(e) {
    this.activeFilter.status = e.target.value;
    this.refreshFilteredTables();
  },

  handlePaketFilter(e) {
    this.activeFilter.paket = e.target.value;
    this.refreshFilteredTables();
  },

  refreshFilteredTables({ resetPage = true } = {}) {
    if (this.currentScreen === "admin-active") {
      const container = document.getElementById("admin-active-table");
      if (container) {
        if (resetPage) this.activePage = 1;
        container.innerHTML = this.renderAdminActiveTable();
        return;
      }
    }

    if (this.currentScreen === "admin-history") {
      const container = document.getElementById("admin-history-table");
      if (container) {
        if (resetPage) this.historyPage = 1;
        container.innerHTML = this.renderAdminHistoryTable();
        return;
      }
    }

    this.render();
  },

  async handleManualRefresh() {
    this.showToast("Memuat data terbaru", "info");
    await this.loadCatalog({ renderAfter: false });
    await this.loadScreenData();
  }
};

document.addEventListener("DOMContentLoaded", () => {
  App.init();
});
