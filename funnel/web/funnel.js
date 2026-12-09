// All page behaviour lives inside this one function. The page calls it with the data written by
// Python (company rows, month names, stage names, box numbers ...) as soon as this file has loaded.
// So no variable leaks into the global scope, and the data is never left in a global variable.
window.__fs = function (DATA) {
  // Safety check: this page script needs the matching Python files (sankey.py, settings.py, search_index.py).
  // If an older Python file wrote the data, say so plainly instead of drawing a broken chart.
  if (!DATA.scales || !DATA.skipFrom || !DATA.monthStartDays || !DATA.minColPx) {
    var warn = document.createElement("div");
    warn.style.cssText = "margin:40px auto;max-width:640px;padding:18px 22px;border:2px solid #c0392b;" +
      "border-radius:8px;font:16px/1.5 Arial,sans-serif;background:#fff5f4;color:#222";
    warn.textContent = "This page was built by an older version of the Python files. Copy the latest sankey.py, " +
      "settings.py and search_index.py (all in the funnel folder) next to the other files, then build the page again.";
    document.body.insertBefore(warn, document.body.firstChild);
    return;
  }
  var _n = "__NOTICE_FULL__";
  // rows: one array per company (the column order is documented in the Python code).
  // STAGE: the six stage names. MONTHS: the month names, one per chart column.
  var rows = DATA.rows, STAGE = DATA.stages, MONTHS = DATA.months;
  // The Plotly chart element and the main page elements we need to talk to.
  var gd = document.getElementById("sankey-plot");
  var q = document.getElementById("q"), sug = document.getElementById("sug");
  var info = document.getElementById("info"), svg = document.getElementById("ov");
  var wrap = document.getElementById("wrap");
  // When a Show/Hide choice needs another version of the chart (Other, Pre-LeadCoverage, Excluded), the password screen
  // writes a new page and this function runs again. The old page leaves its choices in window.__funnelState and the new
  // one picks them up here (null on the first opening).
  var carried = window.__funnelState || null;
  window.__funnelState = null;
  var zoom = 1;                              // the chart's zoom (1 = 100%), set by the zoom buttons
  // Color of the pink highlight line and outlines.
  var HI = DATA.highlight;
  // dark: is the dark look on? It starts as the choice remembered in this browser (the light look when there is none).
  var dark = false;
  try { dark = localStorage.getItem("funnelTheme") === "dark"; } catch (e) { dark = false; }
  if (dark) document.documentElement.classList.add("dark");
  // Lower-case [name, domain] for every row, computed once so searching is fast.
  var lower = rows.map(function (r) { return [r[0].toLowerCase(), r[1].toLowerCase()]; });
  // current: row number of the company being shown (null = none). matches: latest search result.
  var current = null, matches = [];

  /**
   * Reduce a web address to just its domain so "https://www.acme.com/page" matches "acme.com".
   * @param {string} s Text typed by the user (already lower case).
   * @return {string} The domain part only.
   */
  function normDomain(s) {
    return s.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[\/?#].*$/, "");
  }

  /**
   * Find companies whose name or domain matches the typed text.
   * Order of the result: exact matches, then "starts with", then "contains".
   * @param {string} text What the user typed.
   * @return {{all: number[], exact: number}} Row numbers (best first) and the exact-match count.
   */
  function search(text) {
    var t = text.trim().toLowerCase();
    if (!t) return { all: [], exact: 0 };
    var d = normDomain(t);
    var exact = [], starts = [], inc = [];
    for (var i = 0; i < rows.length; i++) {
      var n = lower[i][0], dm = lower[i][1];
      if (n === t || (d && dm === d)) exact.push(i);
      else if (n.indexOf(t) === 0 || (d && dm.indexOf(d) === 0)) starts.push(i);
      else if (n.indexOf(t) !== -1 || (d && dm.indexOf(d) !== -1)) inc.push(i);
    }
    return { all: exact.concat(starts, inc), exact: exact.length };
  }

  /**
   * Describe a company's current stage, e.g. "Opportunity since 2026-02-23 (backfill date)".
   * @param {Array} r One company row.
   * @return {string} Text for the lists and the info line.
   */
  function stageSince(r) {
    return (r[5] || "no stage") + (r[8] ? " since " + r[8] + (r[9] ? " (backfill date)" : "") : "");
  }

  /**
   * Small helper that creates an HTML element with a class and plain text.
   * (textContent is used on purpose: company names can never inject HTML.)
   * @param {string} tag Element name, e.g. "div".
   * @param {string} cls CSS class (or "").
   * @param {string} [text] Text content.
   * @return {HTMLElement} The new element.
   */
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /**
   * Fill the drop-down under the search box with the best matches (first 12).
   * @param {number[]} all Row numbers of the matching companies.
   */
  function renderSuggestions(all) {
    sug.innerHTML = "";
    if (!all.length) {
      if (q.value.trim()) { sug.appendChild(el("div", "item", "No matches")); sug.style.display = "block"; }
      else sug.style.display = "none";
      return;
    }
    all.slice(0, 12).forEach(function (i) {
      var r = rows[i];
      var d = el("div", "item");
      d.appendChild(el("b", "", r[0] || "(no name)"));
      d.appendChild(el("span", "sub", "   " + (r[1] || "no domain") + "   |   " + stageSince(r) +
                                      "   |   Created " + r[3]));
      if (r[6]) d.appendChild(el("span", "nc", "   |   not in chart"));
      // mousedown (not click) so the choice registers before the search box loses focus
      d.addEventListener("mousedown", function (ev) { ev.preventDefault(); choose(i); });
      sug.appendChild(d);
    });
    if (all.length > 12) sug.appendChild(el("div", "item sub", all.length - 12 + " more, keep typing to narrow"));
    sug.style.display = "block";
  }

  /**
   * Turn a month-by-month stage string into readable runs, e.g.
   * "Lead (Dec 2025 to Jul 2026)" ">" "SQL (Aug 2026 to Oct 2026)". A stage the company only passed THROUGH inside
   * one month is listed in its place, e.g. "MQL (Aug 2026, passed through)", so the path does not look as if it jumped.
   * @param {string} snap One character per month: "-" = not created yet, otherwise the stage level.
   * @param {number[]} [via] The stages passed through inside a month: [month, stage, month, stage, ...] in order.
   * @return {string[]} One text per run of identical stages.
   */
  function runs(snap, via) {
    var out = [], k = 0, v = 0, stopMonths = {};
    via = via || [];
    for (var s2 = 0; s2 < via.length; s2 += 2) stopMonths[via[s2]] = true;
    while (k < snap.length) {
      // the stages passed through during month k come before that month's own (month-end) stage
      while (v + 1 < via.length && via[v] === k) {
        out.push(STAGE[via[v + 1]] + " (" + MONTHS[k] + ", passed through)");
        v += 2;
      }
      var c = snap[k], j = k;
      while (j + 1 < snap.length && snap[j + 1] === c && !stopMonths[j + 1]) j++;
      if (c !== "-") out.push(STAGE[+c] + " (" + (k === j ? MONTHS[k] : MONTHS[k] + " to " + MONTHS[j]) + ")");
      k = j + 1;
    }
    return out;
  }

  /**
   * Turn the logo stored in a row back into a web address.
   * @param {Array} r One company row.
   * @return {string} The logo address, or "" when there is none (or it is not an http/https address).
   */
  function logoFor(r) {
    var t = r[13];
    if (!t || t.length !== 2) return "";
    var url = t[0] >= 0 ? DATA.logoPrefixes[t[0]] + t[1] : t[1];
    return /^https?:\/\//i.test(url) ? url : "";
  }

  /**
   * Make a web address from a company's domain name, for the link on its logo.
   * @param {string} domain The domain as stored in the export (for example "acme.com").
   * @return {string} "https://acme.com", or "" when there is no usable domain.
   */
  function domainLink(domain) {
    var d = String(domain || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    return /^[A-Za-z0-9][A-Za-z0-9.\-]*\.[A-Za-z]{2,}$/.test(d) ? "https://" + d : "";
  }

  /**
   * Work out everything shown about a company, as plain data. The text under the search box
   * and the downloaded picture are both drawn from this, so they always say the same thing.
   * @param {number} i Row number of the company.
   * @return {{name: string, rest: string, second: string, details: Array, logo: string, link: string}}
   *     name: the company name. rest: domain, Record ID, created date and current stage.
   *     second: the month-end path (or the reason the company is not on the chart).
   *     details: one list of [label, value] pairs that are not blank (in the order of DETAIL_LINES).
   *     logo: the logo web address ("" when there is none).
   *     link: the company's website address ("" when it has no usable domain).
   */
  function infoModel(i) {
    var _n = "__NOTICE_SHORT__";
    var r = rows[i];
    var model = {
      name: r[0] || "(no name)",
      rest: "   " + (r[1] || "no domain") + "   |   Record ID " + r[2] +
            "   |   Created " + r[3] + "   |   Current stage: " + stageSince(r),
      second: "",
      details: [],
      logo: logoFor(r),
      link: domainLink(r[1])
    };
    if (r[6]) {
      // A company that is not on the chart only gets the reason, no path.
      model.second = r[6];
    } else {
      var trail = runs(r[4], r[16]);
      if (r[7]) trail.unshift(DATA.preName + " (created " + r[3] + ")");
      model.second = "Month-end path: " + trail.join("  >  ");
    }
    // The details are stored as [field number, value, field number, value, ...]. A value that
    // is a number means "look this text up in the shared list" (DATA.strs).
    var d = r[12], byField = {};
    if (d && d.length) {
      for (var k = 0; k + 1 < d.length; k += 2) {
        var v = d[k + 1];
        byField[d[k]] = (typeof v === "number") ? DATA.strs[v] : v;
      }
      // One flat list of the pairs this company has, group after group. The groups only decide the order;
      // they do not start new lines.
      DATA.detailGroups.forEach(function (group) {
        group.forEach(function (fi) {
          if (byField[fi] !== undefined) model.details.push([DATA.detailLabels[fi], byField[fi]]);
        });
      });
    }
    return model;
  }

  /**
   * Write the company panel under the search box: the logo column (company logo with the
   * agency logo under it), the name (a HubSpot link when a portal ID was configured), details,
   * month-end path, and the extra detail lines.
   * The company logo links to the company's website and the agency logo to the agency's site,
   * both in a new window.
   * @param {number} i Row number of the company.
   */
  function showInfo(i) {
    var _n = "__NOTICE_SHORT__";
    var r = rows[i], m = infoModel(i);
    info.innerHTML = "";
    var holder = el("div", "inforow");
    // --- the logo column, floated at the left so the text runs along it and, below it, on to the left margin.
    // The company logo has a fixed 64 px place: when there is no logo (or it does not load) that place stays
    // blank, so the agency logo under it never moves. ---
    var col = el("div", "logocol");
    if (m.logo) {
      // A link to the company's website when it has a domain, otherwise a plain box. The logo is
      // an ordinary image tag; its place stays blank if the address does not load, and the page
      // address is not sent along (no-referrer).
      var box = el(m.link ? "a" : "div", "logobox");
      if (m.link) {
        box.href = m.link;
        box.target = "_blank";
        box.rel = "noopener noreferrer";
        box.title = "Open " + m.link.replace("https://", "") + " in a new window";
      }
      var img = document.createElement("img");
      img.referrerPolicy = "no-referrer";
      img.alt = "";
      img.onerror = function () { box.style.visibility = "hidden"; };      // hidden, but its place stays
      img.src = m.logo;
      box.appendChild(img);
      col.appendChild(box);
    } else if (DATA.agencyLogo) {
      col.appendChild(el("div", "logogap"));                               // blank place for the missing company logo
    }
    if (DATA.agencyLogo) {
      var agencyLinked = /^https?:\/\//i.test(DATA.agencyLink || "");
      var agency = el(agencyLinked ? "a" : "div", "agencylogo");
      if (agencyLinked) {
        agency.href = DATA.agencyLink;
        agency.target = "_blank";
        agency.rel = "noopener noreferrer";
        agency.title = "Open " + DATA.agencyLink.replace(/^https?:\/\//i, "") + " in a new window";
      }
      var agencyImg = document.createElement("img");
      agencyImg.referrerPolicy = "no-referrer";
      agencyImg.alt = "Agency logo";
      agencyImg.onerror = function () { agency.style.display = "none"; };
      agencyImg.src = DATA.agencyLogo;
      agency.appendChild(agencyImg);
      col.appendChild(agency);
    }
    if (col.childNodes.length) holder.appendChild(col);

    // --- the text: name and facts, path, details ---
    var text = el("div", "infotext");
    var head = el("div", "");
    if (DATA.hubspotBase && r[2]) {
      var link = el("a", "", m.name);
      link.href = DATA.hubspotBase + encodeURIComponent(r[2]);
      link.target = "_blank";
      link.rel = "noopener";
      link.style.fontWeight = "bold";
      link.title = "Open this company in HubSpot";
      head.appendChild(link);
    } else {
      head.appendChild(el("b", "", m.name));
    }
    head.appendChild(document.createTextNode(m.rest));
    text.appendChild(head);
    text.appendChild(el("div", "path", m.second));
    // The extra details: ONE <dl> holding every label/value pair. Each pair is its own <div> holding one
    // <dt> (the label) and one <dd> (the value); the CSS lets a line break only between pairs.
    if (m.details.length) {
      var dl = el("dl", "detail");
      m.details.forEach(function (pair) {
        var item = el("div", "");
        item.appendChild(el("dt", "", pair[0]));
        item.appendChild(el("dd", "", pair[1]));
        dl.appendChild(item);
      });
      text.appendChild(dl);
    }
    holder.appendChild(text);
    info.appendChild(holder);
  }
  /**
   * Make an rgba color 70% more transparent (used to fade the ribbons behind a highlight).
   * @param {string} c A color such as "rgba(47,128,237,0.55)".
   * @return {string} The same color with its opacity multiplied by 0.3.
   */
  function dim(c) {
    var m = /rgba\(([^)]+)\)/.exec(c);
    if (!m) return c;
    var p = m[1].split(",");
    return "rgba(" + p[0] + "," + p[1] + "," + p[2] + "," + (parseFloat(p[3]) * 0.3) + ")";
  }

  // --- Which ribbons are drawn ------------------------------------------------------------------------------
  // The Show/Hide menu can hide three kinds of ribbons and the Dates menu hides the ribbons of months that are out of
  // range. Hiding only changes the drawing: the data, the box sizes, the numbers and the lists stay the same.
  //   hid.down     the dark grey "moved down" ribbons
  //   hid.lateral  the light grey "stayed" ribbons
  //   hid.skip     ribbons from the first stage (Subscriber, Prospect ...) or Lead straight to Opp or Customer
  //                (DATA.skipFrom to DATA.skipTo); no other ribbon is affected
  // kinds[j] is the kind of ribbon j: "down", "stay", "skip", "up" or "pre" (a ribbon from the Pre box).
  // The page opens with downward movement hidden.
  var hid = carried ? { down: !!carried.hid.down, lateral: !!carried.hid.lateral, skip: !!carried.hid.skip }
                    : { down: true, lateral: false, skip: false };
  // The choices that change the list of companies (Other, Pre-LeadCoverage, Excluded) are not drawn by hiding: they are
  // part of the chart version Python built (DATA.variant). Hide Other also hides the Other boxes and their ribbons.
  var VAR = DATA.variant || { only: "", hidePre: 0, hideOther: 0, showExcluded: 0 };
  VAR.only = VAR.only || "";
  var ribbonsDimmed = false, kinds = null, hoverAll = null, titleText0 = null;
  var colOffset = DATA.pre >= 0 ? 1 : 0;     // the Pre column comes first in DATA.columns when there is one
  var colVisible = null;                     // set by the Dates menu: is each column shown? (null = all of them)
  var colX = DATA.columns.map(function (c) { return c[1]; });   // where each column is now (0 to 1 across the chart)

  /** Is this column (Pre first when there is one, then the months) drawn at the moment? */
  function columnShown(c) { return !colVisible || colVisible[c] !== false; }

  /** The column of a box: 0 for the Pre box, otherwise the month number plus the Pre offset. undefined for helper boxes. */
  function nodeColumn(idx) {
    if (idx === DATA.pre) return 0;
    var kl = idxKey[idx];
    return kl ? kl[0] + colOffset : undefined;
  }

  /** Work out once which kind each ribbon is, and keep the tooltip texts and the key line of the chart. */
  function readRibbonKinds() {
    if (kinds) return;
    kinds = (DATA.links || []).map(function (l) {
      var a = idxKey[l[0]], b = idxKey[l[1]];
      if (!a || !b) return "pre";
      if (b[1] < a[1]) return "down";
      if (b[1] === a[1]) return "stay";
      return DATA.skipFrom.indexOf(a[1]) !== -1 && DATA.skipTo.indexOf(b[1]) !== -1 ? "skip" : "up";
    });
    hoverAll = gd.data[0].link.customdata.slice();
    titleText0 = gd.layout && gd.layout.title ? gd.layout.title.text : "";
  }

  /** Is ribbon j (a real ribbon) left out because one of its months is not shown? */
  function linkOutOfRange(j) {
    var l = DATA.links[j];
    if (!l) return false;
    var a = nodeColumn(l[0]), b = nodeColumn(l[1]);
    return (a !== undefined && !columnShown(a)) || (b !== undefined && !columnShown(b));
  }

  /** Is ribbon j hidden by the Show/Hide menu or the Dates menu? */
  function ribbonHidden(j) {
    readRibbonKinds();
    var k = kinds[j];
    return (k === "down" && hid.down) || (k === "stay" && hid.lateral) || (k === "skip" && hid.skip) ||
           (VAR.hideOther && linkTouchesOther(j)) || linkOutOfRange(j);
  }

  /** Does ribbon j start or end in a box of the Other stage? */
  function linkTouchesOther(j) {
    var l = DATA.links[j];
    if (!l) return false;
    var a = idxKey[l[0]], b = idxKey[l[1]];
    return (!!a && a[1] === DATA.otherLevel) || (!!b && b[1] === DATA.otherLevel);
  }

  // --- The light and dark look -----------------------------------------------------------------------------------
  // The Dark mode button switches the "dark" class on the page (the colors are CSS variables, see funnel.css) and
  // restyles the chart, whose colors live inside Plotly. The choice is remembered in this browser. A saved picture is
  // always drawn in the light look, so it can be pasted into an email or a deck whatever the screen shows.
  var LOOK_KEY = "funnelTheme";               // the name the choice is remembered under
  var chartReady = false;                     // true once the chart is drawn and wired up (the look can be applied to it)
  var look0 = null;                           // the chart's light colors, read from the chart before the first change
  // The chart's colors in the dark look (the boxes and the colored "moved up" ribbons are the same in both looks).
  var DARK_LOOK = { paper: "#12161d", plot: "#12161d", font: "#d6dce6", text: "#d6dce6",
                    nodeLine: "rgba(255,255,255,0.30)", guide: "#303b4e", note: "#ffa05a" };
  var NOTE_COLOR = "#B5460F";                 // the colour of the orange notes under a month name (in the chart's text)

  /**
   * The color of a ribbon in the dark look. Grey ribbons change (dark grey would vanish on a dark page);
   * the colored ones stay as they are.
   * @param {string} c The ribbon's color in the light look.
   * @param {string} kind "stay", "down", "pre", "skip" or "up".
   * @return {string} The color to draw.
   */
  function darkLink(c, kind) {
    if (kind === "stay") return "rgba(180,192,212,0.20)";
    if (kind === "down") return "rgba(224,229,238,0.62)";
    if (kind === "pre") return "rgba(150,172,205,0.38)";
    return scaleAlpha(c, 1.45);                 // the colored ribbons are more solid, so they stand out on the dark page
  }

  /**
   * Multiply the opacity of an rgba color (never above 1).
   * @param {string} c A color such as "rgba(47,128,237,0.55)".
   * @param {number} f The factor.
   * @return {string} The same color with the new opacity.
   */
  function scaleAlpha(c, f) {
    var m = /rgba\(([^)]+)\)/.exec(c);
    if (!m) return c;
    var p = m[1].split(",");
    return "rgba(" + p[0] + "," + p[1] + "," + p[2] + "," + Math.min(1, parseFloat(p[3]) * f) + ")";
  }

  /** Read the chart's light colors once, before anything is changed. */
  function readLook0() {
    var full = gd._fullLayout, shapes = gd.layout.shapes || [], tf = gd._fullData && gd._fullData[0] && gd._fullData[0].textfont;
    look0 = { paper: full.paper_bgcolor || "white", plot: gd.layout.plot_bgcolor || "white", font: full.font.color,
              text: tf && tf.color ? tf.color : full.font.color,
              nodeLine: gd.data[0].node.line.color,
              guide: shapes.length ? shapes[0].line.color : "#c9c9c9",
              notes: (gd.layout.annotations || []).map(function (a) { return a.text; }) };
  }

  /**
   * Everything about the chart that depends on the look.
   * @param {boolean} forDark true = the dark look, false = the light look.
   * @return {Object} {trace, layout}: trace attributes of the sankey and layout attributes, each as "path": value.
   */
  function chartLook(forDark) {
    readRibbonKinds();
    if (!look0) readLook0();
    var L = forDark ? DARK_LOOK : look0, trace = {}, layout = {};
    trace["link.color"] = ribbonColors(forDark);
    trace["node.line.color"] = L.nodeLine;
    trace["textfont.color"] = L.text;
    layout.paper_bgcolor = L.paper;
    layout.plot_bgcolor = L.plot;
    layout["font.color"] = L.font;
    (gd.layout.shapes || []).forEach(function (s, i) { layout["shapes[" + i + "].line.color"] = L.guide; });
    look0.notes.forEach(function (t, i) {      // the orange notes under the month names are lighter on a dark page
      if (t && t.indexOf(NOTE_COLOR) !== -1) layout["annotations[" + i + "].text"] = forDark ? t.split(NOTE_COLOR).join(DARK_LOOK.note) : t;
    });
    if (titleText0) layout["title.text"] = titleNow(forDark);
    return { trace: trace, layout: layout };
  }

  /**
   * Set a value inside a nested object by a Plotly style path such as "annotations[3].text" or "link.color".
   * @param {Object} obj The object to change (a copy of the figure).
   * @param {string} path The path.
   * @param {*} value The value.
   */
  function setDeep(obj, path, value) {
    var parts = path.replace(/\[(\d+)\]/g, ".$1").split("."), cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      if (cur[parts[i]] === undefined || cur[parts[i]] === null) cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
  }

  /** Draw the chart in the current look (the page itself is restyled by the "dark" class). */
  function applyLook() {
    if (!gd._fullLayout) return;
    var lk = chartLook(dark), data = {};
    for (var key in lk.trace) data[key] = [lk.trace[key]];
    return Plotly.update(gd, data, lk.layout, [0]);
  }

  /**
   * The ribbon colors to draw now: the originals (grey ones lighter in the dark look), hidden ones clear, everything
   * faded while a company is selected.
   * @param {boolean=} forDark the look to use (default: the look that is on now).
   * @return {Array} One color per ribbon.
   */
  function ribbonColors(forDark) {
    readRibbonKinds();
    if (forDark === undefined) forDark = dark;
    var base = DATA.linkColors.map(function (c, j) {
      if (j >= kinds.length) return c;                        // a helper ribbon: stays as Python made it
      if (ribbonHidden(j)) return "rgba(0,0,0,0)";
      return forDark ? darkLink(c, kinds[j]) : c;
    });
    return ribbonsDimmed ? base.map(dim) : base;
  }

  /**
   * The key line under the chart title, without the kinds of ribbon that are hidden.
   * @param {boolean=} forDark the look to use (default: the look that is on now); the moved-down ribbons are light grey in the dark look.
   * @return {string} The chart's title with the key line.
   */
  function titleNow(forDark) {
    if (forDark === undefined) forDark = dark;
    var cut = titleText0.indexOf("<br><sup>");
    if (cut < 0) return titleText0;
    var parts = [];
    if (!hid.lateral) parts.push("grey = stayed");
    parts.push("colored = moved up");
    if (!hid.down) parts.push(forDark ? "light grey = moved down" : "dark grey = moved down");
    var s = parts.join(", ");
    s = s.charAt(0).toUpperCase() + s.slice(1) + ".";
    if (hid.skip) s += " Ribbons that skip stages are hidden.";
    return titleText0.slice(0, cut) + "<br><sup>" + s + "</sup>";
  }

  /**
   * Draw the ribbons with the current hide / fade state (a hidden ribbon also gets no tooltip).
   * @param {boolean} withTitle true = also rewrite the chart's key line (needed when the Show/Hide choice changed).
   * @param {Object=} extraData more trace changes for the same redraw.
   * @param {Object=} extraLayout more layout changes for the same redraw.
   * @return {Promise} Plotly's promise (done when the chart has been redrawn).
   */
  function applyRibbons(withTitle, extraData, extraLayout) {
    readRibbonKinds();
    var data = { "link.color": [ribbonColors()],
                 "link.customdata": [hoverAll.map(function (t, j) { return j < kinds.length && ribbonHidden(j) ? "" : t; })] };
    var layout = extraLayout || {};
    if (withTitle && titleText0) layout["title.text"] = titleNow();
    for (var key in (extraData || {})) data[key] = extraData[key];
    return Plotly.update(gd, data, layout, [0]);
  }

  /**
   * Fade all ribbons (so the highlight stands out) or restore their original colors.
   * @param {boolean} dimmed true = fade, false = restore.
   */
  function setRibbons(dimmed) {
    ribbonsDimmed = dimmed;
    applyRibbons(false);
  }

  /**
   * Select a company: show its details, fade the ribbons and draw its highlight.
   * @param {number} i Row number of the company.
   */
  function choose(i) {
    current = i;
    sug.style.display = "none";
    showInfo(i);
    // the camera button appears as soon as a company is selected
    snapBtn.style.display = "inline-block";
    if (!rows[i][6]) { setRibbons(true); }
    else { setRibbons(false); }
    draw();
    // Plotly redraws asynchronously after restyle, so draw again a little later to be sure.
    setTimeout(draw, 400);
    setTimeout(draw, 1000);
  }

  /** Remove the selection: empty the search box and info text, erase the highlight, restore ribbons. */
  function clearAll() {
    current = null; q.value = ""; sug.style.display = "none"; info.innerHTML = "";
    svg.innerHTML = "";
    snapBtn.style.display = "none"; snapMsg.textContent = "";
    setRibbons(false);
  }

  /**
   * Measure every box on the screen. Plotly decides the final pixel positions, so the
   * highlight is placed by reading them back from the page.
   * @return {Object} Box number -> {l, r, t, h, y} (left, right, top, height, vertical centre; pixels,
   *     relative to the chart wrapper).
   */
  function nodeBoxes() {
    var wr = wrap.getBoundingClientRect(), out = {}, zm = zoom;      // the screen sizes are zoom times the chart's own
    var els = gd.querySelectorAll(".sankey-node");
    for (var n = 0; n < els.length; n++) {
      var d = els[n].__data__;
      if (!d || d.index === undefined || els[n].style.display === "none") continue;   // helpers and hidden months
      var rect = els[n].querySelector(".node-rect") || els[n];
      var b = rect.getBoundingClientRect();
      out[d.index] = { l: (b.left - wr.left) / zm, r: (b.right - wr.left) / zm, t: (b.top - wr.top) / zm,
                       h: Math.max(b.height / zm, 5), y: ((b.top + b.bottom) / 2 - wr.top) / zm };
    }
    return out;
  }

  /**
   * Create an SVG element with attributes (the HTML helper el() cannot make SVG).
   * @param {string} tag SVG element name, e.g. "path".
   * @param {Object} attrs Attribute name -> value.
   * @return {Element} The new element.
   */
  function mk(tag, attrs) {
    var e = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (var a in attrs) e.setAttribute(a, attrs[a]);
    return e;
  }

  /**
   * Draw the pink journey line and the pink outlines around the selected company's boxes.
   * Does nothing when no company is selected or the company is not on the chart.
   */
  function draw() {
    svg.innerHTML = "";
    if (current === null || rows[current][6]) return;
    // make the overlay exactly as big as the chart (its own size, not the zoomed size on the screen)
    svg.setAttribute("width", wrap.offsetWidth); svg.setAttribute("height", wrap.offsetHeight);
    var boxes = nodeBoxes(), snap = rows[current][4], via = rows[current][16] || [], pts = [], idx;
    // Pre-bucket companies start at the Pre box.
    if (rows[current][7] && DATA.pre >= 0 && boxes[DATA.pre]) pts.push(boxes[DATA.pre]);
    // One box per month the company exists in (found through the month_stage -> box number table). Before a month's
    // own box come the boxes of the stages the company only passed THROUGH during that month (via = [month, stage,
    // month, stage, ...] in order), so a company that went Lead, MQL, SQL and Opp inside one month does not look as
    // if it skipped MQL and SQL.
    var vi = 0;
    for (var k = 0; k < snap.length; k++) {
      while (vi + 1 < via.length && via[vi] === k) {
        idx = DATA.nodes[k + "_" + via[vi + 1]];
        if (idx !== undefined && boxes[idx]) pts.push(boxes[idx]);
        vi += 2;
      }
      if (snap[k] === "-") continue;
      idx = DATA.nodes[k + "_" + snap[k]];
      if (idx !== undefined && boxes[idx]) pts.push(boxes[idx]);
    }
    // From each box to the next: a smooth S-shaped curve when the next box is in a later column, or a straight line
    // from centre to centre when it is in the SAME column (a stage passed through that month). Short stubs join the
    // curves to the straight lines inside a box. Each line is drawn twice: a white underlay and the colored line.
    var lines = [], halo = dark ? "#0e1218" : "#fff";     // the white edge around the pink line (dark in the dark look)
    function toRight(a, b) { return b.l >= a.r - 1; }
    for (var p = 0; p + 1 < pts.length; p++) {
      var a = pts[p], b = pts[p + 1], cxa = (a.l + a.r) / 2, cxb = (b.l + b.r) / 2;
      if (toRight(a, b)) {
        var xm = (a.r + b.l) / 2;
        lines.push("M" + a.r + "," + a.y + " C" + xm + "," + a.y + " " + xm + "," + b.y + " " + b.l + "," + b.y);
        if (p + 2 < pts.length && !toRight(b, pts[p + 2])) lines.push("M" + b.l + "," + b.y + " L" + cxb + "," + b.y);
      } else {
        lines.push("M" + cxa + "," + a.y + " L" + cxb + "," + b.y);
        if (p + 2 < pts.length && toRight(b, pts[p + 2])) lines.push("M" + cxb + "," + b.y + " L" + b.r + "," + b.y);
      }
    }
    lines.forEach(function (dstr) {
      svg.appendChild(mk("path", { d: dstr, fill: "none", stroke: halo, "stroke-width": 8, "stroke-opacity": 0.9, "data-halo": "1" }));
      svg.appendChild(mk("path", { d: dstr, fill: "none", stroke: HI, "stroke-width": 4 }));
    });
    // A pink outline (with a white halo) around every box on the journey.
    pts.forEach(function (b) {
      svg.appendChild(mk("rect", { x: b.l - 4, y: b.y - b.h / 2 - 4, width: b.r - b.l + 8, height: b.h + 8,
                                   fill: "none", stroke: halo, "stroke-width": 6, "data-halo": "1" }));
      svg.appendChild(mk("rect", { x: b.l - 4, y: b.y - b.h / 2 - 4, width: b.r - b.l + 8, height: b.h + 8,
                                   fill: "none", stroke: HI, "stroke-width": 3 }));
    });
  }

  // --- Search box events -----------------------------------------------------------
  // Typing: update the suggestions; if exactly one company matches exactly, select it.
  q.addEventListener("input", function () {
    var res = search(q.value);
    matches = res.all;
    renderSuggestions(matches);
    if (res.exact === 1) choose(matches[0]);
  });
  // Enter selects the best match, Escape clears everything.
  q.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter" && matches.length) { ev.preventDefault(); choose(matches[0]); }
    if (ev.key === "Escape") clearAll();
  });
  // Show the suggestions again when the box regains focus; hide them (after a short delay
  // so a click on a suggestion still registers) when it loses focus.
  q.addEventListener("focus", function () { if (matches.length) renderSuggestions(matches); });
  q.addEventListener("blur", function () { setTimeout(function () { sug.style.display = "none"; }, 150); });
  document.getElementById("clear").addEventListener("click", clearAll);

  // ---- click a stage box to list its companies ----
  // idxKey: Plotly box number -> [month column, stage level] (the reverse of DATA.nodes).
  var idxKey = {};
  for (var key in DATA.nodes) { idxKey[DATA.nodes[key]] = key.split("_").map(Number); }
  // Popup elements.
  var mbg = document.getElementById("modalbg"), mtitle = document.getElementById("mtitle");
  var mfilter = document.getElementById("mfilter"), mcount = document.getElementById("mcount");
  var mlist = document.getElementById("mlist");
  // The popup can show three groups of companies for the clicked box:
  //   membersNow   = companies IN the stage at the end of that month (the first number on the box)
  //   membersEver  = companies that have EVER been in the stage up to that month (the bracketed number)
  //   membersShort = companies that ENTERED the stage during that month and LEFT it by the end of the next month
  // members is whichever group is showing; popMode ("now", "ever" or "short") says which one.
  // SHOW_MAX: list length cap.
  var members = [], membersNow = [], membersEver = [], membersShort = [], popMode = "now";
  var SHOW_MAX = 500;
  var mnow = document.getElementById("mnow"), mever = document.getElementById("mever");
  var mshort = document.getElementById("mshort");

  // Sorting. sortBy: "name" (alphabetical), "created" (create date) or "entered" (date entered the
  // stage). sortAsc: true = ascending, false = descending. The choice is kept while the page stays open.
  // It starts as Entered Stage, newest first. The Pre box and ribbon lists have no entry date, so for those the
  // list is shown A to Z (sortKey / sortUp below) without losing this choice for the next stage popup.
  var sortBy = "entered", sortAsc = false;
  var sortBtns = { name: document.getElementById("sname"), created: document.getElementById("screated"),
                   entered: document.getElementById("sentered") };
  var sortAscBtn = document.getElementById("sasc"), sortDscBtn = document.getElementById("sdsc");
  // For the stage popup that is open: popDay[row] = the day the company entered this stage (its latest
  // entry on or before the end of the month shown; days since 1970-01-01), popNew[row] = true when it
  // entered the stage DURING that month (shown as a red asterisk). popIsStage is false for the Pre box,
  // which has neither.
  var popDay = {}, popNew = {}, popIsStage = false;
  // popExcluded is true while the popup lists the companies that are not on the chart (they show why they are left out).
  var popExcluded = false;
  // For the "Only in stage for this month" group: popLeft[row] = the day the company left the stage, and
  // popWindow = [first day it may have entered, last day it may have left] (days since 1970-01-01).
  var popLeft = {}, popWindow = null;

  // "Show only" check boxes: one per stage a company can be IN NOW (its level is row field 15; the lowest box is
  // "Other"). nowOn[level] says whether that box is ticked; a company is listed only when the box for its current
  // stage is ticked. The order of the boxes and the level of the Other box come from the data (DATA.nowOrder and
  // DATA.otherLevel), so the page code does not depend on how many stages an account has.
  var NOW_ORDER = DATA.nowOrder, nowOn = {}, nowBoxes = {};
  NOW_ORDER.forEach(function (lv) {
    var lab = el("label", "nowbox"), box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    nowOn[lv] = true;
    box.addEventListener("change", function () { nowOn[lv] = box.checked; renderModal(); });
    lab.appendChild(box);
    lab.appendChild(document.createTextNode(" Now " + STAGE[lv]));
    document.getElementById("mchecks").appendChild(lab);
    nowBoxes[lv] = box;
  });

  /**
   * Tick or untick every "Show only" box (the list is not redrawn here).
   * @param {boolean} on true = tick all, false = untick all.
   */
  function setNowAll(on) {
    NOW_ORDER.forEach(function (lv) { nowOn[lv] = on; nowBoxes[lv].checked = on; });
  }

  /** The boxes every new popup starts with: all ticked except "Now Other" (companies in the Other box). */
  function setNowDefault() {
    setNowAll(true);
    nowOn[DATA.otherLevel] = false;
    nowBoxes[DATA.otherLevel].checked = false;
  }

  /** Tick "Now Other" as well: used when a popup is about the Other box itself, so its list is not empty. */
  function showOtherToo() {
    nowOn[DATA.otherLevel] = true;
    nowBoxes[DATA.otherLevel].checked = true;
  }

  /**
   * The last day of the month AFTER the month that starts on the given day.
   * @param {number} startDay First day of a month, as days since 1970-01-01.
   * @return {number} The last day of the following month, as days since 1970-01-01.
   */
  function nextMonthEndDay(startDay) {
    var d = new Date(startDay * 86400000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0) / 86400000;
  }

  /**
   * Turn a day number (days since 1970-01-01) into text like "2026-02-23".
   * @param {number} day The day number.
   * @return {string} The date as YYYY-MM-DD.
   */
  function dayText(day) {
    return new Date(day * 86400000).toISOString().slice(0, 10);
  }

  /**
   * Compare two companies (row numbers) for the popup's sort order. Companies that tie on the chosen
   * field are put in A to Z order, whichever direction was chosen, so the list never jumps around.
   * @param {number} a Row number of the first company.
   * @param {number} b Row number of the second company.
   * @return {number} Negative, zero or positive, as for Array.sort.
   */
  function compareRows(a, b) {
    var cmp = 0, key = sortKey(), up = sortUp();
    if (key === "created") {
      cmp = rows[a][3] < rows[b][3] ? -1 : rows[a][3] > rows[b][3] ? 1 : 0;      // YYYY-MM-DD text sorts correctly
    } else if (key === "entered") {
      cmp = (popDay[a] || 0) - (popDay[b] || 0);
    } else {
      cmp = lower[a][0] < lower[b][0] ? -1 : lower[a][0] > lower[b][0] ? 1 : 0;   // alphabetical (lexicographic)
    }
    if (cmp !== 0) return up ? cmp : -cmp;
    if (lower[a][0] !== lower[b][0]) return lower[a][0] < lower[b][0] ? -1 : 1;
    return a - b;
  }

  /** What the open popup is really sorted by: "Entered Stage" does not exist for the Pre box or a ribbon list, so A to Z is used there. */
  function sortKey() { return sortBy === "entered" && !popIsStage ? "name" : sortBy; }
  /** The direction the open popup is really sorted in (A to Z for those lists). */
  function sortUp() { return sortBy === "entered" && !popIsStage ? true : sortAsc; }
  /** A click on a sort button in such a list starts from what is shown (A to Z), so the buttons behave as they look. */
  function commitSort() { if (sortBy === "entered" && !popIsStage) { sortBy = "name"; sortAsc = true; } }

  /** Sort both groups of the open popup with the current choice (they may be the same list for the Pre box). */
  function sortLists() {
    membersNow.sort(compareRows);
    if (membersEver !== membersNow) membersEver.sort(compareRows);
    membersShort.sort(compareRows);
  }

  /** Show which sort buttons are active. */
  function showSortButtons() {
    Object.keys(sortBtns).forEach(function (key) {
      sortBtns[key].className = "sbtn" + (sortKey() === key ? " on" : "");
    });
    sortAscBtn.className = "sbtn" + (sortUp() ? " on" : "");
    sortDscBtn.className = "sbtn" + (sortUp() ? "" : " on");
  }

  /** Apply a changed sort choice: sort, update the buttons and redraw the list (the filter text stays). */
  function resort() {
    sortLists();
    showSortButtons();
    members = groupFor(popMode);
    renderModal();
  }

  /**
   * The list of companies for a group.
   * @param {string} mode "now", "ever" or "short".
   * @return {number[]} The row numbers of that group.
   */
  function groupFor(mode) {
    return mode === "ever" ? membersEver : mode === "short" ? membersShort : membersNow;
  }

  /**
   * Rebuild the popup list from `members`, applying the "Show only" boxes (the company's current stage must
   * be ticked) and the filter text (first 500 shown).
   */
  function renderModal() {
    var t = mfilter.value.trim().toLowerCase();
    var shown = members.filter(function (i) {
      return nowOn[rows[i][15]] && (!t || lower[i][0].indexOf(t) !== -1 || lower[i][1].indexOf(t) !== -1);
    });
    mlist.innerHTML = "";
    shown.slice(0, SHOW_MAX).forEach(function (i) {
      var r = rows[i];
      var d = el("div", "mrow");
      d.appendChild(el("b", "", r[0] || "(no name)"));
      if (popNew[i]) d.appendChild(el("span", "new", "*"));        // red asterisk: entered this stage this month
      var entered = (i in popDay) ? "   |   entered this stage " + dayText(popDay[i]) : "";
      if (popMode === "short" && (i in popLeft)) entered += "   |   left it " + dayText(popLeft[i]);
      d.appendChild(el("span", "sub", "   " + (r[1] || "no domain") + "   |   now: " + stageSince(r) +
                                      "   |   Created " + r[3] + entered + (popExcluded ? "   |   " + r[6] : "")));
      // Clicking a name closes the popup and shows that company's journey.
      d.addEventListener("click", function () {
        mbg.style.display = "none";
        q.value = r[0] || r[1];
        matches = search(q.value).all;
        choose(i);
      });
      mlist.appendChild(d);
    });
    mcount.textContent = shown.length.toLocaleString() + " of " + members.length.toLocaleString() +
      " companies" + (shown.length > SHOW_MAX ? " (showing the first " + SHOW_MAX + ", type to narrow)" : "") +
      (popMode === "ever" ? ", including ones that have since moved on" : "") +
      (popMode === "short" && popWindow ? ", entered on or after " + dayText(popWindow[0]) +
        " and left on or before " + dayText(popWindow[1]) : "") +
      (popExcluded ? ". Click a name to see its details and why it is not on the chart." : ". Click a name to see its journey.");
    if (popIsStage) {
      // the key to the red asterisk
      mcount.appendChild(document.createTextNode("  "));
      mcount.appendChild(el("span", "new", "*"));
      mcount.appendChild(document.createTextNode(" = entered this stage during this month."));
    }
  }

  /**
   * Switch the popup between the three groups of companies and redraw the list.
   * @param {string} mode "now" = in the stage at month end, "ever" = ever been in the stage,
   *     "short" = entered the stage this month and left it by the end of next month.
   */
  function setMode(mode) {
    popMode = mode;
    mnow.className = "mmode" + (mode === "now" ? " on" : "");
    mever.className = "mmode" + (mode === "ever" ? " on" : "");
    mshort.className = "mmode" + (mode === "short" ? " on" : "");
    members = groupFor(mode);
    mfilter.value = "";
    renderModal();
  }

  /**
   * Open the popup for a clicked box: collect its three groups of companies, tick all the "Show only" boxes,
   * sort them (A to Z unless another sort was chosen) and show the "in the stage at month end" group, with a
   * red asterisk after each company that entered the stage that month.
   * @param {number} nodeIdx Plotly's number of the clicked box.
   */
  function openStage(nodeIdx) {
    var _n = "__NOTICE_SHORT__";
    var title;
    popExcluded = false;
    membersNow = [];
    membersEver = [];
    membersShort = [];
    popDay = {};
    popNew = {};
    popLeft = {};
    popWindow = null;
    setNowDefault();                                       // every new popup starts with the "Show only" defaults
    if (nodeIdx === DATA.pre) {
      // the Pre box: every charted company flagged as belonging to the Pre bucket
      title = DATA.preName;
      for (var i = 0; i < rows.length; i++) if (rows[i][7] && !rows[i][6]) membersNow.push(i);
      // for the Pre box both groups are the same, so the switch is hidden
      membersEver = membersNow;
      document.getElementById("mmode").style.display = "none";
      // The Pre bucket is not a stage, so there is no "date entered stage" to sort by.
      popIsStage = false;
      sortBtns.entered.disabled = true;
    } else {
      // kl = [month column, stage level] for this box.
      var kl = idxKey[nodeIdx];
      // Not a real box (for example one of the invisible helper boxes): do nothing.
      if (!kl) return;
      if (kl[1] === DATA.otherLevel) showOtherToo();       // the Other box lists companies that are in Other, so show them
      title = STAGE[kl[1]] + " at the end of " + MONTHS[kl[0]];
      var want = String(kl[1]);
      // companies whose month-end stage string has this stage at this month
      for (var j = 0; j < rows.length; j++) {
        if (rows[j][4] && rows[j][4].charAt(kl[0]) === want) membersNow.push(j);
        // ever been in this stage: the company's first month in it is this month or earlier
        var first = rows[j][11];
        if (first && first.length && first[kl[1]] >= 0 && first[kl[1]] <= kl[0]) membersEver.push(j);
      }
      document.getElementById("mmode").style.display = "flex";
      // For every listed company work out (a) the day it ENTERED this stage: its latest entry on or
      // before the end of the month shown, and (b) whether any entry happened DURING that month. The
      // entries of a company are stored as [stage, day, stage, day, ...].
      popIsStage = true;
      sortBtns.entered.disabled = false;
      var monthStart = DATA.monthStartDays[kl[0]], monthEnd = DATA.monthEndDays[kl[0]];
      var tally = function (list) {
        list.forEach(function (idx) {
          if (idx in popDay) return;                       // already worked out (a company can be in both lists)
          var entries = rows[idx][14], best = null, fresh = false;
          for (var p = 0; entries && p + 1 < entries.length; p += 2) {
            if (entries[p] !== kl[1]) continue;            // an entry into a different stage
            var day = entries[p + 1];
            if (day <= monthEnd && (best === null || day > best)) best = day;
            if (day >= monthStart && day <= monthEnd) fresh = true;
          }
          popDay[idx] = best === null ? 0 : best;
          popNew[idx] = fresh;
        });
      };
      tally(membersNow);
      tally(membersEver);
      // "Only in stage for this month": a company qualifies when one of its visits to this stage STARTED during
      // the month shown and ENDED on or before the last day of the NEXT month. A visit ends at the company's next
      // entry (its path moves straight from one stage to another), so a visit that is still going does not count.
      popWindow = [monthStart, nextMonthEndDay(monthStart)];
      membersEver.forEach(function (idx) {
        var entries = rows[idx][14];
        for (var p = 0; entries && p + 3 < entries.length; p += 2) {
          if (entries[p] !== kl[1]) continue;              // an entry into a different stage
          var inDay = entries[p + 1], outDay = entries[p + 3];
          if (inDay >= popWindow[0] && inDay <= monthEnd && outDay <= popWindow[1]) {
            membersShort.push(idx);
            popLeft[idx] = outDay;
            break;
          }
        }
      });
    }
    sortLists();
    showSortButtons();
    // the three switch buttons show how many companies are in each group
    mnow.textContent = "In the stage at month end (" + membersNow.length.toLocaleString() + ")";
    mever.textContent = "Ever been in the stage (" + membersEver.length.toLocaleString() + ")";
    mshort.textContent = "Only in stage for this month (" + membersShort.length.toLocaleString() + ")";
    mtitle.textContent = title;
    setMode("now");
    mbg.style.display = "block";
    mfilter.focus();
  }

  /**
   * Open the popup for the companies that are in HubSpot but not on the chart (the "excluded from this graph" link).
   * It has the same tools as a stage popup (filter, sort, "Show only" boxes) and shows why each company is left out.
   * Like the Pre box it has one group only, so the three-way switch is hidden, and with no entry date it sorts A to Z.
   */
  function openExcluded() {
    popExcluded = true;
    membersNow = []; membersEver = []; membersShort = [];
    popDay = {}; popNew = {}; popLeft = {}; popWindow = null;
    setNowAll(true);                                       // every stage ticked, Other too: nothing is left out of the list
    for (var i = 0; i < rows.length; i++) if (rows[i][6] && String(rows[i][6]).indexOf("Not in the chart") === 0) membersNow.push(i);
    membersEver = membersNow;
    mtitle.textContent = "Companies in HubSpot that are excluded from this graph";
    document.getElementById("mmode").style.display = "none";
    popIsStage = false;
    sortBtns.entered.disabled = true;
    sortLists();
    showSortButtons();
    popMode = "now";
    members = membersNow;
    mfilter.value = "";
    renderModal();
    mbg.style.display = "block";
    mfilter.focus();
  }

  /**
   * Open the popup for a clicked ribbon: list the companies that made that move between two neighbouring
   * month ends (or that started in the Pre box and were in that stage at the end of the first month).
   * The popup has one group only, so the three-way switch is hidden.
   * @param {number} linkIdx Plotly's number of the clicked ribbon.
   */
  function openLink(linkIdx) {
    var lk = DATA.links && DATA.links[linkIdx];
    if (!lk) return;                                       // a helper ribbon: do nothing
    var fromPre = lk[0] === DATA.pre, a = null, b = idxKey[lk[1]];
    if (!fromPre) a = idxKey[lk[0]];
    if (!b || (!fromPre && !a)) return;
    popExcluded = false;
    membersNow = []; membersEver = []; membersShort = [];
    popDay = {}; popNew = {}; popLeft = {}; popWindow = null;
    setNowDefault();
    if (b[1] === DATA.otherLevel || (a && a[1] === DATA.otherLevel)) showOtherToo();   // a move into or out of Other
    for (var i = 0; i < rows.length; i++) {
      var s = rows[i][4];
      if (!s) continue;
      if (fromPre) {
        if (rows[i][7] && !rows[i][6] && s.charAt(0) === String(b[1])) membersNow.push(i);
      } else if (s.charAt(a[0]) === String(a[1]) && s.charAt(b[0]) === String(b[1])) {
        membersNow.push(i);
      }
    }
    membersEver = membersNow;
    var kind = fromPre ? "from " + DATA.preName : a[1] === b[1] ? "stayed" : b[1] > a[1] ? "moved up" : "moved down";
    mtitle.textContent = fromPre
      ? DATA.preName + " to " + STAGE[b[1]] + " at the end of " + MONTHS[b[0]]
      : STAGE[a[1]] + " at the end of " + MONTHS[a[0]] + " to " + STAGE[b[1]] + " at the end of " +
        MONTHS[b[0]] + " (" + kind + ")";
    document.getElementById("mmode").style.display = "none";
    popIsStage = false;
    sortBtns.entered.disabled = true;
    sortLists();
    showSortButtons();
    popMode = "now";
    members = membersNow;
    mfilter.value = "";
    renderModal();
    mbg.style.display = "block";
    mfilter.focus();
  }

  // Popup events: typing filters the list; the X, a click outside, or Escape closes it.
  mfilter.addEventListener("input", renderModal);
  // Sort buttons: choose what to sort by, and ascending or descending.
  Object.keys(sortBtns).forEach(function (key) {
    sortBtns[key].addEventListener("click", function () { commitSort(); sortBy = key; resort(); });
  });
  sortAscBtn.addEventListener("click", function () { commitSort(); sortAsc = true; resort(); });
  sortDscBtn.addEventListener("click", function () { commitSort(); sortAsc = false; resort(); });
  mnow.addEventListener("click", function () { setMode("now"); });
  mever.addEventListener("click", function () { setMode("ever"); });
  mshort.addEventListener("click", function () { setMode("short"); });
  document.getElementById("mall").addEventListener("click", function () { setNowAll(true); renderModal(); });
  document.getElementById("mnone").addEventListener("click", function () { setNowAll(false); renderModal(); });
  document.getElementById("mclose").addEventListener("click", function () { mbg.style.display = "none"; });
  mbg.addEventListener("mousedown", function (ev) { if (ev.target === mbg) mbg.style.display = "none"; });
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") mbg.style.display = "none"; });

  // ---- the "Copy funnel" button: copy every month's funnel numbers as plain text ----
  // For each month (newest first) one line per stage, in funnel order:  "MQL: 109 (+3)".
  // The number is how many companies have EVER been in the stage up to and including that month (the bracketed
  // number on the chart boxes); the bracket shows how many were added since the month before, "~" when none.
  // The first month has no month before it, so it shows the number only.
  // COPY_NAMES come from the data, one per stage from the bottom up: the account's own name for its first stage
  // (Subscriber, Prospect, Target ...), then Lead, MQL, SQL, Opp, Customer. "" = not part of the copied funnel (Other).
  var COPY_NAMES = DATA.copyNames || STAGE;

  /**
   * Build the text that the Copy funnel button copies.
   * @return {string} One block per month, separated by a blank line.
   */
  function funnelText(only) {
    var K = MONTHS.length, S = STAGE.length, ever = [], s, k;
    for (s = 0; s < S; s++) { ever.push([]); for (k = 0; k < K; k++) ever[s].push(0); }
    // count each company in the month it FIRST reached each stage (row field 11), then add the months up
    rows.forEach(function (r) {
      var first = r[11];
      if (!first || !first.length) return;
      for (var st = 0; st < S; st++) if (first[st] >= 0 && first[st] < K) ever[st][first[st]]++;
    });
    for (s = 0; s < S; s++) for (k = 1; k < K; k++) ever[s][k] += ever[s][k - 1];
    var blocks = [];
    for (k = K - 1; k >= 0; k--) {                         // newest month first
      if (only && !only[k]) continue;                      // a month that was not asked for
      var lines = [MONTHS[k]];
      for (s = 0; s < S; s++) {
        if (!COPY_NAMES[s]) continue;                      // the Other box is not part of the copied funnel
        var n = ever[s][k], line = COPY_NAMES[s] + ": " + n.toLocaleString("en-US");
        if (k > 0) { var added = n - ever[s][k - 1]; line += " (" + (added ? "+" + added.toLocaleString("en-US") : "~") + ")"; }
        lines.push(line);
      }
      blocks.push(lines.join("\n"));
    }
    return blocks.join("\n\n");
  }

  /**
   * Copy text with the old textarea trick (for browsers that do not offer the clipboard to this page).
   * @param {string} text The text.
   * @return {boolean} True when the browser says it was copied.
   */
  function copyOldWay(text) {
    var box = document.createElement("textarea");
    box.value = text; box.style.position = "fixed"; box.style.opacity = "0";
    document.body.appendChild(box); box.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(box);
    return ok;
  }

  // What to copy: null = only the newest month (the default); otherwise {id, text, lo, hi} (lo null = every month).
  var copyNow = null, copyMsg = "", copyMenu = null;

  /** Which months a copy choice covers, as an array of true/false per month (null = every month). */
  function copyMonths(spec) {
    var K = MONTHS.length, only = [], k;
    for (k = 0; k < K; k++) only.push(spec ? (spec.lo === null ? true : monthHit(k, spec.lo, spec.hi)) : k === K - 1);
    return only;
  }

  /** Copy the funnel text of a choice and flash "Copied!" on the button. */
  function copyFunnel(spec) {
    var text = funnelText(copyMonths(spec));
    var done = function (ok) {
      copyMsg = ok ? "Copied!" : "Copy failed";
      copyMenu.refresh();
      setTimeout(function () { copyMsg = ""; copyMenu.refresh(); }, 1500);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(copyOldWay(text)); });
    } else {
      done(copyOldWay(text));
    }
  }

  // ---- the camera button: save a picture of the page ----
  // The picture is built here in the browser (no extra library): the page heading and notes, the
  // selected company's panel (with its logo when the logo's server allows it), and the chart with
  // the pink highlight on top. The search box and buttons are left out.
  var snapBtn = document.getElementById("snap"), snapMsg = document.getElementById("snapmsg");
  var snapBusy = false;                      // true while a picture is being made (ignores double clicks)

  /**
   * Show a short status message next to the camera button.
   * @param {string} text The message.
   * @param {number} [ms] Clear it again after this many milliseconds (omit to keep it).
   */
  function snapSay(text, ms) {
    snapMsg.textContent = text;
    if (ms) setTimeout(function () { if (snapMsg.textContent === text) snapMsg.textContent = ""; }, ms);
  }

  /**
   * Load an image from a web address or a data address.
   * @param {string} src The address.
   * @return {Promise<HTMLImageElement>} Resolves with the loaded image.
   */
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { reject(new Error("an image could not be loaded")); };
      im.src = src;
    });
  }

  /**
   * Try to fetch a company logo in a way that lets it be drawn into the picture. Browsers only
   * allow that when the logo's server gives permission (a CORS header). Without it the logo is
   * still shown on the page, but cannot be put into the picture, so this returns null.
   * @param {string} url The logo address ("" for none).
   * @return {Promise<ImageBitmap|null>} The logo, or null.
   */
  async function logoBitmap(url) {
    if (!url) return null;
    try {
      var resp = await fetch(url, { mode: "cors", referrerPolicy: "no-referrer" });
      if (!resp.ok) return null;
      return await createImageBitmap(await resp.blob());
    } catch (e) {
      return null;
    }
  }

  /**
   * Lay coloured pieces of text out into lines that fit a width (used for the picture).
   * @param {CanvasRenderingContext2D} ctx A drawing context, only used to measure text.
   * @param {Array} pieces Items like {text, bold, color}, drawn one after the other.
   * @param {number|function(number): number} maxWidth Line width in pixels, or a function giving the width of
   *     line number k (0 = the first line of this text): the lines beside the logos are shorter than the rest.
   * @param {number} [size] Font size in pixels (default 13).
   * @return {Array} Lines; each line is a list of {text, font, color, x} (x = distance from the line start).
   */
  function layoutRich(ctx, pieces, maxWidth, size) {
    var lines = [[]], x = 0;
    var widthFor = typeof maxWidth === "function" ? maxWidth : function () { return maxWidth; };
    pieces.forEach(function (p) {
      var font = (p.bold ? "bold " : "") + (size || 13) + "px Arial, Helvetica, sans-serif";
      ctx.font = font;
      // split into words and the spaces between them, keeping the spaces
      p.text.split(/(\s+)/).forEach(function (word) {
        if (!word) return;
        var isSpace = !/\S/.test(word);
        var width = ctx.measureText(word).width;
        if (!isSpace && x > 0 && x + width > widthFor(lines.length - 1)) { lines.push([]); x = 0; }   // start a new line
        if (isSpace && x === 0) return;                                              // no spaces at the start of a line
        lines[lines.length - 1].push({ text: word, font: font, color: p.color, x: x });
        x += width;
      });
    });
    return lines;
  }

  /**
   * Test whether the browser lets this page read pixels back out of a canvas.
   * Firefox's fingerprinting protection ("resist fingerprinting"; some privacy add-ons and
   * browsers do the same) hands back RANDOM NOISE instead of the real pixels, and a PNG made
   * through a canvas is then a square of noise. The test paints two known colors on a tiny
   * canvas and checks that they come back unchanged.
   * @return {boolean} true when canvas pixels can be trusted.
   */
  function canvasReadable() {
    var c = document.createElement("canvas");
    c.width = 16;
    c.height = 16;
    var x = c.getContext("2d");
    if (!x) return false;
    x.fillStyle = "#123456"; x.fillRect(0, 0, 8, 16);
    x.fillStyle = "#fedcba"; x.fillRect(8, 0, 8, 16);
    var d = x.getImageData(0, 0, 16, 16).data, tol = 8;
    for (var py = 0; py < 16; py += 5) {
      for (var px = 0; px < 16; px += 3) {
        var i = (py * 16 + px) * 4, want = px < 8 ? [18, 52, 86] : [254, 220, 186];
        if (Math.abs(d[i] - want[0]) > tol || Math.abs(d[i + 1] - want[1]) > tol ||
            Math.abs(d[i + 2] - want[2]) > tol || Math.abs(d[i + 3] - 255) > tol) return false;
      }
    }
    return true;
  }

  /**
   * Lay "label: value" pairs out into lines (used for the picture, to match the page). A line
   * only breaks BETWEEN whole pairs; a pair that is longer than a whole line wraps inside itself.
   * Like the page, a pair that is too wide for the short lines beside the logos moves down below them.
   * @param {CanvasRenderingContext2D} ctx A drawing context, only used to measure text.
   * @param {Array} pairs Items [label, value].
   * @param {number|function(number): number} maxWidth Line width in pixels, or a function giving the width of
   *     line number k (0 = the first line of this text).
   * @return {Array} Lines; each line is a list of {text, font, color, x}. A line in the middle can be empty (skipped).
   */
  function layoutPairs(ctx, pairs, maxWidth) {
    var font = "12px Arial, Helvetica, sans-serif", gap = 28;
    var widthFor = typeof maxWidth === "function" ? maxWidth : function () { return maxWidth; };
    ctx.font = font;
    var lines = [[]], x = 0;
    pairs.forEach(function (pair) {
      var label = pair[0] + ":", value = pair[1];
      var labelW = ctx.measureText(label + " ").width, width = labelW + ctx.measureText(value).width;
      var cur = lines[lines.length - 1];
      var startX = cur.length ? x + gap : 0;
      if (cur.length && startX + width > widthFor(lines.length - 1)) {   // not enough room after the previous pair: the WHOLE pair moves down
        lines.push([]);
        cur = lines[lines.length - 1];
        startX = 0;
      }
      // Too wide for a short line beside the logos, but the lines below them are wider: move down to those.
      while (width > widthFor(lines.length - 1) && widthFor(lines.length) > widthFor(lines.length - 1)) {
        lines.push([]);
        cur = lines[lines.length - 1];
        startX = 0;
      }
      if (width <= widthFor(lines.length - 1)) {
        cur.push({ text: label, font: font, color: "#666", x: startX });
        cur.push({ text: value, font: font, color: "#111", x: startX + labelW });
        x = startX + width;
      } else {
        // longer than a whole line: it has to wrap inside itself
        lines.pop();                                       // (the current line is empty here)
        layoutRich(ctx, [{ text: label + " ", bold: false, color: "#666" },
                         { text: value, bold: false, color: "#111" }],
                   function (k) { return widthFor(lines.length + k); }, 12)
          .forEach(function (ln) { lines.push(ln); });
        lines.push([]);                                    // the next pair starts on a fresh line
        x = 0;
      }
    });
    while (lines.length && lines[lines.length - 1].length === 0) lines.pop();   // no empty lines at the end
    return lines;
  }

  /**
   * Work out what goes where in the picture. Shared by the PNG and the SVG versions.
   * @param {boolean} useLogo true = try to fetch the company logo so it can be drawn into a PNG.
   * @return {Promise<Object>} chartW/chartH (chart size), W (picture width), pad, top (where the
   *     company panel starts), chartTop (where the chart starts), totalH (picture height),
   *     cmds (the pieces of text to draw: {text, font, color, x, y}), bmp (the company logo or
   *     null), agency (the agency logo image or null) and agencyBox ({x, y, w, h} where it goes).
   */
  async function snapshotLayout(useLogo) {
    var _nb = "__NOTICE_B64__";
    var m = infoModel(current);
    var chartW = gd._fullLayout.width, chartH = gd._fullLayout.height;
    var W = Math.max(chartW, 900), pad = 20, lineH = 18;
    var font = function (bold, size) { return (bold ? "bold " : "") + size + "px Arial, Helvetica, sans-serif"; };
    var meas = document.createElement("canvas").getContext("2d");
    var bmp = useLogo ? await logoBitmap(m.logo) : null;   // null when the logo cannot be used in the picture
    // The agency logo is built into the page as a data address, so it can always be drawn.
    var agency = null, agencyW = 0, agencyH = 0;
    if (DATA.agencyLogoEmbedded) {
      try {
        agency = await loadImage(DATA.agencyLogo);
        var fitA = Math.min(64 / agency.naturalWidth, 48 / agency.naturalHeight, 1);
        agencyW = agency.naturalWidth * fitA;
        agencyH = agency.naturalHeight * fitA;
      } catch (e) {
        agency = null;
      }
    }
    // The logo column sits at the left: a 64 px place for the company logo (blank when there is none) with the
    // agency logo under it. Like on the page, the first lines of text run along its right side and the lines
    // below it continue to the left margin.
    var hasCol = !!(bmp || agency);
    var leftX = pad + (hasCol ? 76 : 0);
    var colH = hasCol ? 64 + (agency ? 8 + agencyH : 0) : 0;
    var beside = hasCol ? Math.ceil((colH + 6) / lineH) : 0;     // how many lines are shorter because of the logo column
    var narrowW = W - leftX - pad, wideW = W - 2 * pad;
    var widthAt = function (k) { return k < beside ? narrowW : wideW; };    // width of text line number k

    // --- the page heading, then ONE line with the note and the credit ---
    var cmds = [];                                   // everything to draw: {text, font, color, x, y}
    var y = pad + 24;
    var headingEl = document.querySelector("#head h1");
    cmds.push({ text: headingEl ? headingEl.textContent : "", font: font(true, 24), color: "#000", x: pad, y: y });
    y += 24;
    // The credit in the picture is its own text ("Created by <agency> on ..."), not the page's.
    var creditEl = document.getElementById("credit");
    var credit = creditEl.getAttribute("data-picture") || creditEl.innerText;
    var note = document.getElementById("excluded").innerText;
    cmds.push({ text: (note ? note + "   |   " : "") + credit, font: font(false, 13), color: "#555", x: pad, y: y });
    y += 18;

    // --- the selected company's panel (same text as under the search box) ---
    var top = y;
    var lines = layoutRich(meas, [{ text: m.name, bold: true, color: "#000" },
                                  { text: m.rest, bold: false, color: "#000" }], widthAt);
    var base2 = lines.length;
    lines = lines.concat(layoutRich(meas, [{ text: m.second, bold: false, color: "#333" }],
                                    function (k) { return widthAt(base2 + k); }));
    var base3 = lines.length;
    lines = lines.concat(layoutPairs(meas, m.details, function (k) { return widthAt(base3 + k); }));   // one flow of pairs
    lines.forEach(function (ln, k) {
      ln.forEach(function (tok) {
        cmds.push({ text: tok.text, font: tok.font, color: tok.color, x: (k < beside ? leftX : pad) + tok.x, y: top + 13 + k * lineH });
      });
    });
    // the agency logo goes under the company logo's place (which stays blank when there is no company logo)
    var agencyY = top + 72;
    var blockH = Math.max(lines.length * lineH, colH);
    var chartTop = top + blockH + 14;
    return { chartW: chartW, chartH: chartH, W: W, pad: pad, top: top, chartTop: chartTop,
             totalH: chartTop + chartH, cmds: cmds, bmp: bmp, agency: agency,
             agencyBox: { x: pad + (64 - agencyW) / 2, y: agencyY, w: agencyW, h: agencyH } };
  }

  /**
   * A copy of the pink highlight overlay for a picture: the white edges are white again (they are dark on screen in the dark look).
   * @return {Element} The copy.
   */
  function overlayCopy() {
    var copy = svg.cloneNode(true);
    copy.querySelectorAll("[data-halo]").forEach(function (e) { e.setAttribute("stroke", "#fff"); });
    return copy;
  }

  /**
   * A copy of the chart's data with the box outlines switched off. Plotly draws the chart
   * again from its data for the picture, and in that copy the two invisible helper boxes would
   * show a thin outline. The outlines of the real boxes are drawn again by realBoxOutlines().
   * The month names above the counts are a frozen row on the page, not part of the chart's own text, so they
   * are put back above the counts in this copy (each count block carries its column name in "name").
   * @return {Object} A figure ({data, layout}) for Plotly.toImage.
   */
  function figureWithoutOutlines() {
    var fig = JSON.parse(JSON.stringify({ data: gd.data, layout: gd.layout }));
    // A picture is always in the light look, whatever the screen shows.
    var lk = chartLook(false), key;
    for (key in lk.trace) setDeep(fig.data[0], key, lk.trace[key]);
    for (key in lk.layout) setDeep(fig.layout, key, lk.layout[key]);
    fig.data[0].node.line = { width: 0, color: "rgba(0,0,0,0)" };
    (fig.layout.annotations || []).forEach(function (a) {
      if (a.name && a.visible !== false) a.text = "<b>" + a.name + "</b><br>" + a.text;
    });
    return fig;
  }

  /**
   * The thin outline of every real box, read from what is drawn on the screen right now.
   * @return {Array} Items {x, y, w, h, stroke, lineWidth}, in pixels from the top left of the chart.
   */
  function realBoxOutlines() {
    var out = [], wrapBox = wrap.getBoundingClientRect();
    gd.querySelectorAll(".sankey-node").forEach(function (nodeEl) {
      if (!nodeEl.__data__ || DATA.dummyNodes.indexOf(nodeEl.__data__.index) !== -1 || nodeEl.style.display === "none") return;   // skip the helpers and hidden months
      var rectEl = nodeEl.querySelector(".node-rect");
      if (!rectEl) return;
      var style = getComputedStyle(rectEl), box = rectEl.getBoundingClientRect();
      if (style.stroke === "none") return;
      out.push({ x: (box.left - wrapBox.left) / zoom, y: (box.top - wrapBox.top) / zoom, w: box.width / zoom, h: box.height / zoom,
                 stroke: look0 ? look0.nodeLine : style.stroke, lineWidth: parseFloat(style.strokeWidth) || 0.5 });
    });
    return out;
  }

  /**
   * Check a finished PNG by decoding it again: its top left corner must be the white background.
   * Some privacy add-ons only scramble the final image export, which the early test in
   * canvasReadable cannot see; this catches that.
   * @param {Blob} blob The PNG.
   * @return {Promise<boolean>} true when the corner is white.
   */
  async function pngLooksRight(blob) {
    try {
      var bmp = await createImageBitmap(blob);
      var c = document.createElement("canvas");
      c.width = 4;
      c.height = 4;
      var x = c.getContext("2d");
      x.drawImage(bmp, 0, 0, 4, 4, 0, 0, 4, 4);
      var d = x.getImageData(0, 0, 4, 4).data;
      for (var i = 0; i < d.length; i += 4) {
        if (d[i] < 240 || d[i + 1] < 240 || d[i + 2] < 240) return false;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * Build the picture as a PNG file.
   * @return {Promise<Blob>} The picture. If the browser scrambled it, an error with the property
   *     "scrambled" set to true is thrown instead, so the caller can use the SVG picture.
   */
  async function buildSnapshot() {
    var _n = "__NOTICE_SHORT__";
    var L = await snapshotLayout(true);
    var chartW = L.chartW, chartH = L.chartH, W = L.W, pad = L.pad, top = L.top, chartTop = L.chartTop;
    var totalH = L.totalH, bmp = L.bmp;

    // --- picture size: DATA.pictureScale (set by PICTURE_SCALE) pixels per screen pixel, reduced
    //     if needed to stay within the browser's canvas limits ---
    var s = Math.min(DATA.pictureScale || 1, 16000 / W, 16000 / totalH, Math.sqrt(2.4e8 / (W * totalH)));
    var canvas = document.createElement("canvas");
    canvas.width = Math.round(W * s);
    canvas.height = Math.round(totalH * s);
    var ctx = canvas.getContext("2d");
    ctx.scale(s, s);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, totalH);
    L.cmds.forEach(function (c) { ctx.font = c.font; ctx.fillStyle = c.color; ctx.fillText(c.text, c.x, c.y); });

    // --- the company logo, scaled to fit a 64 pixel box, and the agency logo under it ---
    if (bmp) {
      ctx.strokeStyle = "#ddd";
      ctx.strokeRect(pad + 0.5, top + 0.5, 63, 63);
      var fit = Math.min(56 / bmp.width, 56 / bmp.height, 1);
      var lw = bmp.width * fit, lh = bmp.height * fit;
      ctx.drawImage(bmp, pad + (64 - lw) / 2, top + (64 - lh) / 2, lw, lh);
    }
    if (L.agency) ctx.drawImage(L.agency, L.agencyBox.x, L.agencyBox.y, L.agencyBox.w, L.agencyBox.h);

    // --- the chart (drawn by Plotly) and the pink highlight on top of it ---
    var chartUrl = await Plotly.toImage(figureWithoutOutlines(), { format: "png", width: chartW, height: chartH, scale: s });
    ctx.drawImage(await loadImage(chartUrl), 0, chartTop, chartW, chartH);
    realBoxOutlines().forEach(function (o) {
      ctx.strokeStyle = o.stroke;
      ctx.lineWidth = o.lineWidth;
      ctx.strokeRect(o.x, chartTop + o.y, o.w, o.h);
    });
    if (svg.childNodes.length) {
      var ov = overlayCopy();
      ov.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      ov.setAttribute("width", chartW);
      ov.setAttribute("height", chartH);
      var svgUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(ov));
      ctx.drawImage(await loadImage(svgUrl), 0, chartTop, chartW, chartH);
    }

    // Last safety check: the top left corner is plain white background. If it is not, the
    // browser scrambled the pixels (privacy protection), so stop instead of saving noise.
    var corner = ctx.getImageData(0, 0, 2, 2).data;
    var scrambled = new Error("the browser scrambled the picture (privacy protection). Allow canvas data for this page, or use Chrome or Edge");
    scrambled.scrambled = true;
    if (corner[0] < 240 || corner[1] < 240 || corner[2] < 240) throw scrambled;
    var png = await new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { if (b) resolve(b); else reject(new Error("the picture could not be encoded")); }, "image/png");
    });
    if (!(await pngLooksRight(png))) throw scrambled;     // the exported file itself came out scrambled
    return png;
  }

  /**
   * Build the picture as an SVG file. Used instead of the PNG when the browser blocks reading
   * canvas pixels (see canvasReadable). An SVG is a vector drawing made of text and shapes, so
   * no canvas is involved: it cannot be scrambled, stays sharp at any size, and opens in any
   * browser. It is built from the same layout as the PNG, but without the company logo.
   * @return {Promise<Blob>} The picture.
   */
  async function buildSnapshotSvg() {
    var L = await snapshotLayout(false);
    var esc = function (t) {
      return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    };
    var parts = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + L.W +
        '" height="' + L.totalH + '" viewBox="0 0 ' + L.W + " " + L.totalH + '">',
      '<rect width="100%" height="100%" fill="#ffffff"/>'
    ];
    // the text: heading, notes, company panel and detail lines
    L.cmds.forEach(function (c) {
      if (!/\S/.test(c.text)) return;               // spaces only: nothing to draw
      var size = parseFloat((/(\d+(?:\.\d+)?)px/.exec(c.font) || [0, 13])[1]);
      parts.push('<text x="' + c.x + '" y="' + c.y + '" font-family="Arial, Helvetica, sans-serif" font-size="' + size +
                 '"' + (/^bold /.test(c.font) ? ' font-weight="bold"' : "") + ' fill="' + esc(c.color) +
                 '" xml:space="preserve">' + esc(c.text) + "</text>");
    });
    // the agency logo (built into the page, so it can be placed in the file)
    if (L.agency) {
      parts.push('<image x="' + L.agencyBox.x + '" y="' + L.agencyBox.y + '" width="' + L.agencyBox.w + '" height="' + L.agencyBox.h +
                 '" href="' + esc(DATA.agencyLogo) + '" xlink:href="' + esc(DATA.agencyLogo) + '"/>');
    }
    // the chart: Plotly draws it as SVG, which is placed in the picture as an embedded image
    var chartUrl = await Plotly.toImage(figureWithoutOutlines(), { format: "svg", width: L.chartW, height: L.chartH });
    var chartText = chartUrl.indexOf(";base64,") !== -1
      ? atob(chartUrl.slice(chartUrl.indexOf(";base64,") + 8))
      : decodeURIComponent(chartUrl.slice(chartUrl.indexOf(",") + 1));
    var chartB64 = btoa(unescape(encodeURIComponent(chartText)));
    parts.push('<image x="0" y="' + L.chartTop + '" width="' + L.chartW + '" height="' + L.chartH +
               '" href="data:image/svg+xml;base64,' + chartB64 + '" xlink:href="data:image/svg+xml;base64,' + chartB64 + '"/>');
    // the thin outline of every real box
    realBoxOutlines().forEach(function (o) {
      parts.push('<rect x="' + o.x + '" y="' + (L.chartTop + o.y) + '" width="' + o.w + '" height="' + o.h +
                 '" fill="none" stroke="' + esc(o.stroke) + '" stroke-width="' + o.lineWidth + '"/>');
    });
    // the pink highlight (the overlay is already SVG)
    if (svg.childNodes.length) {
      var ov = overlayCopy();
      ov.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      ov.setAttribute("x", 0);
      ov.setAttribute("y", L.chartTop);
      ov.setAttribute("width", L.chartW);
      ov.setAttribute("height", L.chartH);
      parts.push(new XMLSerializer().serializeToString(ov));
    }
    parts.push("</svg>");
    return new Blob([parts.join("\n")], { type: "image/svg+xml" });
  }

  /**
   * A file name for the picture, for example "Funnel Tracking - Acme - 2026-10-28.png".
   * Characters that are not allowed in file names are replaced.
   * @param {string} ext The file ending without the dot ("png" or "svg").
   * @return {string} The file name.
   */
  function snapshotName(ext) {
    var headingEl = document.querySelector("#head h1");
    var heading = (headingEl && headingEl.textContent) || "Funnel Tracking";
    var r = rows[current], who = r[0] || r[1] || "company";
    var d = new Date(), two = function (n) { return (n < 10 ? "0" : "") + n; };
    var stamp = d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
    var base = (heading + " - " + who + " - " + stamp).replace(/[\\\/:*?"<>|]+/g, "-").slice(0, 120);
    return base + "." + ext;
  }

  /**
   * The camera button: ask where to save, build the picture and save it.
   * Chrome and Edge show a "Save as" window so you choose the folder and name. Other browsers
   * cannot do that, so the picture is downloaded the normal way (the browser's own download
   * setting decides whether it asks where to save).
   * Normally the picture is a PNG. If the browser blocks reading canvas pixels (Firefox with
   * fingerprinting protection) a PNG would be a square of noise, so an SVG picture is saved
   * instead and a message explains why.
   */
  async function takeSnapshot() {
    var _n = "__NOTICE_SHORT__";
    if (current === null || snapBusy) return;
    snapBusy = true;
    try {
      var asPng = canvasReadable();                // false = the browser would scramble a PNG
      var fileName = snapshotName(asPng ? "png" : "svg");
      var handle = null;
      // Ask WHERE to save first, while the click is still fresh: browsers only allow the
      // save window straight after a click.
      if (window.showSaveFilePicker) {
        try {
          handle = await window.showSaveFilePicker({
            suggestedName: fileName,
            types: [asPng ? { description: "PNG image", accept: { "image/png": [".png"] } }
                          : { description: "SVG image", accept: { "image/svg+xml": [".svg"] } }]
          });
        } catch (e) {
          if (e && e.name === "AbortError") { snapBusy = false; return; }   // Cancel was pressed: do nothing
          handle = null;                                                    // any other problem: fall back to a normal download
        }
      }
      snapSay("Creating the picture ...");
      draw();                                      // make sure the highlight matches what is on screen
      var blob;
      if (asPng) {
        try {
          blob = await buildSnapshot();
        } catch (e) {
          // A scrambled PNG: use the SVG picture instead (not possible once a PNG file name was chosen in the Save-as window).
          if (handle || !(e && e.scrambled)) throw e;
          asPng = false;
          fileName = snapshotName("svg");
        }
      }
      if (!asPng) blob = await buildSnapshotSvg();
      if (handle) {
        var writer = await handle.createWritable();
        await writer.write(blob);
        await writer.close();
      } else {
        var url = URL.createObjectURL(blob), link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      }
      if (asPng) {
        snapSay("Picture saved.", 4000);
      } else {
        snapSay("Saved as an SVG picture (open it in a browser) because your browser's privacy protection blocks PNG " +
                "images. If Firefox asks about canvas data, choose Allow and click the camera again, or use Chrome or Edge.", 20000);
      }
    } catch (e) {
      snapSay("Could not save the picture: " + (e && e.message ? e.message : e), 12000);
    }
    snapBusy = false;
    refit();                                           // the window may have changed while the picture was made
  }
  snapBtn.addEventListener("click", takeSnapshot);

  // ---- moving around the chart: the compass arrows and the starting position ----
  // The chart scrolls inside the "scroller" box (both scroll bars are always shown). The four compass arrows
  // jump to an edge, and the chart starts scrolled as far up and as far right as it can go.
  var scroller = document.getElementById("scroller");
  var compass = { n: document.getElementById("cn"), w: document.getElementById("cw"),
                  e: document.getElementById("ce"), s: document.getElementById("cs") };

  /**
   * Scroll the chart all the way to one edge. Only that direction changes: the north and south arrows move
   * up and down, the west and east arrows move sideways, so the other position is kept.
   * @param {string} dir "n" = top-most, "s" = bottom-most, "w" = left-most, "e" = right-most.
   */
  function goEdge(dir) {
    var opts = { behavior: "smooth" };
    if (dir === "n") opts.top = 0;
    if (dir === "s") opts.top = scroller.scrollHeight - scroller.clientHeight;
    if (dir === "w") opts.left = 0;
    if (dir === "e") opts.left = scroller.scrollWidth - scroller.clientWidth;
    scroller.scrollTo(opts);
  }

  /** Grey out each compass arrow while the chart is already at that edge (or cannot move that way at all). */
  function showCompass() {
    var maxX = scroller.scrollWidth - scroller.clientWidth, maxY = scroller.scrollHeight - scroller.clientHeight;
    compass.n.disabled = scroller.scrollTop <= 2;
    compass.s.disabled = scroller.scrollTop >= maxY - 2;
    compass.w.disabled = scroller.scrollLeft <= 2;
    compass.e.disabled = scroller.scrollLeft >= maxX - 2;
  }

  /** Put the chart in its starting position: scrolled as far right and as far up as possible. */
  function goStart() {
    scroller.scrollLeft = scroller.scrollWidth - scroller.clientWidth;
    scroller.scrollTop = 0;
    showCompass();
  }

  Object.keys(compass).forEach(function (dir) {
    compass[dir].addEventListener("click", function () { goEdge(dir); });
  });
  scroller.addEventListener("scroll", showCompass);
  window.addEventListener("resize", showCompass);
  goStart();

  // ---- the frozen month names ----
  // One row with just the column names (the months, and the Pre bucket). It sits right above the counts at the top
  // of the chart and sticks to the top of the chart box while you scroll up and down (CSS: position sticky).
  // DATA.columns = [[name, x], ...] where x is the column's place across the plot area (0 = left edge, 1 = right edge).
  var monthRow = document.getElementById("months");
  DATA.columns.forEach(function (c) { monthRow.appendChild(el("span", "mcol", c[0])); });

  /**
   * Place the month names: each one over its column, and the whole row just above the counts. Plotly decides
   * where the columns and the counts really are, so this reads them back from the drawn chart. It runs again
   * every time Plotly redraws.
   */
  function placeMonthRow() {
    var size = gd._fullLayout && gd._fullLayout._size;
    if (!size) return;
    DATA.columns.forEach(function (c, k) {
      var span = monthRow.childNodes[k];
      span.style.display = columnShown(k) ? "" : "none";             // a month the Dates menu has hidden
      span.style.left = ((size.l + colX[k] * size.w) * zoom) + "px";
    });
    // The top of the highest count block drawn by plotly (the month names at the bottom are much lower down).
    var wrapTop = wrap.getBoundingClientRect().top, y = Infinity;
    gd.querySelectorAll(".annotation").forEach(function (a) {
      y = Math.min(y, a.getBoundingClientRect().top - wrapTop);
    });
    var row = monthRow.offsetHeight, gap = Math.max(0, (isFinite(y) ? y : row + 2) - row - 2);
    monthRow.style.marginTop = gap + "px";                   // the row sits 2 px above the counts ...
    monthRow.style.marginBottom = -(gap + row) + "px";       // ... and takes no room, so the chart is not pushed down
  }

  // the two invisible boxes and the invisible ribbon that keep plotly's box sizes right
  /**
   * Hide the invisible helper boxes and ribbons that the Python code added to keep
   * Plotly's box sizes correct. They are transparent already; hiding them also removes
   * them from mouse hovering and clicking.
   */
  function hideDummies() {
    gd.querySelectorAll(".sankey-node").forEach(function (e) {
      var d = e.__data__;
      if (!d) return;
      var c = nodeColumn(d.index);
      var lv = idxKey[d.index];
      e.style.display = DATA.dummyNodes.indexOf(d.index) !== -1 || (c !== undefined && !columnShown(c)) ||
                        (VAR.hideOther && lv && lv[1] === DATA.otherLevel) ? "none" : "";
    });
    gd.querySelectorAll(".sankey-link").forEach(function (e) {
      var d = e.__data__;
      var idx = d && (d.link ? d.link.index : d.index);
      var real = idx !== undefined && idx < DATA.links.length;
      e.style.display = DATA.dummyLinks.indexOf(idx) !== -1 || (real && ribbonHidden(idx)) ? "none" : "";
    });
  }

  // The box that Plotly's HTML puts around the chart: it carries the chart's width and height as fixed sizes, so it has to
  // be resized together with the chart (the Ribbon width menu changes the height, the Dates menu the width).
  var plotBox = gd.parentNode;

  // --- Zoom: the  -  fit  100%  +  buttons -----------------------------------------------------------------------------
  // The chart (#wrap) is drawn at its own size and scaled on the screen with a CSS transform; #zoomhost around it gets
  // the scaled size, so the scroll bars match what is seen. When the chart is as wide as the window, zooming out also
  // makes it that much wider, so it still fills the window (like zooming a web page). The frozen month row sits outside
  // the scaled chart, so its positions are multiplied by the zoom (see placeMonthRow).
  var ZOOMS = [0.1, 0.15, 0.2, 0.25, 0.33, 0.4, 0.5, 0.6, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  var zoomHost = document.getElementById("zoomhost");
  var zoomBtn = { out: document.getElementById("zout"), fit: document.getElementById("zfit"),
                  val: document.getElementById("zval"), inn: document.getElementById("zin") };
  // The chart's width in pixels, or null when it is as wide as the window (the Dates menu changes this).
  var widthPx = /px$/.test(wrap.style.width) ? parseFloat(wrap.style.width) : null;

  /** Put the chart, its holder, the month row and the buttons in line with the zoom and the chart's width. */
  function syncZoomBox() {
    var css = widthPx === null ? (100 / zoom) + "%" : widthPx + "px";
    wrap.style.width = plotBox.style.width = css;
    wrap.style.transform = zoom === 1 ? "" : "scale(" + zoom + ")";
    zoomHost.style.width = widthPx === null ? "100%" : Math.round(widthPx * zoom) + "px";
    zoomHost.style.height = Math.round(wrap.offsetHeight * zoom) + "px";
    monthRow.style.width = zoomHost.offsetWidth + "px";
    monthRow.style.fontSize = Math.max(9, Math.min(18, 12 * zoom)) + "px";
    document.getElementById("zvaltxt").textContent = Math.round(zoom * 100) + "%";
    zoomBtn.out.disabled = zoom <= ZOOMS[0] + 1e-9;
    zoomBtn.inn.disabled = zoom >= ZOOMS[ZOOMS.length - 1] - 1e-9;
    zoomBtn.val.title = zoom === 1 ? "The chart is at 100%" : "Back to 100%";
  }

  /**
   * Zoom the chart, keeping the middle of what is on the screen where it is.
   * @param {number} z The new zoom (1 = 100%); it is kept between the smallest and the largest step.
   */
  function setZoom(z) {
    z = Math.min(ZOOMS[ZOOMS.length - 1], Math.max(ZOOMS[0], z));
    if (Math.abs(z - zoom) < 1e-9) return;
    var cx = (scroller.scrollLeft + scroller.clientWidth / 2) / zoom, cy = (scroller.scrollTop + scroller.clientHeight / 2) / zoom;
    zoom = z;
    syncZoomBox();
    if (widthPx === null) { delete gd.layout.width; Plotly.relayout(gd, { autosize: true }); }   // as wide as the window again
    scroller.scrollLeft = Math.max(0, cx * z - scroller.clientWidth / 2);
    scroller.scrollTop = Math.max(0, cy * z - scroller.clientHeight / 2);
    refit();
    placeMonthRow();
    showCompass();
    setTimeout(draw, 80);
  }

  /** The zoom at which the whole chart is in view (both ways), at most 100%... or more when the chart is small. */
  function fitZoom() {
    var h = wrap.offsetHeight, z = scroller.clientHeight / h;
    if (widthPx !== null) z = Math.min(z, scroller.clientWidth / widthPx);
    return Math.min(2, z);
  }

  zoomBtn.out.addEventListener("click", function () {
    for (var n = ZOOMS.length - 1; n >= 0; n--) if (ZOOMS[n] < zoom - 1e-9) { setZoom(ZOOMS[n]); return; }
  });
  zoomBtn.inn.addEventListener("click", function () {
    for (var n = 0; n < ZOOMS.length; n++) if (ZOOMS[n] > zoom + 1e-9) { setZoom(ZOOMS[n]); return; }
  });
  zoomBtn.val.addEventListener("click", function () { setZoom(1); });
  zoomBtn.fit.addEventListener("click", function () { setZoom(fitZoom()); goEdge("n"); });
  // The Fit ribbon width follows the size of the chart box (window size, the selected company's panel, zoom).
  if (window.ResizeObserver) {
    var fitTimer = null;
    new ResizeObserver(function () {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(function () { refit(); syncZoomBox(); }, 120);
    }).observe(scroller);
  }

  // --- Drop-down menus -------------------------------------------------------------------------------------------
  // One small component builds the four menus on the toolbar (Random, Dates, Show/Hide, Ribbon width), so they all
  // look and work the same: click the button to open the menu, click an item to choose it, Esc or a click anywhere
  // else closes it, and the arrow keys, Home, End and Enter work too.
  var openDD = null;                       // the menu that is open now (only one at a time)

  // Small line icons for the drop-down buttons (the other buttons carry theirs in page.html). They take the button's text colour.
  var ICONS = {random: "<svg class=\"bicon\" viewBox=\"0 0 16 16\" width=\"15\" height=\"15\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"2\" y=\"2\" width=\"12\" height=\"12\" rx=\"2.5\"/><circle cx=\"5.6\" cy=\"5.6\" r=\".7\" fill=\"currentColor\"/><circle cx=\"10.4\" cy=\"10.4\" r=\".7\" fill=\"currentColor\"/><circle cx=\"8\" cy=\"8\" r=\".7\" fill=\"currentColor\"/></svg>",
    copy: "<svg class=\"bicon\" viewBox=\"0 0 16 16\" width=\"15\" height=\"15\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"5.5\" y=\"5.5\" width=\"8\" height=\"8.5\" rx=\"1.5\"/><path d=\"M10.5 3.5v-.2A1.3 1.3 0 0 0 9.2 2H3.8A1.3 1.3 0 0 0 2.5 3.3v6.4A1.3 1.3 0 0 0 3.8 11h.7\"/></svg>",
    dates: "<svg class=\"bicon\" viewBox=\"0 0 16 16\" width=\"15\" height=\"15\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"2\" y=\"3.2\" width=\"12\" height=\"10.8\" rx=\"2\"/><path d=\"M2 6.8h12M5.3 1.8v2.6M10.7 1.8v2.6\"/></svg>",
    hide: "<svg class=\"bicon\" viewBox=\"0 0 16 16\" width=\"15\" height=\"15\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M1.2 8S3.6 3.6 8 3.6 14.8 8 14.8 8 12.4 12.4 8 12.4 1.2 8 1.2 8z\"/><circle cx=\"8\" cy=\"8\" r=\"2.1\"/></svg>",
    scale: "<svg class=\"bicon\" viewBox=\"0 0 16 16\" width=\"15\" height=\"15\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2 3.6h12\" stroke-width=\"1\"/><path d=\"M2 7.8h12\" stroke-width=\"2.4\"/><path d=\"M2 13h12\" stroke-width=\"3.6\"/></svg>"};

  /**
   * Turn an empty element of the toolbar into a drop-down menu.
   * @param {Element} host The empty <span> in the toolbar.
   * @param {Object} o The options:
   *   face()      text on the button (read again by refresh());
   *   title       tooltip of the button (text, or a function);
   *   active()    true = draw the button highlighted (something is switched on);
   *   split       a function: the button then does that on its own and a small arrow next to it opens the menu;
   *   faceDisabled()  true = the button itself is greyed out (a split button only);
   *   checks      true = the items are tick boxes (any number can be ticked) instead of a choice of one;
   *   items()     the items now, each {text, note, title, checked, disabled, keepOpen, run} or {sep: true} or {node: element}.
   * @return {Object} {host, refresh, render, close}.
   */
  function makeMenu(host, o) {
    host.className = "dd" + (o.split ? " split" : "");
    var lab = el("span", "ddlabel", "");
    var face = el("button", "ddface", "");
    face.type = "button";
    if (o.icon && ICONS[o.icon]) { var ic = el("span", "ddicon", ""); ic.innerHTML = ICONS[o.icon]; face.appendChild(ic); }
    face.appendChild(lab);
    var caret = null;
    if (o.split) {
      caret = el("button", "ddcaretbtn", "");
      caret.type = "button";
      caret.setAttribute("aria-label", "More choices");
      caret.appendChild(el("span", "ddcaret", ""));
    } else {
      face.appendChild(el("span", "ddcaret", ""));
    }
    var menu = el("div", "ddmenu", "");
    menu.setAttribute("role", "menu");
    host.appendChild(face);
    if (caret) host.appendChild(caret);
    host.appendChild(menu);
    var opener = caret || face;            // the button that opens the menu
    opener.setAttribute("aria-haspopup", "menu");
    opener.setAttribute("aria-expanded", "false");
    var self = { host: host };

    /** The items that can be chosen right now, in order. */
    function itemButtons() { return Array.prototype.slice.call(menu.querySelectorAll("button.dditem:not(:disabled)")); }

    /** Fill the menu with the current items. */
    function render() {
      menu.innerHTML = "";
      o.items().forEach(function (it) {
        if (it.sep) { menu.appendChild(el("div", "ddsep", "")); return; }
        if (it.node) { menu.appendChild(it.node); return; }
        var b = el("button", "dditem" + (it.checked ? " on" : ""), "");
        b.type = "button";
        b.setAttribute("role", it.checked === undefined ? "menuitem" : (o.checks ? "menuitemcheckbox" : "menuitemradio"));
        if (it.checked !== undefined) b.setAttribute("aria-checked", it.checked ? "true" : "false");
        b.appendChild(el("span", "ddtick", ""));
        b.appendChild(el("span", "ddtext", it.text));
        if (it.note) b.appendChild(el("span", "ddnote", it.note));
        if (it.title) b.title = it.title;
        if (it.disabled) b.disabled = true;
        b.addEventListener("click", function () {
          if (it.keepOpen) {                                // stay open, so several ticks can be changed in a row
            var at = itemButtons().indexOf(b);
            it.run();
            render();
            var again = itemButtons();
            if (again[at]) again[at].focus();
          } else {
            close(true);
            it.run();
          }
        });
        menu.appendChild(b);
      });
    }

    /** Close the menu (and put the keyboard focus back on its button when asked to). */
    function close(refocus) {
      if (!host.classList.contains("open")) return;
      host.classList.remove("open");
      opener.setAttribute("aria-expanded", "false");
      if (openDD === self) openDD = null;
      if (refocus) opener.focus();
    }

    /** Open the menu (and move the focus to its first item when asked to). */
    function open(focusFirst) {
      if (openDD && openDD !== self) openDD.close(false);
      render();
      host.classList.add("open");
      opener.setAttribute("aria-expanded", "true");
      menu.style.left = ""; menu.style.right = "";
      var r = menu.getBoundingClientRect();
      if (r.right > window.innerWidth - 8) { menu.style.left = "auto"; menu.style.right = "0"; }   // keep it on the screen
      openDD = self;
      if (focusFirst) { var bs = itemButtons(); if (bs.length) bs[0].focus(); }
    }

    opener.addEventListener("click", function () { if (host.classList.contains("open")) close(false); else open(false); });
    opener.addEventListener("keydown", function (ev) {
      if (ev.key === "ArrowDown") { ev.preventDefault(); open(true); }
      else if (ev.key === "Escape" && host.classList.contains("open")) { ev.preventDefault(); ev.stopPropagation(); close(true); }
    });
    if (caret) face.addEventListener("click", function () { close(false); o.split(); });
    menu.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(true); return; }
      if (ev.key === "Tab") { close(false); return; }
      if (ev.target && ev.target.tagName === "INPUT") return;            // the date boxes keep their own arrow keys
      var bs = itemButtons(), at = bs.indexOf(document.activeElement);
      if (!bs.length) return;
      if (ev.key === "ArrowDown") { ev.preventDefault(); bs[(at + 1) % bs.length].focus(); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); bs[(at - 1 + bs.length) % bs.length].focus(); }
      else if (ev.key === "Home") { ev.preventDefault(); bs[0].focus(); }
      else if (ev.key === "End") { ev.preventDefault(); bs[bs.length - 1].focus(); }
    });

    /** Redraw the button (its text, highlight and tooltip). */
    self.refresh = function () {
      lab.textContent = o.face();
      host.classList.toggle("active", !!(o.active && o.active()));
      var t = typeof o.title === "function" ? o.title() : o.title;
      if (t) face.title = t;
      face.disabled = !!(o.faceDisabled && o.faceDisabled());
    };
    self.render = render;
    self.close = close;
    self.refresh();
    return self;
  }

  // A click anywhere else closes the open menu. The click's path is read (not ev.target.contains), because choosing a
  // tick box redraws the menu's items, and the clicked item is no longer on the page by the time the click gets here.
  document.addEventListener("click", function (ev) {
    if (!openDD) return;
    var path = ev.composedPath ? ev.composedPath() : [];
    if (path.indexOf(openDD.host) === -1 && !openDD.host.contains(ev.target)) openDD.close(false);
  });

  // --- The Random menu --------------------------------------------------------------------------------------------
  // A split button: the button itself picks a company of the kind shown on it, the arrow opens the list of kinds.
  // Choosing a kind picks one at once. "None" removes the selected company, like Clear.
  //   Random               any company that is on the chart
  //   Random success       row field 10 = 1 (see is_success_company in Python)
  //   Random qualified lead  row field 17 = 1 (see is_qualified_lead_company in Python)
  var RAND = [
    { key: "random", text: "Random", pool: [],
      title: "Pick any company on the chart, a quick way to see what a journey looks like" },
    { key: "success", text: "Random success", pool: [],
      title: "Pick a company that is now an Opportunity or Customer, started below MQL and passed through MQL or SQL" },
    { key: "qualified", text: "Random qualified lead", pool: [],
      title: "Pick a company that is in MQL or SQL now and was a Subscriber or Lead before" }
  ];
  rows.forEach(function (r, i) {
    if (!r[6]) RAND[0].pool.push(i);        // a company that is not charted has no journey to show
    if (r[10] === 1) RAND[1].pool.push(i);
    if (r[17] === 1) RAND[2].pool.push(i);
  });
  // The button starts on Random success (falls back to Random when no company qualifies).
  var randNow = RAND[1].pool.length ? 1 : 0;   // the kind the button picks (a number in RAND)

  /** Pick a company of the chosen kind at random and show it. */
  function rollRandom() {
    var pool = RAND[randNow].pool;
    if (!pool.length) return;
    var i = pool[Math.floor(Math.random() * pool.length)];
    q.value = rows[i][0] || rows[i][1];
    matches = search(q.value).all;
    choose(i);
  }

  var randMenu = makeMenu(document.getElementById("randmenu"), {
    icon: "random",
    split: rollRandom,
    face: function () { return RAND[randNow].text; },
    title: function () {
      return RAND[randNow].pool.length ? RAND[randNow].title + ". Click again for another one." : "No companies match yet";
    },
    faceDisabled: function () { return !RAND[randNow].pool.length; },
    items: function () {
      var list = RAND.map(function (kind, n) {
        return { text: kind.text, title: kind.pool.length ? kind.title : "No companies match yet", checked: randNow === n,
                 disabled: !kind.pool.length,
                 run: function () { randNow = n; randMenu.refresh(); rollRandom(); } };
      });
      list.push({ sep: true });
      list.push({ text: "None", title: "Remove the selected company and its pink line", disabled: current === null,
                  run: function () { clearAll(); } });
      return list;
    }
  });

  // --- The Ribbon width menu ---------------------------------------------------------------------------------------
  // Swaps in the layout Python worked out for the chosen scale (box positions, ribbon widths, chart height).
  var SCALES = [
    ["log", "Log (base 10)", "Width follows log10 of the count: the strongest squeeze. A group of 1 company gets the thinnest ribbon"],
    ["ln", "Natural log", "Width follows ln(1 + count): a gentler log, so 1 company is a little wider than none"],
    ["cbrt", "Cube root", "Width follows the cube root of the count: between the logs and Square root"],
    ["sqrt", "Square root", "Width follows the square root of the count: gentler than Cube root"],
    ["none", "True size", "Draws every group at its real proportion"],
    ["fit", "Fit", "Natural log widths, with the chart made exactly as tall as the window so every ribbon is in view without scrolling up and down"]
  ];
  var scaleNow = carried && carried.scale ? carried.scale : DATA.scale;

  /** The menu text of a scale. */
  function scaleText(mode) {
    for (var n = 0; n < SCALES.length; n++) if (SCALES[n][0] === mode) return SCALES[n][1];
    return mode;
  }

  /**
   * The layout of the Fit scale for the window as it is now: the tallest ready-made layout (DATA.fit.packs, shortest
   * first) that is not taller than the visible chart box (seen at the zoom, so a zoomed chart fits as well).
   * @return {Object|null} {values, nodeY, domainTop, height} like a normal scale, or null when there are none.
   */
  function fitPack() {
    var F = DATA.fit, base = DATA.scales && F && DATA.scales[F.base];
    if (!base || !F.packs || !F.packs.length) return null;
    var avail = scroller.clientHeight / zoom, pick = F.packs[0];
    F.packs.forEach(function (p) { if (p.height <= avail) pick = p; });
    var values = base.values.slice();
    if (F.dIndex >= 0) values[F.dIndex] = pick.D;     // only the helper ribbon's width differs from the base scale
    return { values: values, nodeY: pick.nodeY, domainTop: pick.domainTop, height: pick.height };
  }

  /**
   * Draw the chart with another ribbon width scale. Only the drawing changes: the counts do not.
   * @param {string} mode "log", "ln", "cbrt", "sqrt", "none" or "fit".
   */
  function setScale(mode) {
    var pk = mode === "fit" ? fitPack() : DATA.scales && DATA.scales[mode];
    if (!pk) return;
    scaleNow = mode;
    scaleMenu.refresh();
    plotBox.style.height = pk.height + "px";
    // The page redraws and its "afterplot" handler re-places the month names and the highlight.
    var done = Plotly.update(gd, { "link.value": [pk.values], "node.y": [pk.nodeY], "domain.y": [[0, pk.domainTop]] },
                  { height: pk.height }, [0]);
    syncZoomBox();
    showCompass();
    return done;
  }

  /** The Fit scale follows the window: pick the layout that fits again (only when it would be a different one). */
  function refit() {
    if (scaleNow !== "fit" || snapBusy) return;       // not while a picture is being made: the chart must hold still
    var pk = fitPack();
    if (pk && pk.height !== parseFloat(plotBox.style.height)) setScale("fit");
  }

  var scaleMenu = makeMenu(document.getElementById("scalemenu"), {
    icon: "scale",
    face: function () { return "Width: " + scaleText(scaleNow); },
    title: "How wide the ribbons are drawn. The numbers do not change.",
    items: function () {
      var shown = SCALES.filter(function (s) {
        return s[0] === "fit" ? !!(DATA.fit && DATA.fit.packs && DATA.fit.packs.length) : !!(DATA.scales && DATA.scales[s[0]]);
      });
      var list = [];
      shown.forEach(function (s) {
        if (s[0] === "fit" && list.length) list.push({ sep: true });       // Fit is a different kind of choice: a line before it
        list.push({ text: s[1], title: s[2], checked: scaleNow === s[0], run: function () { setScale(s[0]); } });
      });
      return list;
    }
  });

  // --- The Show/Hide menu ------------------------------------------------------------------------------------------
  // Three kinds of ribbon can be hidden (see "Which ribbons are drawn" above). Only the drawing changes.
  var skipText = STAGE[DATA.skipFrom[0]] + " or " + STAGE[DATA.skipFrom[1]] + " straight to " +
                 STAGE[DATA.skipTo[0]] + " or " + STAGE[DATA.skipTo[1]];
  var HIDE = [
    ["down", "Hide downward movement", "Hides the ribbons that show companies moving back down the funnel (dark grey, or light grey in dark mode)"],
    ["lateral", "Hide lateral movement", "Hides the grey ribbons that show how many companies stayed in each stage"],
    ["skip", "Hide skipped stages", "Hides the ribbons that go from " + skipText + ". No other ribbon is affected."]
  ];

  // Three more choices change the list of companies, so every box, ribbon and number changes with them. Python built
  // one chart for each combination (DATA.variant says which one this page is) and the password screen swaps them.
  //   Hide Other           leaves out the companies that are in Other now, and hides the Other boxes and their ribbons
  //   Hide <Pre name>      leaves out the companies of the Pre bucket (the box that starts the chart), whatever it is called
  //   Hide excluded        ON at first: the companies HubSpot excluded stay out; OFF brings them into the chart
  var DIMS = DATA.variantDims || { pre: false, other: false, excluded: false, success: false, qualified: false };
  var preLabel = DATA.preName || "Pre";

  /** How many Show/Hide choices are on now (a hidden kind of ribbon, Other or Pre hidden, the excluded left out). */
  function hiddenCount() {
    return (hid.down ? 1 : 0) + (hid.lateral ? 1 : 0) + (hid.skip ? 1 : 0) + (VAR.hideOther ? 1 : 0) +
           (VAR.hidePre ? 1 : 0) + (DIMS.excluded && !VAR.showExcluded ? 1 : 0) + (VAR.only ? 1 : 0);
  }

  /**
   * Swap to the version of the chart that matches the Show/Hide choices. The password screen decrypts that version and
   * writes it over this page; the choices that are not part of the chart (hidden ribbons, scale, dates, zoom, the selected
   * company) are left in window.__funnelState and picked up again by the new page.
   * @param {Object} change The flags to change: any of hidePre, hideOther, showExcluded (0 or 1) and only ("", "success" or "qualified").
   * @param {Object=} keepHid The ribbon hide choices the new page starts with (default: the ones now).
   */
  function switchVersion(change, keepHid) {
    var v = { only: VAR.only, hidePre: VAR.hidePre, hideOther: VAR.hideOther, showExcluded: VAR.showExcluded };
    for (var f in change) v[f] = change[f];
    if (v.only) v.hideOther = 0;                       // successes and qualified leads are never in Other, so there is no such version
    var key = "p" + (v.hidePre ? 1 : 0) + "o" + (v.hideOther ? 1 : 0) + "e" + (v.showExcluded ? 1 : 0) +
              "m" + (v.only === "success" ? "s" : v.only === "qualified" ? "q" : "n");
    if (typeof window.__funnelOpen !== "function") { snapMsg.textContent = "This page cannot switch views here."; return; }
    window.__funnelState = {
      hid: keepHid || { down: hid.down, lateral: hid.lateral, skip: hid.skip },
      scale: scaleNow, range: rangeNow, zoom: zoom,
      selected: current === null ? null : rows[current][2]
    };
    document.body.style.cursor = "progress";
    window.__funnelOpen(key).catch(function () {
      window.__funnelState = null;
      document.body.style.cursor = "";
      snapMsg.textContent = "That view could not be loaded.";
    });
  }

  var hideMenu = makeMenu(document.getElementById("hidemenu"), {
    icon: "hide",
    checks: true,
    face: function () { var n = hiddenCount(); return n ? "Show/Hide (" + n + ")" : "Show/Hide"; },
    title: "Hide kinds of ribbon, or leave companies out of the chart (Other, " + preLabel + ", Excluded)",
    active: function () { return hiddenCount() > 0; },
    items: function () {
      var list = HIDE.map(function (h) {
        return { text: h[1], title: h[2], checked: !!hid[h[0]], keepOpen: true,
                 run: function () { hid[h[0]] = !hid[h[0]]; hideMenu.refresh(); applyRibbons(true); } };
      });
      list.push({ sep: true });
      list.push({ text: "Hide Other", checked: !!VAR.hideOther, disabled: !DIMS.other || !!VAR.only,
                  title: VAR.only ? "Not needed: the chart only holds companies that are not in Other" : DIMS.other ? "Leaves out the companies that are in Other now, and hides the Other boxes and the ribbons that touch them. Every number changes."
                                    : "No company is in Other",
                  run: function () { switchVersion({ hideOther: VAR.hideOther ? 0 : 1 }); } });
      list.push({ text: "Hide " + preLabel, checked: !!VAR.hidePre, disabled: !DIMS.pre,
                  title: DIMS.pre ? "Leaves out every company that starts in " + preLabel + ", the box and its ribbons. Every number changes."
                                  : "No company starts in " + preLabel,
                  run: function () { switchVersion({ hidePre: VAR.hidePre ? 0 : 1 }); } });
      list.push({ text: "Hide excluded companies", checked: DIMS.excluded && !VAR.showExcluded, disabled: !DIMS.excluded,
                  title: DIMS.excluded ? "On: the " + (DATA.nExcluded || 0).toLocaleString("en-US") + " companies HubSpot has but this chart leaves out stay out. Off: they are drawn in the chart (the older ones in " + preLabel + "). Every number changes."
                                       : "No company is excluded",
                  run: function () { switchVersion({ showExcluded: VAR.showExcluded ? 0 : 1 }); } });
      list.push({ sep: true });
      [["success", "Show only successes", DIMS.success,
        "Only the companies the Random success button can pick: created before the Random cut-off date, now an Opp or Customer, started below MQL, and passed through MQL or SQL. Every number changes."],
       ["qualified", "Show only qualified leads", DIMS.qualified,
        "Only the companies the Random qualified lead button can pick: created before the Random cut-off date, now in MQL or SQL, and a Subscriber or Lead before. Every number changes."]
      ].forEach(function (o) {
        list.push({ text: o[1], checked: VAR.only === o[0], disabled: !o[2] && VAR.only !== o[0],
                    title: o[2] || VAR.only === o[0] ? o[3] : "No company matches yet",
                    run: function () { switchVersion({ only: VAR.only === o[0] ? "" : o[0] }); } });
      });
      list.push({ sep: true });
      list.push({ text: "Show everything", title: "Bring back every hidden ribbon, Other and " + preLabel + ", and show the excluded companies too",
                  disabled: hiddenCount() === 0,
                  run: function () {
                    var needsSwitch = VAR.hideOther || VAR.hidePre || VAR.only || (DIMS.excluded && !VAR.showExcluded);
                    var none = { down: false, lateral: false, skip: false };
                    if (needsSwitch) { switchVersion({ only: "", hideOther: 0, hidePre: 0, showExcluded: DIMS.excluded ? 1 : 0 }, none); return; }
                    hid.down = hid.lateral = hid.skip = false; hideMenu.refresh(); applyRibbons(true);
                  } });
      list.push({ text: "Back to the opening view", title: "Hide downward movement and the excluded companies, show everything else",
                  disabled: hid.down && !hid.lateral && !hid.skip && !VAR.hideOther && !VAR.hidePre && !VAR.only && !(DIMS.excluded && VAR.showExcluded),
                  run: function () {
                    var needsSwitch = VAR.hideOther || VAR.hidePre || VAR.only || (DIMS.excluded && VAR.showExcluded);
                    var start = { down: true, lateral: false, skip: false };
                    if (needsSwitch) { switchVersion({ only: "", hideOther: 0, hidePre: 0, showExcluded: 0 }, start); return; }
                    hid.down = true; hid.lateral = hid.skip = false; hideMenu.refresh(); applyRibbons(true);
                  } });
      return list;
    }
  });

  // --- The Dates menu ----------------------------------------------------------------------------------------------
  // Chooses which month columns the chart shows: every month that overlaps the range stays, the others are taken out
  // and the rest are spread across the chart. The boxes, the numbers and the lists do not change. The presets follow
  // HubSpot's date picker and use the date of the person looking at the page.
  var DAY_MS = 86400000;
  var rangeNow = null;                       // null = all months, otherwise {id, text, lo, hi} (days since 1970-01-01)
  var nodeX0 = null, nodeColor0 = null, nodeLabel0 = null;     // the boxes as Python drew them

  /** Days since 1970-01-01 of a calendar date (month 0 to 11; a day or month out of range rolls over). */
  function dayNum(y, m, d) { return Math.floor(Date.UTC(y, m, d) / DAY_MS); }

  /** "Oct 14, 2026" for a day number. */
  function dayText(n) {
    return new Date(n * DAY_MS).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  }

  /** "2026-10-14" for a day number (the format of a date box). */
  function dayIso(n) { return new Date(n * DAY_MS).toISOString().slice(0, 10); }

  /** Does month column k (0 = the first month) overlap the days lo to hi? */
  function monthHit(k, lo, hi) { return DATA.monthStartDays[k] <= hi && DATA.monthEndDays[k] >= lo; }

  /** How many months of the chart fall inside the days lo to hi. */
  function monthsInside(lo, hi) {
    var n = 0;
    for (var k = 0; k < MONTHS.length; k++) if (monthHit(k, lo, hi)) n++;
    return n;
  }

  /** The presets, worked out for today: [id, text, first day, last day] (the first one, All, has no days). */
  function datePresets() {
    var t = new Date(), y = t.getFullYear(), m = t.getMonth(), T = dayNum(y, m, t.getDate());
    var qm = Math.floor(m / 3) * 3;
    return [
      ["all", "All", null, null],
      null,
      ["d7", "Last 7 days", T - 6, T], ["d14", "Last 14 days", T - 13, T], ["d30", "Last 30 days", T - 29, T],
      ["d60", "Last 60 days", T - 59, T], ["d90", "Last 90 days", T - 89, T], ["d180", "Last 180 days", T - 179, T],
      null,
      ["m0", "This month", dayNum(y, m, 1), dayNum(y, m + 1, 0)],
      ["m1", "Last month", dayNum(y, m - 1, 1), dayNum(y, m, 0)],
      null,
      ["q0", "This quarter", dayNum(y, qm, 1), dayNum(y, qm + 3, 0)],
      ["q1", "Last quarter", dayNum(y, qm - 3, 1), dayNum(y, qm, 0)],
      null,
      ["y0", "This year", dayNum(y, 0, 1), dayNum(y, 12, 0)],
      ["y1", "Last year", dayNum(y - 1, 0, 1), dayNum(y, 0, 0)]
    ];
  }

  /** Remember the boxes as Python drew them, before the first change. */
  function captureNodes() {
    if (nodeX0) return;
    var nd = gd.data[0].node;
    nodeX0 = nd.x.slice(); nodeColor0 = nd.color.slice(); nodeLabel0 = nd.label.slice();
  }

  /**
   * Show only the months inside a date range (or all of them).
   * @param {Object|null} spec null = all months; otherwise {id, text, lo, hi}.
   */
  function applyRange(spec) {
    readRibbonKinds();
    captureNodes();
    rangeNow = spec;
    var nCols = DATA.columns.length, c, k;
    if (!spec) {
      colVisible = null;
    } else {
      colVisible = [];
      for (c = 0; c < nCols; c++) colVisible.push(true);
      for (k = 0; k < MONTHS.length; k++) colVisible[k + colOffset] = monthHit(k, spec.lo, spec.hi);
      if (colOffset) colVisible[0] = colVisible[1];            // the Pre column belongs with the first month
    }
    // The columns left are spread over the chart exactly as Python spread all of them (with one empty column on the right).
    var nVis = 0, j = 0;
    for (c = 0; c < nCols; c++) if (columnShown(c)) nVis++;
    for (c = 0; c < nCols; c++) colX[c] = columnShown(c) ? 0.02 + 0.96 * (j++) / nVis : 0.02;
    // The boxes of the columns taken out are made clear and lose their text, so a saved picture does not show them.
    var nx = nodeX0.slice(), nc = nodeColor0.slice(), nl = nodeLabel0.slice();
    for (var i = 0; i < nx.length; i++) {
      var col = nodeColumn(i);
      if (col === undefined) continue;                          // the helper boxes stay as they are
      nx[i] = colX[col];
      var lv = idxKey[i];
      if (!columnShown(col) || (VAR.hideOther && lv && lv[1] === DATA.otherLevel)) { nc[i] = "rgba(0,0,0,0)"; nl[i] = ""; }
    }
    // The count blocks, month names and dotted guide lines move with their columns (two text blocks and one line each).
    var ly = {}, anns = gd.layout.annotations || [], shp = gd.layout.shapes || [];
    for (c = 0; c < nCols; c++) {
      if (anns.length === 2 * nCols) {
        for (var s = 0; s < 2; s++) {
          ly["annotations[" + (2 * c + s) + "].x"] = colX[c];
          ly["annotations[" + (2 * c + s) + "].visible"] = columnShown(c);
        }
      }
      if (shp.length === nCols) {
        ly["shapes[" + c + "].x0"] = colX[c]; ly["shapes[" + c + "].x1"] = colX[c];
        ly["shapes[" + c + "].visible"] = columnShown(c);
      }
    }
    // The chart keeps the same width rule: at least minColPx for every column (and the empty one), else the window's width.
    var need = (nVis + 1) * DATA.minColPx, wpx = need > DATA.wideAtPx ? need : null;
    widthPx = wpx;
    syncZoomBox();
    // Plotly cannot be told "no width" with a null (it raises an error), so the width is removed from the layout
    // by hand and the chart is told to size itself to the window again.
    if (wpx === null) { delete gd.layout.width; ly.autosize = true; } else { ly.width = wpx; ly.autosize = false; }
    rangeMenu.refresh();
    var done = applyRibbons(false, { "node.x": [nx], "node.color": [nc], "node.label": [nl] }, ly);
    var after = function () { hideDummies(); placeMonthRow(); goStart(); showCompass(); setTimeout(draw, 50); };
    if (done && done.then) done.then(after); else setTimeout(after, 300);
  }

  // The custom range: two date boxes and an Apply button, inside the menu.
  var custBox = el("div", "ddcustom", "");
  var custFrom = el("input", ""), custTo = el("input", ""), custMsg = el("div", "ddmsg", "");
  custFrom.type = "date"; custTo.type = "date";
  custFrom.setAttribute("aria-label", "From date"); custTo.setAttribute("aria-label", "To date");
  var custApply = el("button", "ddapply", "Apply");
  custApply.type = "button";
  custBox.appendChild(el("div", "ddcusthead", "Custom range"));
  var custRow1 = el("label", "ddcustrow", "From"), custRow2 = el("label", "ddcustrow", "To");
  custRow1.appendChild(custFrom); custRow2.appendChild(custTo);
  custBox.appendChild(custRow1); custBox.appendChild(custRow2);
  custBox.appendChild(custApply); custBox.appendChild(custMsg);

  /** Read a date box ("2026-10-14") as a day number, or null when it is empty. */
  function boxDay(inp) {
    var p = inp.value.split("-").map(Number);
    return p.length === 3 && p[0] ? dayNum(p[0], p[1] - 1, p[2]) : null;
  }

  /** Apply the custom range when it is a real range with at least one month of the chart inside it. */
  function applyCustom() {
    var lo = boxDay(custFrom), hi = boxDay(custTo);
    if (lo === null || hi === null) { custMsg.textContent = "Choose both dates."; return; }
    if (lo > hi) { custMsg.textContent = "The first date is after the last date."; return; }
    if (!monthsInside(lo, hi)) { custMsg.textContent = "No month of this chart falls inside these dates."; return; }
    custMsg.textContent = "";
    applyRange({ id: "custom", text: dayText(lo) + " to " + dayText(hi), lo: lo, hi: hi });
    rangeMenu.close(true);
  }
  custApply.addEventListener("click", applyCustom);
  [custFrom, custTo].forEach(function (inp) {
    inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); applyCustom(); } });
  });

  // The Copy funnel menu: the same periods as Dates (plus Current month, the default, and All months).
  var cpBox = el("div", "ddcustom", "");
  var cpFrom = el("input", ""), cpTo = el("input", ""), cpMsg = el("div", "ddmsg", "");
  cpFrom.type = "date"; cpTo.type = "date";
  cpFrom.setAttribute("aria-label", "Copy from date"); cpTo.setAttribute("aria-label", "Copy to date");
  var cpApply = el("button", "ddapply", "Copy");
  cpApply.type = "button";
  cpBox.appendChild(el("div", "ddcusthead", "Custom range"));
  var cpRow1 = el("label", "ddcustrow", "From"), cpRow2 = el("label", "ddcustrow", "To");
  cpRow1.appendChild(cpFrom); cpRow2.appendChild(cpTo);
  cpBox.appendChild(cpRow1); cpBox.appendChild(cpRow2);
  cpBox.appendChild(cpApply); cpBox.appendChild(cpMsg);

  /** Copy the custom range when it holds at least one month of the chart. */
  function copyCustom() {
    var lo = boxDay(cpFrom), hi = boxDay(cpTo);
    if (lo === null || hi === null) { cpMsg.textContent = "Choose both dates."; return; }
    if (lo > hi) { cpMsg.textContent = "The first date is after the last date."; return; }
    if (!monthsInside(lo, hi)) { cpMsg.textContent = "No month of this chart falls inside these dates."; return; }
    cpMsg.textContent = "";
    copyNow = { id: "custom", text: dayText(lo) + " to " + dayText(hi), lo: lo, hi: hi };
    copyFunnel(copyNow);
    copyMenu.close(true);
  }
  cpApply.addEventListener("click", copyCustom);
  [cpFrom, cpTo].forEach(function (inp) {
    inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); copyCustom(); } });
  });

  copyMenu = makeMenu(document.getElementById("copymenu"), {
    icon: "copy",
    split: function () { copyFunnel(copyNow); },
    face: function () { return copyMsg || "Copy: " + (copyNow ? copyNow.text : "Current month"); },
    title: function () {
      var n = copyMonths(copyNow).filter(Boolean).length;
      return "Copy the funnel numbers as text (" + (copyNow ? copyNow.text : "the newest month only") + ", " + n + (n === 1 ? " month" : " months") + "). The arrow chooses the period.";
    },
    items: function () {
      var K = MONTHS.length;
      var list = [
        { text: "Current month", note: MONTHS[K - 1], title: "Only the newest month of the chart (the default)",
          checked: copyNow === null, run: function () { copyNow = null; copyFunnel(null); } },
        { text: "All months", note: K + (K === 1 ? " month" : " months"), title: "Every month of the chart",
          checked: !!copyNow && copyNow.id === "all", run: function () { copyNow = { id: "all", text: "All months", lo: null, hi: null }; copyFunnel(copyNow); } },
        { sep: true }
      ];
      datePresets().forEach(function (p) {
        if (!p || p[2] === null) { if (!p) list.push({ sep: true }); return; }   // All is already above
        var n = monthsInside(p[2], p[3]);
        list.push({ text: p[1], note: n ? n + (n === 1 ? " month" : " months") : "none on the chart",
                    title: dayText(p[2]) + " to " + dayText(p[3]), checked: !!copyNow && copyNow.id === p[0], disabled: n === 0,
                    run: function () { copyNow = { id: p[0], text: p[1], lo: p[2], hi: p[3] }; copyFunnel(copyNow); } });
      });
      if (!cpFrom.value) { cpFrom.value = dayIso(DATA.monthStartDays[0]); cpTo.value = dayIso(DATA.monthEndDays[K - 1]); }
      cpBox.className = "ddcustom" + (copyNow && copyNow.id === "custom" ? " on" : "");
      list.push({ sep: true });
      list.push({ node: cpBox });
      return list;
    }
  });

  var rangeMenu = makeMenu(document.getElementById("datesmenu"), {
    icon: "dates",
    face: function () { return "Dates: " + (rangeNow ? rangeNow.text : "All"); },
    title: function () {
      if (!rangeNow) return "Show only the months inside a date range (the numbers do not change)";
      var shown = [];
      for (var k = 0; k < MONTHS.length; k++) if (monthHit(k, rangeNow.lo, rangeNow.hi)) shown.push(MONTHS[k]);
      return "Showing " + shown[0] + (shown.length > 1 ? " to " + shown[shown.length - 1] : "");
    },
    active: function () { return rangeNow !== null; },
    items: function () {
      var list = datePresets().map(function (p) {
        if (!p) return { sep: true };
        var n = p[2] === null ? MONTHS.length : monthsInside(p[2], p[3]);
        return { text: p[1], note: n ? n + (n === 1 ? " month" : " months") : "none on the chart",
                 title: p[2] === null ? "Every month of the chart" : dayText(p[2]) + " to " + dayText(p[3]),
                 checked: rangeNow ? rangeNow.id === p[0] : p[0] === "all", disabled: n === 0,
                 run: function () { applyRange(p[2] === null ? null : { id: p[0], text: p[1], lo: p[2], hi: p[3] }); } };
      });
      if (!custFrom.value) {                    // first time: the date boxes start on the whole chart
        custFrom.value = dayIso(DATA.monthStartDays[0]);
        custTo.value = dayIso(DATA.monthEndDays[MONTHS.length - 1]);
      }
      custBox.className = "ddcustom" + (rangeNow && rangeNow.id === "custom" ? " on" : "");
      list.push({ sep: true });
      list.push({ node: custBox });
      return list;
    }
  });

  // --- The LeadCoverage logo at the right end of the heading line links to the agency home page ---
  var hLogo = document.getElementById("hlogo");
  if (hLogo && DATA.agencyLogo && /^https?:\/\//i.test(DATA.agencyLink || "")) {
    var hImg = hLogo.querySelector("img");
    hImg.onerror = function () { hLogo.hidden = true; };
    hImg.src = DATA.agencyLogo;
    hLogo.href = DATA.agencyLink;
    hLogo.target = "_blank";
    hLogo.rel = "noopener noreferrer";
    hLogo.title = "Open " + DATA.agencyLink.replace(/^https?:\/\//i, "") + " in a new window";
    hLogo.hidden = false;
  }

  // --- The "excluded from this graph" note in the heading is a link that lists those companies ---
  var exNote = document.getElementById("excluded");
  if (exNote && exNote.textContent.trim() && !VAR.showExcluded) {
    var exLink = el("a", "", exNote.textContent);
    exLink.href = "#";
    exLink.title = "Click to list these companies and why each one is left out";
    exNote.textContent = "";
    exNote.appendChild(exLink);
    exLink.addEventListener("click", function (ev) { ev.preventDefault(); openExcluded(); });
  }

  // --- The Dark mode button ---------------------------------------------------------------------------------------
  var themeBtn = document.getElementById("theme"), themeLabel = document.getElementById("themelabel");

  /** Show the button as it should be for the look that is on (its name says what a click will do). */
  function showThemeButton() {
    themeBtn.setAttribute("aria-pressed", dark ? "true" : "false");
    themeLabel.textContent = dark ? "Light mode" : "Dark mode";
    themeBtn.title = dark ? "Switch the page back to light colors" : "Switch the page to dark colors";
  }

  /**
   * Switch to the dark or the light look: the page (through the "dark" class), the chart, and the pink highlight.
   * @param {boolean} isDark true = dark look, false = light look.
   */
  function setTheme(isDark) {
    dark = isDark;
    document.documentElement.classList.toggle("dark", dark);
    showThemeButton();
    try { localStorage.setItem(LOOK_KEY, dark ? "dark" : "light"); } catch (e) { dark = isDark; }   // storage not allowed: the choice is just not remembered
    if (!chartReady) return;
    var done = applyLook();
    if (done && done.then) done.then(draw); else setTimeout(draw, 300);
  }
  themeBtn.addEventListener("click", function () { setTheme(!dark); });
  showThemeButton();

  // Wait (checking every 100 ms) until Plotly has finished drawing the boxes, then wire
  // up the chart events. Plotly draws asynchronously, so this cannot be done immediately.
  var timer = setInterval(function () {
    if (gd && gd._fullLayout && gd.querySelectorAll(".sankey-node").length > 0 && gd.on) {
      clearInterval(timer);
      hideDummies();
      placeMonthRow();
      goStart();                                           // the chart is drawn now: start at the top right
      // Clicking a box opens the popup for that stage; clicking a ribbon (it has a "source") opens it for that move.
      gd.on("plotly_click", function (ev) {
        var p = ev && ev.points && ev.points[0];
        if (!p || p.pointNumber === undefined) return;
        if (p.source !== undefined) {
          if (ribbonHidden(p.pointNumber)) return;                       // a hidden ribbon cannot be clicked
          openLink(p.pointNumber);
        } else openStage(p.pointNumber);
      });
      // Every time Plotly redraws, hide the helpers again and re-draw the highlight.
      gd.on("plotly_afterplot", function () { hideDummies(); syncZoomBox(); placeMonthRow(); setTimeout(draw, 50); });
      // Re-draw the highlight when the browser window changes size.
      window.addEventListener("resize", function () { setTimeout(draw, 300); });
      // The chart is ready: give it the dark look when that is the remembered choice.
      chartReady = true;
      if (dark) applyLook();
      // Pick up what the page before left (a switch of version) and apply the opening choices.
      syncZoomBox();
      if (carried && carried.zoom && carried.zoom !== 1) setZoom(carried.zoom);
      if (carried && carried.range) applyRange(carried.range); else if (VAR.hideOther) applyRange(null);
      if (scaleNow !== DATA.scale || scaleNow === "fit") setScale(scaleNow);   // the figure is drawn with DATA's base scale
      if (hid.down || hid.lateral || hid.skip) applyRibbons(true);               // downward movement starts hidden
      hideMenu.refresh();
      if (carried && carried.selected) {
        for (var ci = 0; ci < rows.length; ci++) {
          if (rows[ci][2] === carried.selected) { q.value = rows[ci][0] || rows[ci][1]; matches = search(q.value).all; choose(ci); break; }
        }
      }
      document.body.style.cursor = "";
    }
  }, 100);
};