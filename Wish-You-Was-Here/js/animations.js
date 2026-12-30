/**
 * animations.js | Lapisan Animasi GSAP, Fisika Pegas Motion, Scroll Velocity, dan Aksesibilitas Gerak
 * Mengelola video latar fullscreen, SplitText hero reveal, marquee reaktif kecepatan gulir,
 * efek teks (Blur In, Highlighter Wipe, Counting, ScrambleTextPlugin),
 * 3D tilt, parallax, overlapping section, pinned 3D drum mesin cuci,
 * dan horizontal scroll alur pemesanan dengan dukungan prefers-reduced-motion
 */

const Animations = {
  _ctx: null,
  _heroRevealPlayed: false,
  _registered: false,
  _mediaQuery: null,
  _currentScreen: "home",
  _springCleanup: null,

  /**
   * Memeriksa preferensi reduced motion pengguna di OS atau browser
   * @returns {boolean}
   */
  prefersReducedMotion() {
    return Boolean(
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  },

  /**
   * Mendaftarkan plugin GSAP sekali dan memantau perubahan preferensi reduced motion
   */
  init() {
    if (typeof window === "undefined" || !window.gsap) return;

    if (!this._registered) {
      const plugins = [
        window.ScrollTrigger,
        window.SplitText,
        window.ScrambleTextPlugin
      ].filter(Boolean);

      if (plugins.length > 0) {
        window.gsap.registerPlugin(...plugins);
      }
      this._registered = true;
    }

    if (!this._mediaQuery && window.matchMedia) {
      this._mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      const handleMotionChange = () => {
        if (this.prefersReducedMotion()) {
          this.cleanup();
          const root = document.getElementById("screen");
          if (root) this._mountHeroBgVideo(root);
        } else {
          this.mount(this._currentScreen);
        }
      };

      if (typeof this._mediaQuery.addEventListener === "function") {
        this._mediaQuery.addEventListener("change", handleMotionChange);
      } else if (typeof this._mediaQuery.addListener === "function") {
        this._mediaQuery.addListener(handleMotionChange);
      }
    }
  },

  /**
   * Membersihkan konteks GSAP, ScrollTrigger, matchMedia, dan listener pegas sebelum render ulang
   */
  cleanup() {
    if (typeof this._springCleanup === "function") {
      this._springCleanup();
      this._springCleanup = null;
    }
    if (this._ctx) {
      this._ctx.revert();
      this._ctx = null;
    }
  },

  /**
   * Memasang animasi untuk layar aktif saat ini
   * @param {string} screenName
   */
  mount(screenName = "home") {
    this._currentScreen = screenName;
    this.cleanup();
    this.init();

    const root = document.getElementById("screen");
    if (!root) return;

    this._mountHeroBgVideo(root);

    if (typeof window === "undefined" || !window.gsap || this.prefersReducedMotion()) {
      return;
    }

    const gsap = window.gsap;
    const ctx = gsap.context(() => {
      this._mountHeroReveal(root, screenName, gsap);
      const marqueeHandle = this._mountMarquee(root, gsap);
      const cleanupTilt = this._mount3DTiltCards(root, gsap);
      this._mountTextEffects(root, gsap);
      this._mountParallax(root, gsap);
      this._mountHeroOverlapDepth(root, gsap);
      this._mountPinnedWasher(root, gsap);
      this._mountHorizontalFlow(root, gsap);
      this._mountScrollVelocity(root, gsap, marqueeHandle ? marqueeHandle.tween : null);
      this._mountSectionScramble(root, gsap);
      this._mountMotionSprings(root);

      if (window.ScrollTrigger) {
        requestAnimationFrame(() => {
          if (this._ctx && window.ScrollTrigger) {
            window.ScrollTrigger.refresh();
          }
        });
      }

      return () => {
        if (marqueeHandle && typeof marqueeHandle.cleanup === "function") marqueeHandle.cleanup();
        if (typeof cleanupTilt === "function") cleanupTilt();
      };
    }, root);

    this._ctx = ctx;
  },

  /**
   * Menghentikan video latar secara otomatis bila pengguna memilih reduced motion
   */
  _mountHeroBgVideo(root) {
    const video = root.querySelector(".hero-bg-video");
    if (!video) return;

    if (this.prefersReducedMotion()) {
      video.pause();
    } else if (video.paused) {
      const p = video.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {});
      }
    }
  },

  /**
   * 1. SplitText Reveal untuk judul hero (huruf naik berurutan dari bawah, sekali saja)
   */
  _mountHeroReveal(root, screenName, gsap) {
    if (screenName !== "home" || this._heroRevealPlayed) return;

    const heroTitle = root.querySelector(".hero-title");
    if (!heroTitle || !window.SplitText) return;

    this._heroRevealPlayed = true;
    const fontsReady = document.fonts && document.fonts.ready
      ? document.fonts.ready
      : Promise.resolve();

    fontsReady.then(() => {
      if (!heroTitle.isConnected || this.prefersReducedMotion() || !this._ctx) return;

      this._ctx.add(() => {
        const split = window.SplitText.create(heroTitle, {
          type: "words,chars",
          mask: "words"
        });

        gsap.from(split.chars, {
          yPercent: 115,
          opacity: 0,
          duration: 0.65,
          stagger: 0.035,
          ease: "power3.out",
          onComplete: () => {
            split.revert();
          }
        });
      });
    });
  },

  /**
   * 2. Marquee satu baris teks besar berjalan lambat ke samping tanpa putus
   */
  _mountMarquee(root, gsap) {
    const track = root.querySelector("[data-marquee-track]");
    if (!track) return null;

    const marqueeTween = gsap.to(track, {
      xPercent: -50,
      duration: 30,
      ease: "none",
      repeat: -1
    });

    const container = track.closest(".wywh-marquee");
    if (!container) return { tween: marqueeTween, cleanup: null };

    const onPause = () => marqueeTween.pause();
    const onResume = () => marqueeTween.resume();

    container.addEventListener("mouseenter", onPause);
    container.addEventListener("mouseleave", onResume);

    return {
      tween: marqueeTween,
      cleanup: () => {
        container.removeEventListener("mouseenter", onPause);
        container.removeEventListener("mouseleave", onResume);
      }
    };
  },

  /**
   * 3. Efek teks pendukung (Blur In, Highlighter Wipe, dan Counting angka metrik)
   */
  _mountTextEffects(root, gsap) {
    root.querySelectorAll("[data-blur-in]").forEach((el) => {
      if (window.ScrollTrigger) {
        gsap.fromTo(
          el,
          { opacity: 0, y: 12, filter: "blur(8px)" },
          {
            opacity: 1,
            y: 0,
            filter: "blur(0px)",
            duration: 0.75,
            ease: "power2.out",
            clearProps: "filter,transform",
            scrollTrigger: { trigger: el, start: "top 92%", once: true }
          }
        );
      } else {
        gsap.fromTo(
          el,
          { opacity: 0, y: 12, filter: "blur(8px)" },
          { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.75, ease: "power2.out", clearProps: "filter,transform" }
        );
      }
    });

    root.querySelectorAll("[data-highlighter]").forEach((el) => {
      const bg = el.querySelector(".hl-wipe-bg");
      if (!bg) return;
      if (window.ScrollTrigger) {
        gsap.fromTo(
          bg,
          { scaleX: 0 },
          {
            scaleX: 1,
            duration: 0.85,
            delay: 0.25,
            ease: "power3.out",
            scrollTrigger: { trigger: el, start: "top 94%", once: true }
          }
        );
      } else {
        gsap.fromTo(bg, { scaleX: 0 }, { scaleX: 1, duration: 0.85, ease: "power3.out" });
      }
    });

    root.querySelectorAll("[data-count-to]").forEach((el) => {
      const targetVal = Number(el.dataset.countTo);
      if (Number.isNaN(targetVal)) return;

      const counter = { val: 0 };
      const tweenConfig = {
        val: targetVal,
        duration: 1.15,
        ease: "power2.out",
        snap: { val: 1 },
        onUpdate: () => {
          el.textContent = String(Math.round(counter.val));
        }
      };

      if (window.ScrollTrigger) {
        tweenConfig.scrollTrigger = { trigger: el, start: "top 94%", once: true };
      }
      gsap.to(counter, tweenConfig);
    });
  },

  /**
   * 4. Efek 3D Tilt halus mengikuti kursor pada kartu desktop
   */
  _mount3DTiltCards(root, gsap) {
    if (!window.matchMedia || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      return null;
    }

    const cards = root.querySelectorAll("[data-tilt-card]");
    if (!cards.length) return null;

    const cleanups = [];
    cards.forEach((card) => {
      gsap.set(card, { transformPerspective: 900, transformStyle: "preserve-3d" });
      const rotX = gsap.quickTo(card, "rotationX", { duration: 0.35, ease: "power2.out" });
      const rotY = gsap.quickTo(card, "rotationY", { duration: 0.35, ease: "power2.out" });

      const onMove = (e) => {
        const rect = card.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        rotY(nx * 5);
        rotX(-ny * 5);
      };

      const onLeave = () => {
        rotX(0);
        rotY(0);
      };

      card.addEventListener("pointermove", onMove, { passive: true });
      card.addEventListener("pointerleave", onLeave);
      cleanups.push(() => {
        card.removeEventListener("pointermove", onMove);
        card.removeEventListener("pointerleave", onLeave);
      });
    });

    return () => cleanups.forEach((fn) => fn());
  },

  /**
   * 5. Lapisan Parallax multi-kedalaman pada gelembung 3D di hero fullscreen
   */
  _mountParallax(root, gsap) {
    if (!window.ScrollTrigger) return;
    const heroShell = root.querySelector(".hero-fullscreen-video");
    if (!heroShell) return;

    root.querySelectorAll("[data-parallax]").forEach((el) => {
      const shift = Number(el.dataset.parallax || 0);
      if (!shift) return;

      gsap.to(el, {
        y: shift,
        ease: "none",
        scrollTrigger: {
          trigger: heroShell,
          start: "top top",
          end: "bottom top",
          scrub: 1
        }
      });
    });
  },

  /**
   * 6. Kedalaman ruang video latar dan konten hero saat lembar section pertama menumpuk ke atas
   */
  _mountHeroOverlapDepth(root, gsap) {
    if (!window.ScrollTrigger) return;
    const hero = root.querySelector(".hero-fullscreen-video");
    const bgVideo = root.querySelector(".hero-bg-video");
    const heroInner = root.querySelector(".hero-fullscreen-inner");
    const sheet = root.querySelector(".overlap-sheet-light");

    if (!hero || !sheet) return;

    if (bgVideo) {
      gsap.to(bgVideo, {
        yPercent: 14,
        scale: 1.08,
        ease: "none",
        scrollTrigger: {
          trigger: hero,
          start: "top top",
          end: "bottom top",
          scrub: true
        }
      });
    }

    if (heroInner) {
      gsap.to(heroInner, {
        y: -26,
        opacity: 0.45,
        scale: 0.97,
        ease: "none",
        scrollTrigger: {
          trigger: sheet,
          start: "top bottom",
          end: "top 35%",
          scrub: true
        }
      });
    }
  },

  /**
   * 7. Velocity Scroll: mempercepat marquee dan memiringkan kartu elastis sesuai kecepatan gulir
   */
  _mountScrollVelocity(root, gsap, marqueeTween) {
    if (!window.ScrollTrigger) return;

    const skewTargets = root.querySelectorAll(".craft-card-3d, .pricelist-board");
    const skewSetters = Array.from(skewTargets).map((el) =>
      gsap.quickTo(el, "skewY", { duration: 0.35, ease: "power3.out" })
    );

    const clampSkew = gsap.utils.clamp(-2.5, 2.5);
    let relaxTimer = null;

    window.ScrollTrigger.create({
      start: 0,
      end: "max",
      onUpdate: (self) => {
        const velocity = self.getVelocity();
        const speedAbs = Math.abs(velocity);

        if (marqueeTween) {
          const boost = 1 + Math.min(speedAbs / 550, 3);
          gsap.to(marqueeTween, { timeScale: boost, duration: 0.25, overwrite: true });
        }

        if (skewSetters.length) {
          const skewVal = clampSkew(velocity / -450);
          skewSetters.forEach((setSkew) => setSkew(skewVal));
        }

        clearTimeout(relaxTimer);
        relaxTimer = setTimeout(() => {
          if (marqueeTween) {
            gsap.to(marqueeTween, { timeScale: 1, duration: 0.65, ease: "power2.out", overwrite: true });
          }
          skewSetters.forEach((setSkew) => setSkew(0));
        }, 120);
      }
    });
  },

  /**
   * 8. Fisika Pegas Motion (Framer Motion Vanilla) pada metrik, tombol utama, dan kartu alur
   */
  _mountMotionSprings(root) {
    const attach = () => {
      if (!window.MotionLib || this.prefersReducedMotion()) return;
      const { animate, spring } = window.MotionLib;
      const cleanups = [];

      root.querySelectorAll(".hero-metric-card, .home-cta-banner .btn-primary, .hero-actions .btn").forEach((el) => {
        const onDown = () => {
          animate(el, { scale: 0.96 }, { ease: spring({ stiffness: 520, damping: 26 }) });
        };
        const onUp = () => {
          animate(el, { scale: 1 }, { ease: spring({ stiffness: 380, damping: 20 }) });
        };
        el.addEventListener("pointerdown", onDown);
        el.addEventListener("pointerup", onUp);
        el.addEventListener("pointerleave", onUp);
        cleanups.push(() => {
          el.removeEventListener("pointerdown", onDown);
          el.removeEventListener("pointerup", onUp);
          el.removeEventListener("pointerleave", onUp);
        });
      });

      this._springCleanup = () => cleanups.forEach((fn) => fn());
    };

    if (window.MotionLib) {
      attach();
    } else {
      window.addEventListener("motionlib:ready", attach, { once: true });
    }
  },

  /**
   * 9. Pinned 3D Mesin Cuci Front-Load yang berputar dan tersinkron saat digulir
   */
  _mountPinnedWasher(root, gsap) {
    if (!window.ScrollTrigger) return;

    const section = root.querySelector("#pinned-craft-section");
    const stageCol = root.querySelector(".pinned-stage-col");
    const stepsCol = root.querySelector(".pinned-steps-col");
    const drum = root.querySelector("[data-washer-drum]");
    const washerCard = root.querySelector(".washer-3d-card");
    const badgeEl = root.querySelector("[data-washer-badge]");
    const captionEl = root.querySelector("[data-washer-caption]");
    const stepCards = Array.from(root.querySelectorAll("[data-craft-step]"));

    if (!section || !stageCol || !stepsCol || !drum) return;

    const bubbleGroup = drum.querySelector(".washer-3d-bubbles");
    if (bubbleGroup) {
      gsap.to(bubbleGroup, {
        rotation: 360,
        duration: 18,
        ease: "none",
        repeat: -1
      });
    }

    const activateStep = (card) => {
      stepCards.forEach((c) => c.classList.toggle("is-active", c === card));
      if (badgeEl && card.dataset.craftBadge) {
        badgeEl.textContent = card.dataset.craftBadge;
      }
      if (captionEl && card.dataset.craftCaption) {
        captionEl.textContent = card.dataset.craftCaption;
      }
    };

    stepCards.forEach((card) => {
      window.ScrollTrigger.create({
        trigger: card,
        start: "top 58%",
        end: "bottom 42%",
        onEnter: () => activateStep(card),
        onEnterBack: () => activateStep(card)
      });
    });

    const mm = gsap.matchMedia();
    mm.add("(min-width: 900px) and (prefers-reduced-motion: no-preference)", () => {
      window.ScrollTrigger.create({
        trigger: section,
        start: "top 96px",
        endTrigger: stepsCol,
        end: "bottom bottom",
        pin: stageCol,
        pinSpacing: false
      });

      gsap.to(drum, {
        rotation: 540,
        ease: "none",
        scrollTrigger: {
          trigger: stepsCol,
          start: "top 75%",
          end: "bottom bottom",
          scrub: 1
        }
      });

      if (washerCard) {
        gsap.fromTo(
          washerCard,
          { rotationY: -7 },
          {
            rotationY: 7,
            ease: "none",
            scrollTrigger: {
              trigger: stepsCol,
              start: "top 80%",
              end: "bottom bottom",
              scrub: 1.2
            }
          }
        );
      }
    });
  },

  /**
   * 10. Horizontal Scroll Alur Pemesanan 4 Langkah di desktop (sentuh geser di mobile)
   */
  _mountHorizontalFlow(root, gsap) {
    if (!window.ScrollTrigger) return;

    const section = root.querySelector("#horizontal-flow-section");
    const viewport = root.querySelector("[data-hscroll-viewport]");
    const track = root.querySelector("[data-hscroll-track]");
    const progressFill = root.querySelector("[data-hscroll-progress]");

    if (!section || !viewport || !track) return;

    const mm = gsap.matchMedia();
    mm.add("(min-width: 900px) and (prefers-reduced-motion: no-preference)", () => {
      const getDistance = () => Math.max(0, track.scrollWidth - viewport.clientWidth);
      if (getDistance() <= 0) return;

      gsap.to(track, {
        x: () => -getDistance(),
        ease: "none",
        scrollTrigger: {
          trigger: section,
          start: "top 88px",
          end: () => `+=${Math.max(getDistance(), 420)}`,
          pin: true,
          scrub: 1,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            if (progressFill) {
              progressFill.style.transform = `scaleX(${self.progress})`;
            }
          }
        }
      });
    });
  },

  /**
   * 11. ScrambleTextPlugin untuk judul section saat terlihat di viewport
   */
  _mountSectionScramble(root, gsap) {
    if (!window.ScrambleTextPlugin || !window.ScrollTrigger) return;

    const headings = root.querySelectorAll("[data-scramble]");
    if (!headings.length) return;

    headings.forEach((el) => {
      const originalText = (el.textContent || "").trim();
      if (!originalText) return;

      window.ScrollTrigger.create({
        trigger: el,
        start: "top 92%",
        once: true,
        onEnter: () => {
          gsap.to(el, {
            duration: 0.85,
            ease: "none",
            scrambleText: {
              text: originalText,
              chars: "upperAndLowerCase",
              revealDelay: 0.15,
              speed: 0.45
            }
          });
        }
      });
    });
  }
};
