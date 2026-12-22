(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.EmergencyWalletCard = factory();
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var QUIET = 4;
  var CARD_WIDTH = 1712;
  var CARD_HEIGHT = 1080;
  var active = null;
  var expiryTimer = null;
  var observer = null;
  var printWindow = null;
  var imageUrl = null;

  // Use integer pixel blocks so the white border is at least four modules.
  function drawMatrix(ctx, matrix, x, y, available) {
    var count = matrix.getModuleCount();
    var size = Math.floor(available / (count + QUIET * 2));
    if (size < 1) throw new Error("QR drawing area is too small.");
    var width = size * (count + QUIET * 2);
    x += Math.floor((available - width) / 2);
    y += Math.floor((available - width) / 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x, y, width, width);
    ctx.fillStyle = "#000000";
    for (var row = 0; row < count; row++) {
      for (var col = 0; col < count; col++) {
        if (matrix.isDark(row, col)) {
          ctx.fillRect(x + (col + QUIET) * size, y + (row + QUIET) * size, size, size);
        }
      }
    }
    return width;
  }

  function expiryLabel(date) {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric", month: "short", day: "numeric",
      hour: "numeric", minute: "2-digit", timeZoneName: "short"
    }).format(date);
  }

  function patientIdentity(patient) {
    var names = patient && Array.isArray(patient.name) ? patient.name : [];
    var name = names.find(function (item) { return item && item.use === "official"; }) || names[0];
    function words(value) {
      return (Array.isArray(value) ? value : [value]).filter(function (part) {
        return typeof part === "string" && part.trim();
      }).map(function (part) { return part.trim(); }).join(" ");
    }
    var fullName = name && (words(name.text) ||
      [words(name.prefix), words(name.given), words(name.family), words(name.suffix)].filter(Boolean).join(" "));
    var date = patient && typeof patient.birthDate === "string" &&
      /^(\d{4})-(\d{2})-(\d{2})$/.exec(patient.birthDate);
    var birthDate = "Not available";
    if (date) {
      var parsed = new Date(0);
      parsed.setUTCHours(0, 0, 0, 0);
      parsed.setUTCFullYear(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
      if (parsed.getUTCFullYear() === Number(date[1]) &&
          parsed.getUTCMonth() === Number(date[2]) - 1 &&
          parsed.getUTCDate() === Number(date[3])) {
        birthDate = new Intl.DateTimeFormat("en-GB", {
          day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
        }).format(parsed);
      }
    }
    return { fullName: fullName || "Not available", birthDate: birthDate };
  }

  function wrapName(ctx, value, width) {
    var lines = [];
    var line = "";
    value.split(/\s+/).forEach(function (word) {
      var candidate = line ? line + " " + word : word;
      if (ctx.measureText(candidate).width <= width) { line = candidate; return; }
      if (line) { lines.push(line); line = ""; }
      Array.from(word).forEach(function (character) {
        if (line && ctx.measureText(line + character).width > width) {
          lines.push(line);
          line = "";
        }
        line += character;
      });
    });
    if (line) lines.push(line);
    return lines;
  }

  function drawCard(canvas, matrix, expires, identity) {
    canvas.width = CARD_WIDTH;
    canvas.height = CARD_HEIGHT;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    ctx.fillStyle = "#17685c";
    ctx.fillRect(0, 0, CARD_WIDTH, 18);
    ctx.fillRect(56, 40, 60, 60);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 50px system-ui, sans-serif";
    ctx.fillText("+", 70, 88);
    ctx.fillStyle = "#17685c";
    ctx.font = "bold 48px system-ui, sans-serif";
    ctx.fillText("EmergencyReady", 132, 92);
    ctx.fillStyle = "#17332e";
    ctx.font = "bold 54px system-ui, sans-serif";
    ctx.fillText("Emergency health card", 56, 188);
    ctx.font = "38px system-ui, sans-serif";
    [
      "If I cannot communicate,",
      "scan this code to access",
      "my emergency health",
      "summary."
    ].forEach(function (line, i) { ctx.fillText(line, 56, 285 + i * 52); });
    identity = identity || patientIdentity(null);
    ctx.fillStyle = "#174f45";
    ctx.font = "bold 27px system-ui, sans-serif";
    ctx.fillText("Full name", 56, 502);
    var fontSize = 38;
    var lines;
    do {
      ctx.font = "bold " + fontSize + "px system-ui, sans-serif";
      lines = wrapName(ctx, identity.fullName, 780);
      if (lines.length <= 3 || fontSize <= 24) break;
      fontSize -= 2;
    } while (true);
    if (lines.length > 3) {
      // Preserve every character even for exceptionally long names.
      var characters = Array.from(identity.fullName);
      var chunk = Math.ceil(characters.length / 3);
      lines = [0, 1, 2].map(function (i) {
        return characters.slice(i * chunk, (i + 1) * chunk).join("");
      });
    }
    ctx.fillStyle = "#17332e";
    lines.forEach(function (line, i) {
      ctx.fillText(line, 56, 548 + i * (fontSize + 4), 780);
    });
    ctx.fillStyle = "#174f45";
    ctx.font = "bold 27px system-ui, sans-serif";
    ctx.fillText("Date of birth", 56, 670);
    ctx.fillStyle = "#17332e";
    ctx.font = "34px system-ui, sans-serif";
    ctx.fillText(identity.birthDate, 56, 712, 780);
    drawMatrix(ctx, matrix, 872, 170, 800);
    ctx.fillStyle = "#174f45";
    ctx.font = "bold 34px system-ui, sans-serif";
    ctx.fillText("Scan here", 1190, 1010);
    ctx.fillStyle = "#17332e";
    ctx.font = "28px system-ui, sans-serif";
    ctx.fillText("Configured expiry", 56, 765);
    ctx.font = "30px system-ui, sans-serif";
    ctx.fillText(expiryLabel(expires), 56, 813, 780);
    ctx.font = "26px system-ui, sans-serif";
    ctx.fillText("Demonstration only", 56, 1000);
    return canvas;
  }

  function clear() {
    active = null;
    if (expiryTimer !== null) clearTimeout(expiryTimer);
    expiryTimer = null;
    if (printWindow && !printWindow.closed) printWindow.close();
    printWindow = null;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = null;
    if (typeof document === "undefined") return;
    var controls = document.getElementById("wallet-controls");
    if (controls) controls.hidden = true;
    var dialog = document.getElementById("qr-enlarged");
    if (dialog && dialog.open) dialog.close();
    var enlarged = document.getElementById("qr-enlarged-image");
    if (enlarged) enlarged.textContent = "";
    var preview = document.getElementById("wallet-image-preview");
    if (preview) {
      preview.hidden = true;
      preview.querySelector("img").removeAttribute("src");
      preview.querySelector("a").removeAttribute("href");
    }
    var feedback = document.getElementById("wallet-feedback");
    if (feedback) feedback.textContent = "";
  }

  function scheduleExpiry(expires) {
    var remaining = expires.getTime() - Date.now();
    if (remaining <= 0) {
      clear();
      return;
    }
    expiryTimer = setTimeout(function () { scheduleExpiry(expires); }, Math.min(remaining, 2147483647));
  }

  function show(qr, matrix, expires, patient) {
    clear();
    var canvas = document.createElement("canvas");
    var count = matrix.getModuleCount() + QUIET * 2;
    canvas.width = canvas.height = count * Math.max(1, Math.floor(1200 / count));
    canvas.setAttribute("aria-label", "QR code for the approved emergency report");
    drawMatrix(canvas.getContext("2d"), matrix, 0, 0, canvas.width);
    qr.replaceChildren(canvas);
    if (!Number.isFinite(expires.getTime()) || expires.getTime() <= Date.now()) return;
    active = { canvas: canvas, matrix: matrix, expires: expires, identity: patientIdentity(patient) };
    var controls = document.getElementById("wallet-controls");
    if (controls) controls.hidden = false;
    scheduleExpiry(expires);
    if (!observer) {
      observer = new MutationObserver(function () {
        if (active && !qr.contains(active.canvas)) clear();
      });
      observer.observe(qr, { childList: true });
    }
  }

  function currentCard() {
    if (!active || active.expires.getTime() <= Date.now()) {
      clear();
      return null;
    }
    return drawCard(document.createElement("canvas"), active.matrix, active.expires, active.identity);
  }

  function setup() {
    var print = document.getElementById("print-wallet");
    var save = document.getElementById("save-wallet");
    var enlarge = document.getElementById("enlarge-qr");
    var dialog = document.getElementById("qr-enlarged");
    var close = document.getElementById("close-qr-enlarged");
    var feedback = document.getElementById("wallet-feedback");
    if (!print || !save || !enlarge || !dialog || !close || !feedback) return;

    print.addEventListener("click", function () {
      var card = currentCard();
      if (!card) return;
      if (printWindow && !printWindow.closed) printWindow.close();
      var win = window.open("about:blank", "_blank");
      if (!win) { feedback.textContent = "Allow pop-ups to print the card."; return; }
      printWindow = win;
      var doc = win.document;
      doc.title = "EmergencyReady wallet card";
      var style = doc.createElement("style");
      style.textContent = "body{font:14px system-ui,sans-serif;margin:16px;color:#17332e}" +
        ".wallet-print{width:85.6mm;height:54mm;display:block}" +
        "@media print{body{margin:0}.wallet-actions{display:none!important}.wallet-print{width:85.6mm;height:54mm}}";
      doc.head.appendChild(style);
      var actions = doc.createElement("div");
      actions.className = "wallet-actions";
      var instruction = doc.createElement("p");
      instruction.textContent = "Print at Actual size or 100% scale. Turn off headers and footers.";
      var button = doc.createElement("button");
      button.textContent = "Print card";
      button.disabled = true;
      button.addEventListener("click", function () {
        if (!active || active.expires.getTime() <= Date.now()) { clear(); return; }
        win.print();
      });
      actions.append(instruction, button);
      var image = doc.createElement("img");
      image.className = "wallet-print";
      image.alt = "EmergencyReady emergency health card";
      image.addEventListener("load", function () { button.disabled = false; });
      image.addEventListener("error", function () {
        instruction.textContent = "The card image could not be loaded. Close this window and try again.";
      });
      image.src = card.toDataURL("image/png");
      doc.body.replaceChildren(actions, image);
      win.opener = null;
    });

    save.addEventListener("click", function () {
      var card = currentCard();
      if (!card) return;
      var current = active;
      card.toBlob(function (blob) {
        if (!blob) { feedback.textContent = "The card image could not be saved."; return; }
        if (active !== current) return;
        if (imageUrl) URL.revokeObjectURL(imageUrl);
        imageUrl = URL.createObjectURL(blob);
        var preview = document.getElementById("wallet-image-preview");
        var link = preview.querySelector("a");
        preview.querySelector("img").src = imageUrl;
        link.href = imageUrl;
        link.download = "emergencyready-wallet-card.png";
        preview.hidden = false;
        feedback.textContent = "PNG ready. Tap Save PNG, or touch and hold the image on mobile.";
      }, "image/png");
    });

    enlarge.addEventListener("click", function () {
      if (!active || active.expires.getTime() <= Date.now()) { clear(); return; }
      var target = document.getElementById("qr-enlarged-image");
      var canvas = document.createElement("canvas");
      canvas.width = canvas.height = active.canvas.width;
      canvas.getContext("2d").drawImage(active.canvas, 0, 0);
      target.replaceChildren(canvas);
      dialog.showModal();
    });
    close.addEventListener("click", function () { dialog.close(); });
  }

  if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", setup);
  return {
    drawMatrix: drawMatrix, drawCard: drawCard, expiryLabel: expiryLabel,
    patientIdentity: patientIdentity, wrapName: wrapName,
    show: show, clear: clear, width: CARD_WIDTH, height: CARD_HEIGHT
  };
}));
