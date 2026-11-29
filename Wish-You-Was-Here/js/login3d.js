/**
 * login3d.js | Pengontrol Halaman Login Split 3D, Maskot Interaktif, dan Fisika Pegas Motion
 * Mengelola perpindahan panel split (Pelanggan dan Petugas Outlet),
 * pelacakan kursor mata dan kepala 3D via GSAP quickTo, pencahayaan dinamis,
 * transisi masuk pegas Motion, format WhatsApp langsung, pesan error manusiawi,
 * serta pintasan sidik jari perangkat dan login Google
 */

const Login3D = {
  _active: false,
  _mode: "customer",
  _mascotState: "idle",
  _cleanups: [],
  _blinkTimer: null,
  _quick: null,
  _statusResetTimer: null,

  _STATUS_TEXT: {
    idle: "Layanan aktif 24 jam via web",
    watching: "Memastikan data akurat",
    hiding: "Kata sandi terlindungi, mata ditutup",
    peeking: "Mode lihat kata sandi aktif"
  },

  /**
   * Memeriksa preferensi reduced motion pengguna
   * @returns {boolean}
   */
  _isReducedMotion() {
    if (typeof Animations !== "undefined" && typeof Animations.prefersReducedMotion === "function") {
      return Animations.prefersReducedMotion();
    }
    return Boolean(
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  },

  /**
   * Menjalankan animasi berbasis fisika pegas Motion dengan fallback GSAP
   */
  _animateSpring(targets, keyframes, opts = {}) {
    if (!targets || this._isReducedMotion()) return;
    if (typeof window !== "undefined" && window.MotionLib && typeof window.MotionLib.animate === "function") {
      const { animate, spring } = window.MotionLib;
      const stiffness = opts.stiffness || 300;
      const damping = opts.damping || 24;
      const mass = opts.mass || 1;
      const extra = {};
      if (typeof opts.delay === "number") extra.delay = opts.delay;
      try {
        animate(targets, keyframes, { ease: spring({ stiffness, damping, mass }), ...extra });
        return;
      } catch {
        // Fallback ke GSAP jika target atau properti tidak cocok
      }
    }

    if (typeof window !== "undefined" && window.gsap) {
      const gsapProps = {};
      if (keyframes.opacity) gsapProps.opacity = keyframes.opacity[keyframes.opacity.length - 1];
      if (keyframes.y) gsapProps.y = keyframes.y[keyframes.y.length - 1];
      if (keyframes.scale) gsapProps.scale = keyframes.scale[keyframes.scale.length - 1];
      if (typeof opts.delay === "number") gsapProps.delay = opts.delay;
      window.gsap.to(targets, { ...gsapProps, duration: 0.45, ease: "back.out(1.4)" });
    }
  },

  /**
   * Memformat tampilan nomor telepon agar lebih nyaman dibaca
   */
  _formatPhoneReadable(raw) {
    const norm = typeof Logic !== "undefined" ? Logic.normalizePhone(raw) : String(raw || "");
    if (!norm) return "";
    return norm.replace(/(\d{4})(?=\d)/g, "$1-");
  },

  /**
   * Memasang listener, cahaya dinamis, fisika pegas, dan GSAP quickTo pada DOM halaman login split
   * @param {"customer"|"admin"} initialMode
   */
  mount(initialMode = "customer") {
    this.cleanup();

    const card = document.querySelector("#screen .auth-split-card");
    if (!card) return;

    this._active = true;
    this._mode = initialMode === "admin" ? "admin" : "customer";
    card.classList.toggle("is-admin-mode", this._mode === "admin");
    this._syncMobileTabs();
    this.setMascotState("idle");

    // Transisi masuk halus berbasis fisika pegas Motion
    if (!this._isReducedMotion()) {
      this._animateSpring(card, { opacity: [0, 1], y: [18, 0], scale: [0.985, 1] }, { stiffness: 280, damping: 26 });
      const stage = card.querySelector(".mascot-3d-stage");
      if (stage) {
        this._animateSpring(stage, { scale: [0.88, 1], y: [12, 0] }, { stiffness: 320, damping: 20, delay: 0.08 });
      }
      const activePaneSelector = this._mode === "admin" ? ".auth-form-admin .form-group" : ".auth-form-customer .form-group";
      const groups = card.querySelectorAll(activePaneSelector);
      if (groups.length) {
        groups.forEach((grp, idx) => {
          this._animateSpring(grp, { opacity: [0, 1], y: [10, 0] }, { stiffness: 300, damping: 24, delay: 0.06 * idx });
        });
      }
    }

    const headEl = card.querySelector(".mascot-3d-head");
    const pupils = card.querySelectorAll(".mascot-pupil");
    const eyeballs = card.querySelectorAll(".mascot-eyeball");
    const overlayInner = card.querySelector(".auth-overlay-inner");

    if (typeof window !== "undefined" && window.gsap && !this._isReducedMotion() && headEl) {
      const gsap = window.gsap;
      this._quick = {
        headRotY: gsap.quickTo(headEl, "rotationY", { duration: 0.35, ease: "power2.out" }),
        headRotX: gsap.quickTo(headEl, "rotationX", { duration: 0.35, ease: "power2.out" }),
        pupilX: gsap.quickTo(pupils, "x", { duration: 0.22, ease: "power2.out" }),
        pupilY: gsap.quickTo(pupils, "y", { duration: 0.22, ease: "power2.out" }),
        eyeWrapX: gsap.quickTo(eyeballs, "x", { duration: 0.3, ease: "power2.out" }),
        eyeWrapY: gsap.quickTo(eyeballs, "y", { duration: 0.3, ease: "power2.out" })
      };
    }

    const addListener = (target, event, handler, options) => {
      if (!target) return;
      target.addEventListener(event, handler, options);
      this._cleanups.push(() => target.removeEventListener(event, handler, options));
    };

    const lookAtVector = (dx, dy) => {
      if (!this._quick || this._isReducedMotion()) return;
      const cx = Math.max(-1, Math.min(1, dx));
      const cy = Math.max(-1, Math.min(1, dy));
      this._quick.pupilX(cx * 7);
      this._quick.pupilY(cy * 5.5);
      this._quick.eyeWrapX(cx * 2.5);
      this._quick.eyeWrapY(cy * 2.5);
      this._quick.headRotY(cx * 16);
      this._quick.headRotX(-cy * 12);
    };

    const onPointerMove = (e) => {
      if (!this._active || this._isReducedMotion()) return;

      // Pencahayaan dinamis mengikuti kursor pada panel overlay 3D
      if (overlayInner) {
        const oRect = overlayInner.getBoundingClientRect();
        if (oRect.width && oRect.height) {
          const px = Math.max(0, Math.min(100, ((e.clientX - oRect.left) / oRect.width) * 100));
          const py = Math.max(0, Math.min(100, ((e.clientY - oRect.top) / oRect.height) * 100));
          overlayInner.style.setProperty("--spot-x", `${px.toFixed(1)}%`);
          overlayInner.style.setProperty("--spot-y", `${py.toFixed(1)}%`);
        }
      }

      if (this._mascotState === "hiding" || !headEl) return;
      const rect = headEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const normX = (e.clientX - centerX) / Math.max(window.innerWidth * 0.35, 180);
      const normY = (e.clientY - centerY) / Math.max(window.innerHeight * 0.35, 160);
      lookAtVector(normX, normY);
    };

    const onPointerLeave = () => {
      if (!this._active || this._isReducedMotion() || this._mascotState === "hiding") return;
      lookAtVector(0, 0);
    };

    addListener(window, "pointermove", onPointerMove, { passive: true });
    addListener(document, "mouseleave", onPointerLeave);

    // Umpan balik taktil pegas saat tombol ditekan
    card.querySelectorAll(".btn, .btn-shortcut, .btn-overlay-switch").forEach((btn) => {
      addListener(btn, "pointerdown", () => {
        this._animateSpring(btn, { scale: 0.97 }, { stiffness: 520, damping: 28 });
      });
      const resetScale = () => this._animateSpring(btn, { scale: 1 }, { stiffness: 420, damping: 22 });
      addListener(btn, "pointerup", resetScale);
      addListener(btn, "pointerleave", resetScale);
    });

    const passInput = card.querySelector("#login-admin-pass");
    const onPassFocus = () => {
      if (!passInput) return;
      const isVisible = passInput.type === "text";
      this.setMascotState(isVisible ? "peeking" : "hiding");
      if (this._quick && !this._isReducedMotion()) {
        this._quick.headRotX(-6);
        this._quick.headRotY(0);
        if (!isVisible) {
          this._quick.pupilX(0);
          this._quick.pupilY(2);
          this._quick.eyeWrapX(0);
          this._quick.eyeWrapY(0);
        }
      }
    };

    const onPassBlur = () => {
      this.setMascotState("idle");
      lookAtVector(0, 0);
    };

    addListener(passInput, "focus", onPassFocus);
    addListener(passInput, "blur", onPassBlur);
    addListener(passInput, "input", () => this.clearInlineErrors("admin"));

    const custNamaInput = card.querySelector("#login-cust-nama");
    const custPhoneInput = card.querySelector("#login-cust-phone");
    const adminUserInput = card.querySelector("#login-admin-user");
    const phonePreviewEl = card.querySelector("#live-phone-preview");

    const updatePhonePreview = () => {
      if (!phonePreviewEl || !custPhoneInput) return;
      const raw = custPhoneInput.value.trim();
      if (!raw) {
        phonePreviewEl.textContent = "Otomatis dinormalisasi ke awalan 08 agar nota selalu tepat";
        phonePreviewEl.classList.remove("is-ready");
        return;
      }
      const readable = this._formatPhoneReadable(raw);
      phonePreviewEl.textContent = `Format nota digital: ${readable}`;
      phonePreviewEl.classList.add("is-ready");
    };

    if (custPhoneInput) {
      addListener(custPhoneInput, "input", () => {
        updatePhonePreview();
        this.clearInlineErrors("customer");
      });
    }
    if (custNamaInput) {
      addListener(custNamaInput, "input", () => this.clearInlineErrors("customer"));
    }
    if (adminUserInput) {
      addListener(adminUserInput, "input", () => this.clearInlineErrors("admin"));
    }

    [custNamaInput, custPhoneInput, adminUserInput].filter(Boolean).forEach((input) => {
      addListener(input, "focus", () => {
        this.setMascotState("watching");
        const dx = this._mode === "admin" ? 0.55 : -0.55;
        lookAtVector(dx, 0.25);
      });
      addListener(input, "blur", () => {
        window.setTimeout(() => {
          if (!this._active) return;
          if (document.activeElement !== passInput) {
            this.setMascotState("idle");
          }
        }, 20);
      });
    });

    if (!this._isReducedMotion()) {
      this._blinkTimer = window.setInterval(() => {
        if (!this._active || this._mascotState === "hiding") return;
        const rig = card.querySelector(".mascot-3d-rig");
        if (!rig) return;
        rig.classList.add("is-blinking");
        window.setTimeout(() => {
          rig.classList.remove("is-blinking");
        }, 150);
      }, 3800);
    }
  },

  /**
   * Berpindah antar panel Pelanggan dan Petugas dengan animasi split mulus tanpa reload DOM
   * @param {"customer"|"admin"} mode
   * @param {{ updateUrl?: boolean }} options
   */
  setMode(mode, { updateUrl = true } = {}) {
    const target = mode === "admin" ? "admin" : "customer";
    this._mode = target;

    const card = document.querySelector("#screen .auth-split-card");
    if (!card) return;

    const passInput = card.querySelector("#login-admin-pass");
    if (passInput && document.activeElement === passInput && target === "customer") {
      passInput.blur();
    }

    this.clearInlineErrors();
    card.classList.toggle("is-admin-mode", target === "admin");
    this._syncMobileTabs();
    this.setMascotState("idle");

    if (this._quick && !this._isReducedMotion()) {
      this._quick.headRotY(0);
      this._quick.headRotX(0);
      this._quick.pupilX(0);
      this._quick.pupilY(0);
      this._quick.eyeWrapX(0);
      this._quick.eyeWrapY(0);
    }

    if (updateUrl && typeof App !== "undefined") {
      const targetScreen = target === "admin" ? "login-admin" : "login";
      const targetHash = target === "admin" ? "#/login/admin" : "#/login";
      App.currentScreen = targetScreen;
      if (location.hash !== targetHash && typeof history !== "undefined" && history.replaceState) {
        history.replaceState(null, "", targetHash);
      }
    }

    window.setTimeout(() => {
      if (!this._active) return;
      const firstInput = target === "admin"
        ? card.querySelector("#login-admin-user")
        : card.querySelector("#login-cust-nama");
      if (firstInput && typeof firstInput.focus === "function") {
        firstInput.focus({ preventScroll: true });
      }
    }, 350);
  },

  _syncMobileTabs() {
    const card = document.querySelector("#screen .auth-split-card");
    if (!card) return;
    const custTab = card.querySelector('[data-auth-tab="customer"]');
    const adminTab = card.querySelector('[data-auth-tab="admin"]');

    if (custTab) {
      const active = this._mode === "customer";
      custTab.classList.toggle("active", active);
      custTab.setAttribute("aria-selected", active ? "true" : "false");
    }
    if (adminTab) {
      const active = this._mode === "admin";
      adminTab.classList.toggle("active", active);
      adminTab.setAttribute("aria-selected", active ? "true" : "false");
    }
  },

  /**
   * Mengatur ekspresi dan posisi tangan 3D maskot
   * @param {"idle"|"watching"|"hiding"|"peeking"} state
   */
  setMascotState(state) {
    this._mascotState = state;
    const card = document.querySelector("#screen .auth-split-card");
    if (!card) return;

    const rig = card.querySelector(".mascot-3d-rig");
    if (rig) {
      rig.classList.remove("is-watching", "is-hiding", "is-peeking");
      if (state === "watching") rig.classList.add("is-watching");
      if (state === "hiding") rig.classList.add("is-hiding");
      if (state === "peeking") rig.classList.add("is-peeking");
    }

    const pill = card.querySelector(".mascot-status-pill");
    if (pill && this._STATUS_TEXT[state]) {
      pill.textContent = this._STATUS_TEXT[state];
    }
  },

  /**
   * Menampilkan pesan kesalahan yang ramah dan jelas di dalam panel formulir aktif
   * @param {"customer"|"admin"} mode
   * @param {string} message
   */
  showInlineError(mode, message) {
    const targetId = mode === "admin" ? "auth-admin-error" : "auth-cust-error";
    const box = document.getElementById(targetId);
    if (!box) return;

    const safeMsg = typeof Logic !== "undefined" ? Logic.escapeHtml(message) : String(message || "");
    box.innerHTML = `<i data-lucide="alert-circle"></i><span>${safeMsg}</span>`;
    box.hidden = false;

    if (typeof window !== "undefined" && window.lucide) {
      window.lucide.createIcons();
    }

    this._animateSpring(box, { opacity: [0, 1], y: [-6, 0], scale: [0.97, 1] }, { stiffness: 360, damping: 24 });
    this.shakeError();
  },

  /**
   * Menghapus pesan error inline saat pengguna mulai memperbaiki input
   * @param {"customer"|"admin"|null} mode
   */
  clearInlineErrors(mode = null) {
    const ids = mode === "admin"
      ? ["auth-admin-error"]
      : mode === "customer"
        ? ["auth-cust-error"]
        : ["auth-cust-error", "auth-admin-error"];

    ids.forEach((id) => {
      const box = document.getElementById(id);
      if (box && !box.hidden) {
        box.hidden = true;
        box.innerHTML = "";
      }
    });
  },

  /**
   * Jalan pintas masuk pelanggan menggunakan profil sidik jari / perangkat tersimpan
   */
  handleBiometricShortcut() {
    this.clearInlineErrors("customer");
    const saved = typeof Api !== "undefined" ? Api.getCustomerDeviceProfile() : null;

    if (!saved) {
      this.showInlineError(
        "customer",
        "Belum ada profil tersimpan di perangkat ini, masuk sekali dengan nama dan WhatsApp agar sidik jari aktif berikutnya"
      );
      const namaInput = document.getElementById("login-cust-nama");
      if (namaInput) namaInput.focus({ preventScroll: true });
      return;
    }

    const stage = document.querySelector("#screen .mascot-3d-stage");
    if (stage) {
      this._animateSpring(stage, { scale: [1, 1.08, 1] }, { stiffness: 420, damping: 18 });
    }

    if (typeof App !== "undefined" && typeof App.completeCustomerLogin === "function") {
      App.completeCustomerLogin(saved, { viaShortcut: true });
    }
  },

  /**
   * Jalan pintas masuk petugas outlet menggunakan Google OAuth Supabase
   */
  async handleGoogleShortcut() {
    this.clearInlineErrors("admin");
    const btn = document.getElementById("shortcut-google-btn");
    if (btn) btn.disabled = true;

    try {
      await Api.loginAdminWithGoogle();
    } catch (err) {
      this.showInlineError(
        "admin",
        err && err.message ? err.message : "Login Google belum tersedia saat ini, gunakan nama akun dan kata sandi"
      );
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  /**
   * Mengubah visibilitas kata sandi petugas sambil membuat maskot mengintip atau menutup mata
   */
  togglePasswordVisibility() {
    const passInput = document.getElementById("login-admin-pass");
    const btn = document.getElementById("toggle-admin-pass");
    if (!passInput || !btn) return;

    const showText = passInput.type === "password";
    passInput.type = showText ? "text" : "password";
    btn.setAttribute("aria-pressed", showText ? "true" : "false");
    btn.setAttribute("aria-label", showText ? "Sembunyikan kata sandi" : "Lihat kata sandi");
    btn.innerHTML = `<i data-lucide="${showText ? "eye-off" : "eye"}"></i>`;

    if (typeof window !== "undefined" && window.lucide) {
      window.lucide.createIcons();
    }

    this.setMascotState(showText ? "peeking" : "hiding");
    if (typeof passInput.focus === "function") {
      passInput.focus({ preventScroll: true });
    }
  },

  /**
   * Memberi umpan balik gelengan cepat pada maskot 3D saat validasi atau login gagal
   */
  shakeError() {
    if (!this._active) return;
    const card = document.querySelector("#screen .auth-split-card");
    if (!card) return;

    const pill = card.querySelector(".mascot-status-pill");
    if (pill) {
      pill.textContent = "Periksa kembali data masuk Anda";
      if (this._statusResetTimer) clearTimeout(this._statusResetTimer);
      this._statusResetTimer = window.setTimeout(() => {
        if (!this._active) return;
        const currentPill = document.querySelector("#screen .mascot-status-pill");
        if (currentPill) {
          currentPill.textContent = this._STATUS_TEXT[this._mascotState] || this._STATUS_TEXT.idle;
        }
      }, 2400);
    }

    if (this._isReducedMotion() || typeof window === "undefined" || !window.gsap) return;
    const rig = card.querySelector(".mascot-3d-rig");
    if (!rig) return;

    window.gsap.fromTo(
      rig,
      { x: 0 },
      { x: 8, duration: 0.07, repeat: 5, yoyo: true, ease: "power1.inOut", clearProps: "x" }
    );
  },

  /**
   * Membersihkan seluruh event listener dan timer saat berpindah layar
   */
  cleanup() {
    this._cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // Abaikan error pelepasan listener
      }
    });
    this._cleanups = [];

    if (this._blinkTimer) {
      clearInterval(this._blinkTimer);
      this._blinkTimer = null;
    }
    if (this._statusResetTimer) {
      clearTimeout(this._statusResetTimer);
      this._statusResetTimer = null;
    }
    this._active = false;
    this._quick = null;
    this._mascotState = "idle";
  }
};
