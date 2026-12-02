/* Home page only: the hero's mini reader, scroll reveals, stat count-up, and
 * hiding the page's sections while someone searches. Tap-to-translate, audio and
 * level progress come from reader.js like on every other page; this file only
 * adds what is specific to the home layout. Everything renders fine without it. */
(function () {
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var demo = document.getElementById("hm-demo");

  /* ---- mini reader: pinyin / English toggles scoped to the demo card ---- */
  if (demo) {
    demo.querySelectorAll(".hm-tg").forEach(function (b) {
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        var k = b.getAttribute("data-tg");
        var on = !b.classList.contains("on");
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
        demo.classList.toggle(k === "py" ? "no-py" : "show-en", k === "py" ? !on : on);
        stopTour();
      });
    });

    /* idle "tour": until the visitor touches the card, a soft highlight walks over
       the words and a small gloss shows what tapping would tell them. */
    var words = Array.prototype.slice.call(demo.querySelectorAll(".w"));
    var gloss = document.getElementById("hm-gloss");
    var hint = document.getElementById("hm-hint");
    var ti = 0, tour = null;
    function showGloss(w) {
      words.forEach(function (x) { x.classList.remove("hm-tour"); });
      if (!w) { gloss.classList.remove("on"); return; }
      w.classList.add("hm-tour");
      gloss.innerHTML = "<b>" + w.getAttribute("data-zh") + "</b><i>" + w.getAttribute("data-py") +
        "</i><span>" + w.getAttribute("data-en") + "</span>";
      var r = w.getBoundingClientRect(), d = demo.getBoundingClientRect();
      var left = r.left - d.left + r.width / 2;
      gloss.style.left = Math.max(90, Math.min(d.width - 90, left)) + "px";
      gloss.style.top = (r.bottom - d.top + 8) + "px";
      gloss.classList.add("on");
    }
    function stopTour() {
      if (tour) { clearInterval(tour); tour = null; }
      showGloss(null);
    }
    if (!reduce && words.length && window.matchMedia("(hover: hover)").matches) {
      var picks = words.filter(function (w) { return (w.getAttribute("data-zh") || "").length >= 2; });
      if (picks.length < 3) picks = words;
      setTimeout(function () {
        if (tour === false) return;
        showGloss(picks[0]);
        tour = setInterval(function () {
          if (document.hidden) return;
          ti = (ti + 1) % picks.length;
          showGloss(picks[ti]);
        }, 2600);
      }, 1400);
    }
    demo.addEventListener("pointerdown", function () {
      stopTour(); tour = false;
      if (hint) hint.classList.add("done");
    });
  }

  /* ---- search: reader.js filters the cards; here the rest of the page steps aside ---- */
  var search = document.getElementById("search");
  if (search) {
    search.addEventListener("input", function () {
      document.body.classList.toggle("hm-searching", !!search.value.trim());
    });
  }

  /* ---- count-up for the hero numbers and reveal-on-scroll ---- */
  if (reduce || !("IntersectionObserver" in window)) return;
  document.querySelectorAll(".hm-stat b[data-count]").forEach(function (b) {
    var n = +b.getAttribute("data-count"), t0 = null;
    function step(ts) {
      if (!t0) t0 = ts;
      var p = Math.min(1, (ts - t0) / 1100);
      b.textContent = Math.round(n * (1 - Math.pow(1 - p, 3))).toLocaleString("en-US");
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });
  var els = document.querySelectorAll(".hm-sec, .videos-home");
  els.forEach(function (el) {
    var r = el.getBoundingClientRect();
    if (r.top > window.innerHeight) el.classList.add("hm-rv");
  });
  var io = new IntersectionObserver(function (en) {
    en.forEach(function (e) {
      if (!e.isIntersecting) return;
      e.target.classList.add("hm-in");
      io.unobserve(e.target);
    });
  }, { rootMargin: "0px 0px -10% 0px", threshold: 0.05 });
  els.forEach(function (el) { if (el.classList.contains("hm-rv")) io.observe(el); });
})();
