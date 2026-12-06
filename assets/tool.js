// PhotoBorder Browser-Local EXIF White Border / Polaroid / Instagram Tool
// 100% client-side HTML5 Canvas + zero-dependency JPEG EXIF reader. Photos never leave the device.
(function () {
  "use strict";

  var appEl = document.getElementById("pb-tool");
  if (!appEl) return;

  var modeDefault = appEl.getAttribute("data-mode") || "classic";
  var sampleUrl = appEl.getAttribute("data-sample") || "/assets/sample-photo.jpg";
  var i18n = {};
  try {
    i18n = JSON.parse(document.getElementById("pb-tool-i18n").textContent);
  } catch (e) {}

  // ---------- Zero-dependency JPEG APP1 EXIF Parser ----------
  function readAscii(view, start, length) {
    var out = "";
    var end = Math.min(view.byteLength, start + length);
    for (var i = start; i < end; i++) {
      var c = view.getUint8(i);
      if (c === 0) break;
      out += String.fromCharCode(c);
    }
    return out.trim();
  }

  function readRational(view, offset, little) {
    if (offset + 8 > view.byteLength) return null;
    var num = view.getUint32(offset, little);
    var den = view.getUint32(offset + 4, little);
    if (!den) return null;
    return num / den;
  }

  function readIFD(view, tiffStart, ifdOffset, little, tags) {
    var abs = tiffStart + ifdOffset;
    if (abs + 2 > view.byteLength) return {};
    var count = view.getUint16(abs, little);
    var res = {};
    for (var i = 0; i < count; i++) {
      var entry = abs + 2 + i * 12;
      if (entry + 12 > view.byteLength) break;
      var tag = view.getUint16(entry, little);
      if (!tags[tag]) continue;
      var type = view.getUint16(entry + 2, little);
      var num = view.getUint32(entry + 4, little);
      var valOffset = entry + 8;
      var key = tags[tag];

      if (type === 2) { // ASCII
        var off = num > 4 ? tiffStart + view.getUint32(valOffset, little) : valOffset;
        res[key] = readAscii(view, off, num);
      } else if (type === 3) { // SHORT
        res[key] = view.getUint16(valOffset, little);
      } else if (type === 4) { // LONG
        res[key] = view.getUint32(valOffset, little);
      } else if (type === 5) { // RATIONAL
        var rOff = tiffStart + view.getUint32(valOffset, little);
        res[key] = readRational(view, rOff, little);
      }
    }
    return res;
  }

  function parseExif(buffer) {
    var view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xFFD8) return null;
    var offset = 2;
    while (offset + 4 < view.byteLength) {
      var marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xFFE1) { // APP1
        var size = view.getUint16(offset, false);
        if (readAscii(view, offset + 2, 4) === "Exif") {
          var tiffStart = offset + 8;
          if (tiffStart + 8 > view.byteLength) return null;
          var little = view.getUint16(tiffStart, false) === 0x4949;
          if (view.getUint16(tiffStart + 2, little) !== 0x002A) return null;
          var firstIFD = view.getUint32(tiffStart + 4, little);
          var ifd0 = readIFD(view, tiffStart, firstIFD, little, {
            0x010F: "make",
            0x0110: "model",
            0x0112: "orientation",
            0x8769: "exifOffset"
          });
          var exif = {};
          if (ifd0.exifOffset) {
            exif = readIFD(view, tiffStart, ifd0.exifOffset, little, {
              0x829A: "exposureTime",
              0x829D: "fNumber",
              0x8827: "iso",
              0x9003: "dateTime",
              0x920A: "focalLength",
              0xA405: "focal35",
              0xA434: "lensModel"
            });
          }
          return Object.assign({}, ifd0, exif);
        }
        offset += size;
      } else if ((marker & 0xFF00) !== 0xFF00) {
        break;
      } else {
        offset += view.getUint16(offset, false);
      }
    }
    return null;
  }

  function formatExif(raw) {
    if (!raw) return { camera: "", lens: "", specs: "", date: "", hasAny: false };
    var make = (raw.make || "").trim();
    var model = (raw.model || "").trim();
    var camera = model;
    if (make && model) {
      camera = model.toLowerCase().indexOf(make.toLowerCase()) === 0 ? model : (make + " " + model);
    } else if (make) {
      camera = make;
    }

    var parts = [];
    var fl = raw.focal35 || raw.focalLength;
    if (fl && fl > 0) {
      parts.push((Math.abs(fl - Math.round(fl)) < 0.05 ? Math.round(fl) : fl.toFixed(1)) + "mm");
    }
    if (raw.fNumber && raw.fNumber > 0) {
      var fn = raw.fNumber >= 10 ? raw.fNumber.toFixed(0) : raw.fNumber.toFixed(1).replace(/\.0$/, "");
      parts.push("f/" + fn);
    }
    if (raw.exposureTime && raw.exposureTime > 0) {
      if (raw.exposureTime >= 1) {
        parts.push(raw.exposureTime.toFixed(1).replace(/\.0$/, "") + "s");
      } else {
        parts.push("1/" + Math.round(1 / raw.exposureTime) + "s");
      }
    }
    if (raw.iso && raw.iso > 0) {
      parts.push("ISO " + raw.iso);
    }

    var date = "";
    if (raw.dateTime) {
      var m = raw.dateTime.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2})/);
      if (m) date = m[1] + "." + m[2] + "." + m[3] + " " + m[4] + ":" + m[5];
    }

    var lens = (raw.lensModel || "").trim();
    var specs = parts.join("  ");
    return {
      camera: camera,
      lens: lens,
      specs: specs,
      date: date,
      hasAny: Boolean(camera || lens || specs || date)
    };
  }

  // ---------- UI State & DOM ----------
  var state = {
    img: null,
    fileName: "photoborder",
    style: modeDefault === "polaroid" ? "polaroid" : "classic",
    ratio: modeDefault === "instagram" ? "4:5" : "original",
    bg: modeDefault === "polaroid" ? "#f5f1e8" : "#ffffff",
    layout: modeDefault === "polaroid" ? "centered" : "split",
    borderPct: modeDefault === "instagram" ? 6 : 5,
    showExif: true,
    camera: "",
    lens: "",
    specs: "",
    date: "",
    caption: ""
  };

  var fileInput = document.getElementById("pb-file");
  var dropzone = document.getElementById("pb-dropzone");
  var workspace = document.getElementById("pb-workspace");
  var canvas = document.getElementById("pb-canvas");
  var ctx = canvas.getContext("2d");
  var exifBanner = document.getElementById("pb-exif-status");

  var elStyle = document.getElementById("pb-style");
  var elRatio = document.getElementById("pb-ratio");
  var elLayout = document.getElementById("pb-layout");
  var elBorder = document.getElementById("pb-border");
  var elBorderVal = document.getElementById("pb-border-val");
  var elShowExif = document.getElementById("pb-show-exif");
  var elCamera = document.getElementById("pb-camera");
  var elLens = document.getElementById("pb-lens");
  var elSpecs = document.getElementById("pb-specs");
  var elDate = document.getElementById("pb-date");
  var elCaption = document.getElementById("pb-caption");
  var btnDownload = document.getElementById("pb-download");
  var btnChange = document.getElementById("pb-change");
  var btnSample = document.getElementById("pb-sample");
  var colorBtns = appEl.querySelectorAll(".pb-swatch");

  function syncControlsFromState() {
    if (elStyle) elStyle.value = state.style;
    if (elRatio) elRatio.value = state.ratio;
    if (elLayout) elLayout.value = state.layout;
    if (elBorder) elBorder.value = String(state.borderPct);
    if (elBorderVal) elBorderVal.textContent = state.borderPct + "%";
    if (elShowExif) elShowExif.checked = state.showExif;
    if (elCamera) elCamera.value = state.camera;
    if (elLens) elLens.value = state.lens;
    if (elSpecs) elSpecs.value = state.specs;
    if (elDate) elDate.value = state.date;
    if (elCaption) elCaption.value = state.caption;
    for (var i = 0; i < colorBtns.length; i++) {
      var c = colorBtns[i].getAttribute("data-color");
      colorBtns[i].classList.toggle("active", c.toLowerCase() === state.bg.toLowerCase());
    }
  }

  function isDarkHex(hex) {
    var h = hex.replace("#", "");
    var r = parseInt(h.substr(0, 2), 16);
    var g = parseInt(h.substr(2, 2), 16);
    var b = parseInt(h.substr(4, 2), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
  }

  function renderToCanvas(targetCanvas, maxLongEdge) {
    if (!state.img) return;
    var iw = state.img.naturalWidth || state.img.width;
    var ih = state.img.naturalHeight || state.img.height;
    var scale = 1;
    var longEdge = Math.max(iw, ih);
    if (maxLongEdge && longEdge > maxLongEdge) {
      scale = maxLongEdge / longEdge;
    }
    var pw = Math.round(iw * scale);
    var ph = Math.round(ih * scale);
    var unit = Math.max(pw, ph);

    var pad = Math.round(unit * (state.borderPct / 100));
    var hasText = state.showExif && (state.camera || state.lens || state.specs || state.date || state.caption);
    var baseBottom = state.style === "polaroid"
      ? Math.max(Math.round(unit * 0.21), pad * 2)
      : (hasText ? Math.max(Math.round(unit * 0.125), pad * 2) : pad);
    if (state.caption && hasText) {
      baseBottom += Math.round(unit * 0.045);
    }

    var cw = pw + pad * 2;
    var ch = ph + pad + baseBottom;
    var photoX = pad;
    var photoY = pad;

    // Fit into target aspect ratio without cropping
    if (state.ratio !== "original") {
      var parts = state.ratio.split(":");
      var targetRatio = parseFloat(parts[0]) / parseFloat(parts[1]);
      var curRatio = cw / ch;
      if (curRatio < targetRatio) {
        var newW = Math.round(ch * targetRatio);
        photoX += Math.round((newW - cw) / 2);
        cw = newW;
      } else if (curRatio > targetRatio) {
        var newH = Math.round(cw / targetRatio);
        var extraH = newH - ch;
        photoY += Math.round(extraH * 0.45);
        ch = newH;
      }
    }

    targetCanvas.width = cw;
    targetCanvas.height = ch;
    var c = targetCanvas.getContext("2d");

    // Background fill
    c.fillStyle = state.bg;
    c.fillRect(0, 0, cw, ch);

    // Subtle Polaroid paper texture & recessed hairline
    if (state.style === "polaroid") {
      c.save();
      c.strokeStyle = isDarkHex(state.bg) ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.10)";
      c.lineWidth = Math.max(1, Math.round(unit * 0.0015));
      c.strokeRect(photoX - 1, photoY - 1, pw + 2, ph + 2);
      c.restore();
    }

    // Draw photo
    c.drawImage(state.img, photoX, photoY, pw, ph);

    // Draw EXIF / Caption strip
    if (hasText) {
      var dark = isDarkHex(state.bg);
      var primaryColor = dark ? "rgba(255,255,255,0.92)" : "rgba(28,28,30,0.90)";
      var secondaryColor = dark ? "rgba(255,255,255,0.58)" : "rgba(60,60,67,0.58)";

      var infoTop = photoY + ph;
      var infoH = ch - infoTop;
      var infoX = photoX;
      var infoW = pw;

      var primarySize = Math.max(12, Math.min(infoH * 0.21, infoW * 0.032));
      var secondarySize = Math.max(10, primarySize * 0.72);
      var fontFamily = state.style === "polaroid"
        ? 'Georgia, "Times New Roman", "Noto Serif", serif'
        : '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Helvetica Neue", Arial, sans-serif';

      c.save();
      c.textBaseline = "middle";

      var rowGap = primarySize * 1.28;
      var hasSecondaryRow = Boolean(state.lens || state.date);
      var hasPrimaryRow = Boolean(state.camera || state.specs);
      var hasCaptionRow = Boolean(state.caption);
      var rows = (hasPrimaryRow ? 1 : 0) + (hasSecondaryRow ? 1 : 0) + (hasCaptionRow ? 1 : 0);
      var totalH = rows > 0 ? (rows - 1) * rowGap : 0;
      var curY = infoTop + infoH / 2 - totalH / 2;

      if (state.layout === "centered") {
        c.textAlign = "center";
        var midX = infoX + infoW / 2;
        if (hasPrimaryRow) {
          var line1 = [state.camera, state.specs].filter(Boolean).join("   |   ");
          c.font = "600 " + primarySize + "px " + fontFamily;
          c.fillStyle = primaryColor;
          c.fillText(line1, midX, curY, infoW);
          curY += rowGap;
        }
        if (hasSecondaryRow) {
          var line2 = [state.lens, state.date].filter(Boolean).join("  ·  ");
          c.font = "400 " + secondarySize + "px " + fontFamily;
          c.fillStyle = secondaryColor;
          c.fillText(line2, midX, curY, infoW);
          curY += rowGap;
        }
        if (hasCaptionRow) {
          c.font = (state.style === "polaroid" ? "italic 400 " : "400 ") + (primarySize * 0.92) + "px " + fontFamily;
          c.fillStyle = primaryColor;
          c.fillText(state.caption, midX, curY, infoW);
        }
      } else {
        // Classic Left & Right split
        if (hasPrimaryRow) {
          c.font = "600 " + primarySize + "px " + fontFamily;
          c.fillStyle = primaryColor;
          if (state.camera) {
            c.textAlign = "left";
            c.fillText(state.camera, infoX, curY, infoW * 0.55);
          }
          if (state.specs) {
            c.textAlign = "right";
            c.fillText(state.specs, infoX + infoW, curY, infoW * 0.45);
          }
          curY += rowGap;
        }
        if (hasSecondaryRow) {
          c.font = "400 " + secondarySize + "px " + fontFamily;
          c.fillStyle = secondaryColor;
          if (state.lens) {
            c.textAlign = "left";
            c.fillText(state.lens, infoX, curY, infoW * 0.62);
          }
          if (state.date) {
            c.textAlign = "right";
            c.fillText(state.date, infoX + infoW, curY, infoW * 0.36);
          }
          curY += rowGap;
        }
        if (hasCaptionRow) {
          c.font = (state.style === "polaroid" ? "italic 400 " : "400 ") + (primarySize * 0.9) + "px " + fontFamily;
          c.fillStyle = primaryColor;
          c.textAlign = "left";
          c.fillText(state.caption, infoX, curY, infoW);
        }
      }
      c.restore();
    }
  }

  function redraw() {
    renderToCanvas(canvas, 1400);
  }

  function loadBufferAndBlob(buffer, blobUrl, name) {
    var parsed = formatExif(parseExif(buffer));
    state.fileName = (name || "photo").replace(/\.[^.]+$/, "");
    state.camera = parsed.camera;
    state.lens = parsed.lens;
    state.specs = parsed.specs;
    state.date = parsed.date;

    var img = new Image();
    img.onload = function () {
      state.img = img;
      dropzone.hidden = true;
      workspace.hidden = false;
      if (exifBanner) {
        exifBanner.textContent = parsed.hasAny
          ? (i18n.exifFound || "EXIF metadata detected automatically.")
          : (i18n.exifMissing || "No EXIF found in this image — you can enter shooting info manually below.");
        exifBanner.className = "pb-exif-banner " + (parsed.hasAny ? "ok" : "warn");
      }
      syncControlsFromState();
      redraw();
    };
    img.src = blobUrl;
  }

  function handleFile(file) {
    if (!file || !file.type.match(/^image\//)) return;
    var reader = new FileReader();
    reader.onload = function () {
      var blobUrl = URL.createObjectURL(file);
      loadBufferAndBlob(reader.result, blobUrl, file.name);
    };
    reader.readAsArrayBuffer(file);
  }

  function loadSample() {
    fetch(sampleUrl)
      .then(function (r) { return r.arrayBuffer(); })
      .then(function (buf) {
        var blob = new Blob([buf], { type: "image/jpeg" });
        loadBufferAndBlob(buf, URL.createObjectURL(blob), "sample-photoborder");
      })
      .catch(function () {});
  }

  // Events
  if (fileInput) {
    fileInput.addEventListener("change", function (e) {
      if (e.target.files && e.target.files[0]) handleFile(e.target.files[0]);
    });
  }
  if (dropzone) {
    dropzone.addEventListener("dragover", function (e) {
      e.preventDefault();
      dropzone.classList.add("drag");
    });
    dropzone.addEventListener("dragleave", function () {
      dropzone.classList.remove("drag");
    });
    dropzone.addEventListener("drop", function (e) {
      e.preventDefault();
      dropzone.classList.remove("drag");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
    });
  }
  if (btnChange) btnChange.addEventListener("click", function () { fileInput.click(); });
  if (btnSample) btnSample.addEventListener("click", loadSample);

  if (elStyle) elStyle.addEventListener("change", function () {
    state.style = elStyle.value;
    if (state.style === "polaroid" && state.bg === "#ffffff") {
      state.bg = "#f5f1e8";
      state.layout = "centered";
    } else if (state.style === "classic" && state.bg === "#f5f1e8") {
      state.bg = "#ffffff";
      state.layout = "split";
    }
    syncControlsFromState();
    redraw();
  });
  if (elRatio) elRatio.addEventListener("change", function () { state.ratio = elRatio.value; redraw(); });
  if (elLayout) elLayout.addEventListener("change", function () { state.layout = elLayout.value; redraw(); });
  if (elBorder) elBorder.addEventListener("input", function () {
    state.borderPct = parseInt(elBorder.value, 10);
    if (elBorderVal) elBorderVal.textContent = state.borderPct + "%";
    redraw();
  });
  if (elShowExif) elShowExif.addEventListener("change", function () { state.showExif = elShowExif.checked; redraw(); });
  if (elCamera) elCamera.addEventListener("input", function () { state.camera = elCamera.value; redraw(); });
  if (elLens) elLens.addEventListener("input", function () { state.lens = elLens.value; redraw(); });
  if (elSpecs) elSpecs.addEventListener("input", function () { state.specs = elSpecs.value; redraw(); });
  if (elDate) elDate.addEventListener("input", function () { state.date = elDate.value; redraw(); });
  if (elCaption) elCaption.addEventListener("input", function () { state.caption = elCaption.value; redraw(); });

  for (var i = 0; i < colorBtns.length; i++) {
    (function (btn) {
      btn.addEventListener("click", function () {
        state.bg = btn.getAttribute("data-color");
        syncControlsFromState();
        redraw();
      });
    })(colorBtns[i]);
  }

  if (btnDownload) {
    btnDownload.addEventListener("click", function () {
      if (!state.img) return;
      var exp = document.createElement("canvas");
      renderToCanvas(exp, 2400);
      exp.toBlob(function (blob) {
        if (!blob) return;
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = state.fileName + "-PhotoBorder.jpg";
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, "image/jpeg", 0.94);
    });
  }

  syncControlsFromState();
})();
