// Language switcher + polite non-blocking language hint bar for photoborder.net.
// Never forces a redirect on Googlebot or crawlers; only offers a 1-click banner for humans on /.
(function () {
  "use strict";

  document.addEventListener("DOMContentLoaded", function () {
    var select = document.querySelector(".lang-select");
    if (select) {
      select.addEventListener("change", function () {
        if (select.value) {
          try { localStorage.setItem("pb_lang_choice", select.value); } catch (e) {}
          window.location.href = select.value;
        }
      });
    }

    var banner = document.getElementById("pb-lang-banner");
    if (!banner) return;
    try {
      if (localStorage.getItem("pb_lang_dismissed")) return;
    } catch (e) {}

    var map = {};
    try {
      map = JSON.parse(banner.getAttribute("data-lang-map") || "{}");
    } catch (e) {}

    function normalize(tag) {
      if (!tag) return null;
      var t = tag.toLowerCase();
      if (t === "zh" || t.indexOf("zh-hans") === 0 || t === "zh-cn" || t === "zh-sg") return "zh-Hans";
      if (t.indexOf("zh") === 0) return "zh-Hant";
      if (t.indexOf("pt") === 0) return "pt-BR";
      if (t.indexOf("es-") === 0 && t !== "es-es") return "es-MX";
      var base = t.split("-")[0];
      return map[base] ? base : null;
    }

    var prefs = navigator.languages || [navigator.language];
    var match = null;
    for (var i = 0; i < prefs.length; i++) {
      var code = normalize(prefs[i]);
      if (code && code !== "en" && map[code]) {
        match = map[code];
        break;
      }
    }
    if (!match) return;

    var link = banner.querySelector("a");
    var closeBtn = banner.querySelector("button");
    if (link) {
      link.href = match.url;
      link.textContent = match.label;
    }
    banner.hidden = false;
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        banner.hidden = true;
        try { localStorage.setItem("pb_lang_dismissed", "1"); } catch (e) {}
      });
    }
  });
})();
