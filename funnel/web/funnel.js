// All page behaviour lives inside this one function. The page calls it with the data written by
// Python (company rows, month names, stage names, box numbers ...) as soon as this file has loaded.
// So no variable leaks into the global scope, and the data is never left in a global variable (the one exception: the password
// screen keeps the company columns every version shares as TEXT in window.__funnelRows, so the next version can open).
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
  // The company rows are put together from the columns every version shares (kept as text in the password screen, so this
  // page gets its own copy to change, for example when the data is anonymized) and the columns this version brings.
  if (DATA.rowCols && !DATA.rows) {            // (an IIFE below, so its variables stay out of this function)
    DATA.rows = (function (rc) {
      var common = JSON.parse(window.__funnelRows), n = common.cols[0].length, built = new Array(n), i, k;
      Object.keys(common.shared).forEach(function (key) { DATA[key] = common.shared[key]; });   // the page data every version has in common
      for (i = 0; i < n; i++) built[i] = new Array(rc.s.length + rc.d.length);
      [[common.s, common.cols], [rc.d, rc.dyn]].forEach(function (part) {
        for (k = 0; k < part[0].length; k++) {
          var field = part[0][k], col = part[1][k];
          for (i = 0; i < n; i++) built[i][field] = col[i];
        }
      });
      return built;
    })(DATA.rowCols);
    delete DATA.rowCols;
  }
  var rows = DATA.rows, STAGE = DATA.stages, MONTHS = DATA.months;
  // The deal pipeline (null without a deals export), the vertical rank of every level, and the names of the popup's extra "Now" boxes.
  var DEALS = DATA.deal || null, RK = DATA.rank || null, NOWNAME = DATA.nowNames || {};
  // the positions inside one deal record (DATA.deal.deals[n]; see deal_page_data in dealflow.py)
  var DEAL_F = { id: 0, name: 1, company: 2, pipe: 3, stage: 4, created: 5, closed: 6, amount: 7, owner: 8, quiet: 9,
                 entries: 10, pos: 11, extra: 12, how: 13, kind: 14 };
  /** The stage level a month-end character stands for ("0" is level 0, ":" level 10 ...; "-" is not created yet). */
  function lvOf(ch) { return ch.charCodeAt(0) - 48; }
  /** The month-end character of a stage level. */
  function lvCh(l) { return String.fromCharCode(48 + l); }
  /** The name of a level for text: a deal stage also says its pipeline ("Closed (Active Sales Pipeline)"). */
  function stageName(l) {
    if (DEALS && DEALS.flowLevel !== null && DEALS.flowLevel !== undefined && l === DEALS.flowLevel) return "Deal Pipeline";
    var v = DEALS && DEALS.levels ? DEALS.levels.filter(function (x) { return x.id === l; })[0] : null;
    return v ? v.name + " (" + DEALS.pipes[v.pipe].name + ")" : STAGE[l];
  }
  /** Where a level sits from the bottom up (the deal stages sit between Opportunity and Customer in the open chart). */
  function rk(l) { return RK ? RK[l] : l; }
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
  // --- Anonymize all data (Clear menu): names, domains, owners, sources, record IDs, amounts, deal stage and pipeline names,
  // logos and links are replaced while the page is open. Dates and the stage movement stay. The choice travels with
  // window.__funnelState, so every version of the chart that loads next is anonymous too; it is never stored. ---
  var ANON = !!(carried && carried.anon);
  var HS = ANON ? "CRM" : "HubSpot";             // how this page says "HubSpot"
  /**
   * Redact text: capital letters become X, lower-case letters x, digits #, punctuation and symbols -. Spaces stay.
   * @param {string} text Any text.
   * @return {string} The redacted text, the same length.
   */
  function redactText(text) {
    return String(text).replace(/[\s\S]/gu, function (ch) {
      if (/\s/.test(ch)) return ch;
      if (/\p{Lu}/u.test(ch)) return "X";
      if (/\p{L}/u.test(ch)) return "x";
      if (/\p{N}/u.test(ch)) return "#";
      return "-";
    });
  }
  /** A date or a day stays as it is: "2026-10-12", "2026-10-12 15:38". */
  function isDateText(t) { return /^\d{4}-\d{2}-\d{2}([ T][\d:]+)?/.test(String(t)); }
  var MONEY_LABEL = /amount|revenue|price|value|spend|budget|arr\b|mrr\b/i;
  /** Redact a company or deal detail value: dates and plain counts stay, money and everything else is redacted. */
  function redactValue(label, value) {
    var t = String(value);
    if (MONEY_LABEL.test(label)) return redactText(t);
    if (isDateText(t) || /^\d+(\.0+)?$/.test(t)) return t;
    return redactText(t);
  }
  function anonymizePage() {
    var oldPre = DATA.preName || "Pre-LeadCoverage", newPre = "Pre-Engagement";
    var labels = DATA.detailLabels || [];
    // the shared text list: the entries of money fields are redacted whatever they look like
    var money = {};
    rows.forEach(function (r) {
      var d = r[12] || [];
      for (var k = 0; k + 1 < d.length; k += 2) if (typeof d[k + 1] === "number" && MONEY_LABEL.test(labels[d[k]] || "")) money[d[k + 1]] = true;
    });
    var strs = DATA.strs || [];
    for (var si = 0; si < strs.length; si++) strs[si] = money[si] ? redactText(strs[si]) : redactValue("", strs[si]);
    rows.forEach(function (r) {
      r.oid = r[2];                                         // the real Record ID stays in memory only, to find the same company again
      r[0] = redactText(r[0]);
      r[1] = redactText(r[1]);
      r[2] = redactText(r[2]);
      if (typeof r[6] === "string") r[6] = r[6].split(oldPre).join(newPre).replace(/HubSpot/g, "CRM");
      var d = r[12] || [];
      for (var k = 0; k + 1 < d.length; k += 2) if (typeof d[k + 1] === "string") d[k + 1] = redactValue(labels[d[k]] || "", d[k + 1]);
      r[13] = "";                                           // no company logo
    });
    var names = [];
    if (DEALS) {
      DEALS.pipes.forEach(function (pp) { names.push(pp.name); pp.name = redactText(pp.name); });
      (DEALS.levels || []).forEach(function (lv) { names.push(lv.name); lv.name = redactText(lv.name); });
      DEALS.deals.forEach(function (dd) {
        dd[DEAL_F.id] = redactText(dd[DEAL_F.id]);
        dd[DEAL_F.name] = redactText(dd[DEAL_F.name]);
        dd[DEAL_F.amount] = redactText(dd[DEAL_F.amount]);
        dd[DEAL_F.owner] = redactText(dd[DEAL_F.owner]);
        var ex = dd[DEAL_F.extra] || [];
        for (var e = 0; e + 1 < ex.length; e += 2) ex[e + 1] = redactValue(ex[e], ex[e + 1]);
      });
    }
    DATA.preName = newPre;
    (DATA.columns || []).forEach(function (c) { c[0] = String(c[0]).split(oldPre).join(newPre); });
    DATA.hubspotBase = "";
    DATA.agencyLink = "";
    DATA.agencyLogo = "";
    DATA.agencyLogoEmbedded = false;
    DATA.logoPrefixes = [];
    // the text inside the chart (box labels and hover texts)
    var icons = /[\u{1F000}-\u{1FFFF}←-⇿⌀-⏿①-➿⤀-⯿︀-️‍]/gu;
    var forms = {};
    names.forEach(function (n) {
      forms[n] = true;
      var plain = n.replace(icons, "").replace(/\s+/g, " ").trim();
      forms[plain] = true;
      forms[plain.length <= 22 ? plain : plain.slice(0, 21).replace(/\s+$/, "") + "..."] = true;
    });
    var list = Object.keys(forms).filter(function (n) { return n.length > 1; }).sort(function (a, b) { return b.length - a.length; });
    function fixPlot(t) {
      t = String(t).split(oldPre).join(newPre);
      var br = t.indexOf("<br>");
      if (br > 0 && t.indexOf("<br>Logos ") === br) return redactText(t.slice(0, br)) + t.slice(br);     // a deal stage box
      list.forEach(function (n) { if (t.indexOf(n) >= 0) t = t.split(n).join(redactText(n)); });
      return t;
    }
    var tr = gd && gd.data && gd.data[0];
    if (tr && window.Plotly) {
      var upd = {};
      if (tr.node && tr.node.label) upd["node.label"] = [Array.prototype.map.call(tr.node.label, fixPlot)];
      if (tr.node && tr.node.customdata) upd["node.customdata"] = [Array.prototype.map.call(tr.node.customdata, fixPlot)];
      if (tr.link && tr.link.customdata) upd["link.customdata"] = [Array.prototype.map.call(tr.link.customdata, fixPlot)];
      Plotly.restyle(gd, upd);
    }
    if (gd && gd.layout && gd.layout.annotations && window.Plotly) {       // the column headings (Pre-LeadCoverage)
      var lay = {};
      gd.layout.annotations.forEach(function (an, ai) {
        if (an.text && String(an.text).indexOf(oldPre) >= 0) lay["annotations[" + ai + "].text"] = String(an.text).split(oldPre).join(newPre);
      });
      if (Object.keys(lay).length) Plotly.relayout(gd, lay);
    }
    // the heading line: no e-mail address, no agency or client name, no logo, no "HubSpot"
    var credit = document.getElementById("credit");
    if (credit) {
      var when = (credit.textContent.match(/ on ([^ ]+(?: [\d:]+)?(?: [A-Z]{2,4})?)\s*$/) || [])[1];
      credit.textContent = "Created by an external agency" + (when ? " on " + when : "");
      credit.setAttribute("data-picture", credit.textContent);
    }
    // the page heading and the browser tab title carry the client's name ("Unilog Revenue Engine"): a plain title instead
    var h1 = document.querySelector("#head h1");
    if (h1) h1.textContent = "Revenue Engine";
    document.title = "Revenue Engine";
    var hl = document.getElementById("hlogo");
    if (hl) { hl.hidden = true; hl.removeAttribute("href"); var hli = hl.querySelector("img"); if (hli) { hli.alt = ""; hli.removeAttribute("src"); } }
    var ex = document.getElementById("excluded");
    if (ex) ex.textContent = ex.textContent.replace(/HubSpot/g, HS);
    var help = document.getElementById("helpdlg");
    if (help) help.innerHTML = help.innerHTML.replace(/HubSpot/g, HS).replace(/LeadCoverage/g, "the agency");
  }
  if (ANON) anonymizePage();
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
        out.push(stageName(via[v + 1]) + " (" + MONTHS[k] + ", passed through)");
        v += 2;
      }
      var c = snap[k], j = k;
      while (j + 1 < snap.length && snap[j + 1] === c && !stopMonths[j + 1]) j++;
 if (c !== "-") out.push(stageName(lvOf(c)) + " (" + (k === j ? MONTHS[k] : MONTHS[k] + " to " + MONTHS[j]) + ")");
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
    if (ANON) return "";
    var url = t[0] >= 0 ? DATA.logoPrefixes[t[0]] + t[1] : t[1];
    return /^https?:\/\//i.test(url) ? url : "";
  }

  /**
   * Make a web address from a company's domain name, for the link on its logo.
   * @param {string} domain The domain as stored in the export (for example "acme.com").
   * @return {string} "https://acme.com", or "" when there is no usable domain.
   */
  function domainLink(domain) {
    if (ANON) return "";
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
    if (DEALS && !r[6] && (r[18] || []).length) {
      r[18].forEach(function (n, k) { model.details.push(["Deal " + (k + 1) + ": " + DEALS.deals[n][DEAL_F.name], dealSummary(n)]); });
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
    // [Deal1] [Deal2] ... (oldest first) link to the deals, then the domain name links to the website
    companyDeals(i).forEach(function (n, k) {
      var dd = DEALS.deals[n];
      head.appendChild(document.createTextNode(" "));
      head.appendChild(dealBase && dd[DEAL_F.id]
        ? mkLink("[Deal" + (k + 1) + "]", dealBase + encodeURIComponent(dd[DEAL_F.id]), dd[DEAL_F.name] + ": open this deal in HubSpot", "dealtag")
        : el("span", "dealtag", "[Deal" + (k + 1) + "]"));
    });
    var domText = r[1] || "", domAt = domText ? m.rest.indexOf(domText) : -1;
    if (domAt >= 0 && m.link) {
      head.appendChild(document.createTextNode(m.rest.slice(0, domAt)));
      head.appendChild(mkLink(domText, m.link, "Open " + domText + " in a new window"));
      head.appendChild(document.createTextNode(m.rest.slice(domAt + domText.length)));
    } else {
      head.appendChild(document.createTextNode(m.rest));
    }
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
    // A button at the bottom of the box folds the details away (only the name line stays) and brings them back.
    var bar = el("div", "infobtn"), mb = document.createElement("button");
    mb.type = "button";
    var paint = function () {
      info.className = infoMin ? "min" : "";
      mb.textContent = infoMin ? "\u25BC Expand details" : "\u25B2 Minimize details";
      mb.title = infoMin ? "Show all the details of this company again" : "Fold the details away and keep only the company name line";
    };
    mb.addEventListener("click", function () { infoMin = !infoMin; paint(); });
    paint();
    bar.appendChild(mb);
    if (DEALS) {                                             // the deal pipeline button sits beside Minimize details and does what the chart's button does
      var db = document.createElement("button");
      db.type = "button";
      db.textContent = dealOpen ? "\u25B2 Close deal pipeline" : "\u25BC Open deal pipeline";
      db.title = dealOpen ? "Close the deal pipeline again" : "Open the deal pipeline: the deal stages between Opportunity and Customer";
      db.addEventListener("click", toggleDealFlow);
      bar.appendChild(db);
    }
    info.appendChild(bar);
  }
  var infoMin = false;                                       // the company details box is minimized (kept while another company is chosen)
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
  var VAR = DATA.variant || { only: "", hidePre: 0, hideOther: 0, showExcluded: 0, orphans: 0 };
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
      if (rk(b[1]) < rk(a[1])) return "down";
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
           (VAR.hideOther && linkTouchesOther(j)) || linkOutOfRange(j) ||
           (dealOpen && DATA.links[j] && (nodeHidden(DATA.links[j][0]) || nodeHidden(DATA.links[j][1])));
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
    if (pendingBack) { backState = pendingBack; pendingBack = null; } else backState = null;       // Back only after a pick from a popup
    if (DEALS && dealSelect(i)) return true;           // the page swaps to the open (or closed) one and selects it there
    current = i;
    sug.style.display = "none";
    showInfo(i);
    if (!rows[i][6]) { setRibbons(true); }
    else { setRibbons(false); }
    draw();
    // Plotly redraws asynchronously after restyle, so draw again a little later to be sure.
    setTimeout(draw, 400);
    setTimeout(draw, 1000);
    showBack();
    return false;
  }

  /** Zoom to 100% and scroll so the selected company's most recent box (the last month it is in) is in view. */
  function focusSelected() {
    if (current === null || rows[current][6]) return;
    if (zoom !== 1) setZoom(1);
    setTimeout(function () {
      draw();
      if (!lastEnd) return;
      scroller.scrollTo({ left: Math.max(0, lastEnd.r - scroller.clientWidth * 0.7), top: Math.max(0, lastEnd.y - scroller.clientHeight * 0.5), behavior: "auto" });
    }, 700);
  }
  var lastEnd = null, pendingFocus = false;                  // the last box of the company's line; a Random pick wants the focus once its page is ready

  /** Remove the selection: empty the search box and info text, erase the highlight, restore ribbons. */
  function clearAll() {
    var had = current !== null;
    backState = null; pendingBack = null; if (zback) zback.hidden = true;
    current = null; q.value = ""; sug.style.display = "none"; info.innerHTML = "";
    svg.innerHTML = "";
    snapMsg.textContent = "";
    setRibbons(false);
    if (had) dealClear();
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
      out[d.index] = { i: d.index, l: (b.left - wr.left) / zm, r: (b.right - wr.left) / zm, t: (b.top - wr.top) / zm,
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
    drawDeals();
    lastEnd = null;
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
        idx = DATA.nodes[k + "_" + effLv(via[vi + 1])];
        if (idx !== undefined && boxes[idx]) pts.push(boxes[idx]);
        vi += 2;
      }
      if (snap[k] === "-") continue;
      idx = DATA.nodes[k + "_" + effLv(lvOf(snap[k]))];
      if (idx !== undefined && boxes[idx]) pts.push(boxes[idx]);
    }
    // The other deals of the company (the first deal is the pink line): a teal line through each one's stages; it rejoins the pink
    // line in the month the deal closes, or stops with a short bar (a break) when the company became a Customer without it.
    var tealLines = [], tealBreaks = [];
    if (DEALS && dealOpen && !rows[current][6]) {
      var mine = companyDeals(current), pinkN = pinkDeal(current);
      var boxAt = function (k, lv) { var ix = DATA.nodes[k + "_" + effLv(lv)]; return ix !== undefined ? boxes[ix] : null; };
      mine.forEach(function (n) {
        if (n === pinkN) return;
        var d = DEALS.deals[n], pos = d[DEAL_F.pos], t = [], k0 = -1, k;
        for (k = 0; k < pos.length; k++) if (pos[k] >= 0) { k0 = k; break; }
        if (k0 < 0) return;
        var pb0 = snap[k0] !== "-" ? boxAt(k0, lvOf(snap[k0])) : null;
        if (pb0) t.push(pb0);
        for (k = k0; k < pos.length; k++) {
          if (pos[k] < 0) continue;
          var bx = boxAt(k, pos[k]), kind = LVL[pos[k]] ? LVL[pos[k]].kind : "open";
          if (!bx) continue;
          t.push(bx);
          var pk = snap[k] !== "-" ? boxAt(k, lvOf(snap[k])) : null;
          if (kind !== "open") { if (pk && pk !== bx) t.push(pk); break; }                   // closed: rejoin the pink line
          if (snap[k] !== "-" && lvOf(snap[k]) === 6) { tealBreaks.push(bx); break; }       // the company is a Customer and this deal never won
        }
        if (t.length > 1) tealLines.push(t);
      });
    }
    // A "----//----" break where a line skips a stage: when the journey goes from one box to a box that is further up than the
    // next stage (Lead straight to SQL, say), a small gap with two slanted bars is drawn in the middle of that stretch, in the
    // colour of the stage that was skipped (the first skipped one, when it skipped several).
    function skipColor(a, b) {
      var ka = idxKey[a.i], kb = idxKey[b.i];
      if (!ka || !kb || LVL[ka[1]] || LVL[kb[1]]) return null;
      captureNodes();
      if (!nodeColor0) return null;
      var rk = function (l) { return RK && RK[l] !== undefined ? RK[l] : l; }, ra = rk(ka[1]), rb = rk(kb[1]), best = null, bestR = 1e9;
      if (rb - ra < 2) return null;
      for (var l in STAGE) {
        var lv = +l, r = rk(lv);
        if (LVL[lv] || lv === DATA.otherLevel || !(r > ra && r < rb) || r >= bestR) continue;
        var ix = DATA.nodes[kb[0] + "_" + lv];
        if (ix === undefined) ix = DATA.nodes[ka[0] + "_" + lv];
        if (ix === undefined || !nodeColor0[ix]) continue;
        best = nodeColor0[ix]; bestR = r;
      }
      return best;
    }
    /** The middle of the S-shaped curve (or straight line) between two boxes, with the direction of the line there. */
    function midOf(a, b) {
      if (toRight(a, b)) return { x: (a.r + b.l) / 2, y: (a.y + b.y) / 2, tx: b.l - a.r, ty: 2 * (b.y - a.y) };   // the slope of the S-curve at its middle
      return { x: ((a.l + a.r) + (b.l + b.r)) / 4, y: (a.y + b.y) / 2, tx: (b.l + b.r - a.l - a.r) / 2, ty: b.y - a.y };
    }
    /** Draw the break: a gap cut in the line (page colour), then two slanted bars ("//") in the skipped stage's colour. */
    function drawBreak(m, col, wide) {
      var len = Math.sqrt(m.tx * m.tx + m.ty * m.ty) || 1, ux = m.tx / len, uy = m.ty / len;     // along the line
      var ang = Math.PI / 3, cs = Math.cos(ang), sn = Math.sin(ang);
      var sx = ux * cs - uy * sn, sy = ux * sn + uy * cs;                                         // the slash: the line turned by 60 degrees
      var cut = dark ? "#12161d" : "#fff";
      svg.appendChild(mk("path", { d: "M" + (m.x - ux * 8) + "," + (m.y - uy * 8) + " L" + (m.x + ux * 8) + "," + (m.y + uy * 8),
                                   stroke: cut, "stroke-width": wide + 4, "stroke-linecap": "butt", "data-halo": "1" }));
      [-5, 5].forEach(function (o) {
        var cx = m.x + ux * o, cy = m.y + uy * o;
        svg.appendChild(mk("path", { d: "M" + (cx - sx * 11) + "," + (cy - sy * 11) + " L" + (cx + sx * 11) + "," + (cy + sy * 11),
                                     stroke: col, "stroke-width": 3.5, "stroke-linecap": "round" }));
      });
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
    lastEnd = pts.length ? pts[pts.length - 1] : null;
    var TEAL = dark ? "#2dd4bf" : "#0d9488";
    tealLines.forEach(function (t) {
      var parts = [];
      for (var p2 = 0; p2 + 1 < t.length; p2++) {
        var a2 = t[p2], b2 = t[p2 + 1];
        if (b2.l >= a2.r - 1) { var xm2 = (a2.r + b2.l) / 2; parts.push("M" + a2.r + "," + a2.y + " C" + xm2 + "," + a2.y + " " + xm2 + "," + b2.y + " " + b2.l + "," + b2.y); }
        else parts.push("M" + (a2.l + a2.r) / 2 + "," + a2.y + " L" + (b2.l + b2.r) / 2 + "," + b2.y);
      }
      parts.forEach(function (dstr) {
        svg.appendChild(mk("path", { d: dstr, fill: "none", stroke: halo, "stroke-width": 7, "stroke-opacity": 0.9 }));
        svg.appendChild(mk("path", { d: dstr, fill: "none", stroke: TEAL, "stroke-width": 3.5 }));
      });
      t.forEach(function (b) {
        svg.appendChild(mk("rect", { x: b.l - 3, y: b.y - b.h / 2 - 3, width: b.r - b.l + 6, height: b.h + 6, fill: "none", stroke: TEAL, "stroke-width": 2.5 }));
      });
    });
    tealBreaks.forEach(function (b) {
      svg.appendChild(mk("path", { d: "M" + (b.r + 7) + "," + (b.y - 11) + " L" + (b.r + 7) + "," + (b.y + 11), stroke: TEAL, "stroke-width": 4, "stroke-linecap": "round" }));
      svg.appendChild(mk("path", { d: "M" + (b.r + 12) + "," + (b.y - 11) + " L" + (b.r + 12) + "," + (b.y + 11), stroke: TEAL, "stroke-width": 4, "stroke-linecap": "round" }));
    });
    lines.forEach(function (dstr) {
      svg.appendChild(mk("path", { d: dstr, fill: "none", stroke: halo, "stroke-width": 8, "stroke-opacity": 0.9, "data-halo": "1" }));
      svg.appendChild(mk("path", { d: dstr, fill: "none", stroke: HI, "stroke-width": 4 }));
    });
    for (var sp = 0; sp + 1 < pts.length; sp++) {
      var sc = skipColor(pts[sp], pts[sp + 1]);
      if (sc) drawBreak(midOf(pts[sp], pts[sp + 1]), sc, 8);
    }
    tealLines.forEach(function (t) {
      for (var tp = 0; tp + 1 < t.length; tp++) {
        var tc = skipColor(t[tp], t[tp + 1]);
        if (tc) drawBreak(midOf(t[tp], t[tp + 1]), tc, 7);
      }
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
  var members = [], membersNow = [], membersEver = [], membersShort = [], membersNew = [], popMode = "now";
  var SHOW_MAX = 500;
  var mnow = document.getElementById("mnow"), mever = document.getElementById("mever");
  var mshort = document.getElementById("mshort"), mnew = document.getElementById("mnew");

  // Sorting. sortBy: "name" (alphabetical), "created" (create date) or "entered" (date entered the
  // stage). sortAsc: true = ascending, false = descending. The choice is kept while the page stays open.
  // It starts as Entered Stage, newest first. The Pre box and ribbon lists have no entry date, so for those the
  // list is shown A to Z (sortKey / sortUp below) without losing this choice for the next stage popup.
  var sortBy = "entered", sortAsc = false;
  var sortBtns = { name: document.getElementById("sname"), created: document.getElementById("screated"),
                   entered: document.getElementById("sentered"), high: document.getElementById("shigh") };
  var sortAscBtn = document.getElementById("sasc"), sortDscBtn = document.getElementById("sdsc");
  // For the stage popup that is open: popDay[row] = the day the company entered this stage (its latest
  // entry on or before the end of the month shown; days since 1970-01-01), popNew[row] = true when it
  // entered the stage DURING that month (shown as a red asterisk). popIsStage is false for the Pre box,
  // which has neither.
  var popDay = {}, popNew = {}, popIsStage = false;
  // popHigh[row] = the rank of the highest stage the company has reached by the end of the month shown (Highest Stage sort).
  var popHigh = {};
  // popPos = where the clicked stage sits in the "Now" boxes (their index in NOW_ORDER), or -1 when the popup has no stage
  // (the Now Higher / Now Lower boxes need it).
  var popPos = -1;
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
    box.addEventListener("change", function () { nowOn[lv] = box.checked; syncGroups(); renderModal(); });
    lab.appendChild(box);
    lab.appendChild(document.createTextNode(" Now " + (NOWNAME[lv] || STAGE[lv])));
    if (NOWNAME[lv]) lab.title = lv === 1000 ? "Customers with a closed-won deal" : lv === 1001 ? "Companies whose deal is still open" : "Companies whose deal closed lost";
    document.getElementById("mchecks").appendChild(lab);
    nowBoxes[lv] = box;
  });

  // "Now Higher" and "Now Lower": two boxes before Now Other that tick or untick, in one go, every "Now" box above or below the
  // stage that was clicked (popPos). They show a dash when only some of those boxes are ticked. Now Other is in neither.
  var groupBox = {}, groupDir = { high: 1, low: -1 };
  ["high", "low"].forEach(function (g) {
    var lab = el("label", "nowbox"), box = document.createElement("input");
    box.type = "checkbox";
    box.addEventListener("change", function () {
      groupSet(groupDir[g]).forEach(function (lv) { nowOn[lv] = box.checked; nowBoxes[lv].checked = box.checked; });
      syncGroups();
      renderModal();
    });
    lab.appendChild(box);
    lab.appendChild(document.createTextNode(g === "high" ? " Now Higher" : " Now Lower"));
    lab.title = g === "high" ? "Tick or untick every Now box above the stage you clicked (not Now Other)" : "Tick or untick every Now box below the stage you clicked (not Now Other)";
    var other = nowBoxes[DATA.otherLevel].parentNode;
    other.parentNode.insertBefore(lab, other);
    groupBox[g] = box;
  });

  /** The index in NOW_ORDER (top = highest) that a stage level stands for in the Now boxes, or -1. Deal stages stand for the
   *  Now box of their kind: closed won, closed lost, or the open Deal box. */
  function nowPosOf(lv) {
    var key = lv;
    if (LVL && LVL[lv]) key = LVL[lv].kind === "won" ? 1000 : LVL[lv].kind === "lost" ? 1002 : 1001;
    return NOW_ORDER.indexOf(key);
  }

  /** The "Now" levels (not Other) above (dir 1) or below (dir -1) the stage of the open popup. */
  function groupSet(dir) {
    var out = [];
    if (popPos < 0) return out;
    NOW_ORDER.forEach(function (lv, n) {
      if (lv !== DATA.otherLevel && (dir > 0 ? n < popPos : n > popPos)) out.push(lv);
    });
    return out;
  }

  /** Show the state of Now Higher / Now Lower from the single boxes: ticked, unticked or a dash. */
  function syncGroups() {
    ["high", "low"].forEach(function (g) {
      var set = groupSet(groupDir[g]), on = set.filter(function (lv) { return nowOn[lv]; }).length, box = groupBox[g];
      box.disabled = !set.length;
      box.checked = set.length > 0 && on === set.length;
      box.indeterminate = on > 0 && on < set.length;
    });
  }

  /**
   * Tick or untick every "Show only" box (the list is not redrawn here).
   * @param {boolean} on true = tick all, false = untick all.
   */
  function setNowAll(on) {
    NOW_ORDER.forEach(function (lv) { nowOn[lv] = on; nowBoxes[lv].checked = on; });
    syncGroups();
  }

  /** The boxes every new popup starts with: all ticked except "Now Other" (companies in the Other box). */
  function setNowDefault() {
    setNowAll(true);
    nowOn[DATA.otherLevel] = false;
    nowBoxes[DATA.otherLevel].checked = false;
    syncGroups();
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
    } else if (key === "high") {
      cmp = (popHigh[a] || 0) - (popHigh[b] || 0);
    } else {
      cmp = lower[a][0] < lower[b][0] ? -1 : lower[a][0] > lower[b][0] ? 1 : 0;   // alphabetical (lexicographic)
    }
    if (cmp !== 0) return up ? cmp : -cmp;
    if (lower[a][0] !== lower[b][0]) return lower[a][0] < lower[b][0] ? -1 : 1;
    return a - b;
  }

  /** What the open popup is really sorted by: "Entered Stage" does not exist for the Pre box or a ribbon list, so A to Z is used there. */
  function sortKey() { return (sortBy === "entered" || sortBy === "high") && !popIsStage ? "name" : sortBy; }
  /** The direction the open popup is really sorted in (A to Z for those lists). */
  function sortUp() { return (sortBy === "entered" || sortBy === "high") && !popIsStage ? true : sortAsc; }
  /** A click on a sort button in such a list starts from what is shown (A to Z), so the buttons behave as they look. */
  function commitSort() { if ((sortBy === "entered" || sortBy === "high") && !popIsStage) { sortBy = "name"; sortAsc = true; } }

  /** Sort both groups of the open popup with the current choice (they may be the same list for the Pre box). */
  function sortLists() {
    membersNow.sort(compareRows);
    if (membersEver !== membersNow) membersEver.sort(compareRows);
    membersShort.sort(compareRows);
    membersNew.sort(compareRows);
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
    return mode === "ever" ? membersEver : mode === "short" ? membersShort : mode === "new" ? membersNew : membersNow;
  }

  /**
   * Rebuild the popup list from `members`, applying the "Show only" boxes (the company's current stage must
   * be ticked) and the filter text (first 500 shown).
   */
  function companyShown() {
    var t = mfilter.value.trim().toLowerCase();
    return members.filter(function (i) {
      return nowOn[rows[i][15]] && (!t || lower[i][0].indexOf(t) !== -1 || lower[i][1].indexOf(t) !== -1);
    });
  }

  /** The facts after a company's name in the popup, one text per fact (the popup joins them with " | "). */
  function companyParts(i) {
    var r = rows[i], parts = [r[1] || "no domain", "now: " + stageSince(r), "Created " + r[3]];
    if (i in popDay) parts.push("entered this stage " + dayText(popDay[i]));
    if (popMode === "short" && (i in popLeft)) parts.push("left it " + dayText(popLeft[i]));
    if (popIsStage) {                                                 // Lead status and # Deals, when the export has them
      var ls = detailText(r, "Lead Status"), nd = detailText(r, "Number of Associated Deals");
      if (ls) parts.push("Lead status: " + ls);
      if (nd) parts.push("# Deals: " + nd);
    }
    if (popExcluded) parts.push(r[6]);
    return parts;
  }

  /** The company's HubSpot address (the same link the details panel uses), or "" when the page has no portal ID. */
  function coUrl(r) { return DATA.hubspotBase && r[2] ? DATA.hubspotBase + encodeURIComponent(r[2]) : ""; }

  function renderModal() {
    if (dealView) { renderDeals(); return; }
    var shown = companyShown();
    mlist.innerHTML = "";
    shown.slice(0, SHOW_MAX).forEach(function (i) {
      var r = rows[i];
      var d = el("div", "mrow");
      d.appendChild(coUrl(r) ? mkLink(r[0] || "(no name)", coUrl(r), "Open this company in HubSpot", "coname") : el("b", "", r[0] || "(no name)"));
      if (popNew[i]) d.appendChild(el("span", "new", "*"));        // red asterisk: entered this stage this month
      if (popKl && quietIn(i, popKl)) d.appendChild(quietDot());   // teal dot: its deal here has nothing planned
      d.appendChild(el("span", "sub", "   " + companyParts(i).join("   |   ")));
      // Clicking a row closes the popup and shows that company's journey (the name itself is the HubSpot link).
      d.addEventListener("click", function (ev) {
        if (ev.target.closest && ev.target.closest("a")) return;
        leaveForCompany();
        q.value = r[0] || r[1];
        matches = search(q.value).all;
        choose(i);
      });
      mlist.appendChild(d);
    });
    mcount.textContent = shown.length.toLocaleString() + " of " + members.length.toLocaleString() +
      " companies" + (shown.length > SHOW_MAX ? " (showing the first " + SHOW_MAX + ", type to narrow)" : "") +
      (popMode === "ever" ? ", including ones that have since moved on" : "") +
      (popMode === "new" ? ", entered this stage during this month (some may have moved on)" : "") +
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
    mnew.className = "mmode" + (mode === "new" ? " on" : "");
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
    noteOrigin("stage", nodeIdx);
    var title;
    prepareKind(null);
    popExcluded = false;
    membersNow = [];
    membersEver = [];
    membersShort = []; membersNew = [];
    popDay = {};
    popNew = {};
    popHigh = {};
    popPos = -1;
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
      sortBtns.high.disabled = true;
    } else {
      // kl = [month column, stage level] for this box.
      var kl = idxKey[nodeIdx];
      // Not a real box (for example one of the invisible helper boxes): do nothing.
      if (!kl) return;
      if (kl[1] === DATA.otherLevel) showOtherToo();       // the Other box lists companies that are in Other, so show them
      title = stageName(kl[1]) + " at the end of " + MONTHS[kl[0]];
      prepareKind(kl);
      // companies whose month-end stage string has this stage at this month
      for (var j = 0; j < rows.length; j++) {
        if (rows[j][4] && effLv(lvOf(rows[j][4].charAt(kl[0]))) === kl[1]) membersNow.push(j);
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
      sortBtns.high.disabled = false;
      var monthStart = DATA.monthStartDays[kl[0]], monthEnd = DATA.monthEndDays[kl[0]];
      var tally = function (list) {
        list.forEach(function (idx) {
          if (idx in popDay) return;                       // already worked out (a company can be in both lists)
          var entries = rows[idx][14], best = null, fresh = false;
          for (var p = 0; entries && p + 1 < entries.length; p += 2) {
            if (effLv(entries[p]) !== kl[1]) continue;     // an entry into a different stage (or pipeline)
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
      membersNew = membersEver.filter(function (idx) { return popNew[idx]; });
      var seen = {};
      membersEver.concat(membersNow).forEach(function (idx) {         // the highest stage reached by the end of the month shown
        if (idx in seen) return;
        seen[idx] = 1;
        var fm = rows[idx][11], top = rk(kl[1]);
        for (var l = 0; fm && l < fm.length; l++) if (fm[l] >= 0 && fm[l] <= kl[0] && l !== DATA.otherLevel && rk(l) > top) top = rk(l);
        popHigh[idx] = top;
      });
      popPos = nowPosOf(kl[1]);
      syncGroups();
      // "Only in stage for this month": a company qualifies when one of its visits to this stage STARTED during
      // the month shown and ENDED on or before the last day of the NEXT month. A visit ends at the company's next
      // entry (its path moves straight from one stage to another), so a visit that is still going does not count.
      popWindow = [monthStart, nextMonthEndDay(monthStart)];
      membersEver.forEach(function (idx) {
        var entries = rows[idx][14];
        for (var p = 0; entries && p + 3 < entries.length; p += 2) {
          if (effLv(entries[p]) !== kl[1]) continue;       // an entry into a different stage (or pipeline)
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
    mnew.textContent = "New this month (" + membersNew.length.toLocaleString() + ")";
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
    noteOrigin("excl", null);
    prepareKind(null);
    popExcluded = true;
    membersNow = []; membersEver = []; membersShort = []; membersNew = [];
    popDay = {}; popNew = {}; popLeft = {}; popWindow = null; popPos = -1;
    setNowAll(true);                                       // every stage ticked, Other too: nothing is left out of the list
    for (var i = 0; i < rows.length; i++) if (rows[i][6] && String(rows[i][6]).indexOf("Not in the chart") === 0) membersNow.push(i);
    membersEver = membersNow;
    mtitle.textContent = "Companies in " + HS + " that are excluded from this graph";
    document.getElementById("mmode").style.display = "none";
    popIsStage = false;
    sortBtns.entered.disabled = true;
    sortBtns.high.disabled = true;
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
    noteOrigin("link", linkIdx);
    prepareKind(null);
    var fromPre = lk[0] === DATA.pre, a = null, b = idxKey[lk[1]];
    if (!fromPre) a = idxKey[lk[0]];
    if (!b || (!fromPre && !a)) return;
    popExcluded = false;
    membersNow = []; membersEver = []; membersShort = []; membersNew = [];
    popDay = {}; popNew = {}; popLeft = {}; popWindow = null; popPos = -1;
    setNowDefault();
    if (b[1] === DATA.otherLevel || (a && a[1] === DATA.otherLevel)) showOtherToo();   // a move into or out of Other
    for (var i = 0; i < rows.length; i++) {
      var s = rows[i][4];
      if (!s) continue;
      if (fromPre) {
        if (rows[i][7] && !rows[i][6] && effLv(lvOf(s.charAt(0))) === b[1]) membersNow.push(i);
      } else if (effLv(lvOf(s.charAt(a[0]))) === a[1] && effLv(lvOf(s.charAt(b[0]))) === b[1]) {
        membersNow.push(i);
      }
    }
    membersEver = membersNow;
    var kind = fromPre ? "from " + DATA.preName : a[1] === b[1] ? "stayed" : rk(b[1]) > rk(a[1]) ? "moved up" : "moved down";
    mtitle.textContent = fromPre
      ? DATA.preName + " to " + stageName(b[1]) + " at the end of " + MONTHS[b[0]]
      : stageName(a[1]) + " at the end of " + MONTHS[a[0]] + " to " + stageName(b[1]) + " at the end of " +
        MONTHS[b[0]] + " (" + kind + ")";
    document.getElementById("mmode").style.display = "none";
    popIsStage = false;
    sortBtns.entered.disabled = true;
    sortBtns.high.disabled = true;
    sortLists();
    showSortButtons();
    popMode = "now";
    members = membersNow;
    mfilter.value = "";
    renderModal();
    mbg.style.display = "block";
    mfilter.focus();
  }

  // ---- the popup's Copy button: the list as it is shown now, in Markdown ----
  var MODE_NAMES = { now: "In the stage at month end", ever: "Ever been in the stage", "new": "New this month", "short": "Only in stage for this month" };
  var SORT_NAMES = { name: "Lexical", created: "Created", entered: "Entered Stage", high: "Highest Stage" };
  var mdSafe = function (t) { return String(t).replace(/([\[\]\\])/g, "\\$1"); };

  /** The open popup as Markdown: a heading, the view and sort, then one bullet per company (or deal) with its HubSpot link. */
  function modalMarkdown() {
    var out = ["## " + mtitle.textContent, ""], count;
    out.push("* View: " + (dealView ? "Deal list, " : "") + (MODE_NAMES[popMode] || popMode));
    out.push("* Sort: " + SORT_NAMES[dealView ? sortBy : sortKey()] + ", " + ((dealView ? sortAsc : sortUp()) ? "ascending" : "descending"));
    if (mfilter.value.trim()) out.push("* Filter: " + mfilter.value.trim());
    if (dealView) {
      out.push("* Deals now: " + [dealHi ? "higher" : "", "in this stage", dealLo ? "lower" : ""].filter(Boolean).join(", "));
      var ds = dealShown(), lv = ds.lv;
      count = ds.shown.length + " of " + ds.list.length + " deals";
      out.push("* Showing: " + count, "");
      ds.shown.forEach(function (n) {
        var d = DEALS.deals[n], r = rows[d[DEAL_F.company]], nm = mdSafe(d[DEAL_F.name] || "(no name)");
        var fresh = dealEntered(n, lv) >= DATA.monthStartDays[dealStageKl[0]] && dealEntered(n, lv) <= DATA.monthEndDays[dealStageKl[0]];
        out.push("* " + (dealBase && d[DEAL_F.id] ? "[" + nm + "](" + dealBase + encodeURIComponent(d[DEAL_F.id]) + ")" : nm) + (fresh ? " (new this month)" : "") +
                 " | Company: " + (r ? coLink(d[DEAL_F.company]) : "?") + " | " + dealParts(n, lv).join(" | "));
      });
    } else {
      out.push("* Now in: " + (NOW_ORDER.filter(function (lv) { return nowOn[lv]; }).map(function (lv) { return NOWNAME[lv] || STAGE[lv]; }).join(", ") || "none"));
      var shown = companyShown();
      count = shown.length + " of " + members.length + " companies";
      out.push("* Showing: " + count, "");
      shown.forEach(function (i) {
        out.push("* " + coLink(i) + (popNew[i] ? " (new this month)" : "") + " | " + companyParts(i).join(" | "));
      });
    }
    return { text: out.join("\n") + "\n", count: count };
  }
  document.getElementById("mcopy").addEventListener("click", function () {
    var md = modalMarkdown();
    toClipboard(md.text, function (ok) {
      if (ok) toast("Copied the list (" + md.count + ") as Markdown.", "ok");
      else toast("Copy failed: the browser blocked access to the clipboard.", "err");
    });
  });

  // ---- the Back button: from a company's journey back to the popup it was opened from ----
  // popOrigin says which popup is open (and for which version of the chart). When a company is chosen from the list, the
  // view of the popup (group, sort, filter, ticked boxes, scroll) is kept in backState and the Back button (after the zoom
  // buttons) brings it back, even when choosing the company swapped the page to another version of the chart.
  var popOrigin = null, backState = null, pendingBack = null;
  var zback = document.getElementById("zback");
  function curVer() { return { only: VAR.only, hidePre: VAR.hidePre, hideOther: VAR.hideOther, showExcluded: VAR.showExcluded, dealsOpen: VAR.dealsOpen || 0, orphans: VAR.orphans || 0 }; }
  function noteOrigin(fn, arg) { popOrigin = { fn: fn, arg: arg, ver: curVer() }; }

  /** A company row of the popup was clicked: keep the popup's view, then close it. */
  function leaveForCompany() {
    pendingBack = popOrigin ? {
      origin: popOrigin, mode: popMode, filter: mfilter.value, sortBy: sortBy, sortAsc: sortAsc, dealView: dealView, dealHi: dealHi, dealLo: dealLo,
      nowOn: JSON.parse(JSON.stringify(nowOn)), scroll: mlist.scrollTop
    } : null;
    mbg.style.display = "none";
  }
  function showBack() { zback.hidden = !backState; }

  /** Open the popup again with the view it had. */
  function reopenModal(b) {
    var o = b.origin;
    if (o.fn === "stage") openStage(o.arg); else if (o.fn === "link") openLink(o.arg); else openExcluded();
    NOW_ORDER.forEach(function (lv) { if (b.nowOn[lv] !== undefined) { nowOn[lv] = b.nowOn[lv]; nowBoxes[lv].checked = b.nowOn[lv]; } });
    syncGroups();
    sortBy = b.sortBy; sortAsc = b.sortAsc;
    dealHi = b.dealHi; dealLo = b.dealLo;
    if (dealBoxes.hi) { dealBoxes.hi.checked = dealHi; dealBoxes.lo.checked = dealLo; }
    popMode = b.mode;
    sortLists(); showSortButtons();
    if (b.dealView && dealStageKl && kindDeal) setDealView(true); else setMode(popMode);
    mfilter.value = b.filter;
    renderModal();
    mlist.scrollTop = b.scroll;
  }

  zback.addEventListener("click", function () {
    var b = backState;
    if (!b) return;
    if (versionKey(b.origin.ver) !== versionKey(curVer())) {         // the popup belongs to another version of the chart: load it, then reopen
      switchVersion(b.origin.ver, undefined, { noSelect: true, autoOpened: false, reopen: b });
      return;
    }
    clearAll();
    reopenModal(b);
  });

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
  mnew.addEventListener("click", function () { setMode("new"); });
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
  var COPY_ICONS = /[\u{1F000}-\u{1FFFF}\u2190-\u21FF\u2300-\u23FF\u2460-\u27BF\u2900-\u2BFF\uFE00-\uFE0F\u200D]/gu;   // icons in HubSpot stage names are left out of the copy

  /**
   * Build the text that the Copy funnel button copies.
   * @return {string} One block per month, separated by a blank line.
   */
  function everTable() {
    var K = MONTHS.length, S = STAGE.length, ever = [], s, k;
    for (s = 0; s < S; s++) { ever.push([]); for (k = 0; k < K; k++) ever[s].push(0); }
    // count each company in the month it FIRST reached each stage (row field 11), then add the months up
    rows.forEach(function (r) {
      var first = r[11];
      if (!first || !first.length) return;
      for (var st = 0; st < S; st++) if (first[st] >= 0 && first[st] < K) ever[st][first[st]]++;
    });
    for (s = 0; s < S; s++) for (k = 1; k < K; k++) ever[s][k] += ever[s][k - 1];
    return ever;
  }

  // ---- the Funnel export: one tree per month ----
  // Every stage is a bullet. The deal pipelines sit between the last two stages (Opp and Customer), one level in:
  //   * Opp: 74 (~)
  //   * Sales Pipeline
  //      * Prospect: Companies 15 (~), Deals 17 (~)
  //      * Closed:
  //         * Won: Companies 24 (~), Deals 30 (~)
  //   * Customer: 726 (~)
  // "Show New" (Current month only) adds, under each stage, the companies that first reached it that month.
  var copyNew = false;                                       // the "Show New" check box of the Export menu
  var fmtN = function (n) { return n.toLocaleString("en-US"); };
  var delta = function (n, p, k) { return k > 0 ? " (" + (n - p ? "+" + fmtN(n - p) : "\u223C") + ")" : ""; };
  var cleanName = function (t) { return String(t).replace(COPY_ICONS, "").replace(/\s+/g, " ").trim(); };
  var indent = function (depth) { return new Array(depth + 1).join("   "); };

  /** The last stage that is part of the copy (Customer): the deal pipelines are written just before it. */
  function lastCopyStage() {
    for (var s = Math.min(COPY_NAMES.length, STAGE.length) - 1; s >= 0; s--) if (COPY_NAMES[s]) return s;
    return -1;
  }

  /** Does "Show New" apply to these months? Only when the newest month is the only one asked for. */
  function showNewApplies(only) {
    var n = 0, last = false;
    for (var k = 0; k < only.length; k++) if (only[k]) { n++; last = k === only.length - 1; }
    return n === 1 && last;
  }

  /** Markdown for a company: its name, linked to HubSpot when the page knows the portal. */
  function coLink(i) {
    var r = rows[i], nm = (r[0] || r[1] || "(no name)").replace(/([\[\]\\~])/g, "\\$1");
    return DATA.hubspotBase && r[2] ? "[" + nm + "](" + DATA.hubspotBase + encodeURIComponent(r[2]) + ")" : nm;
  }

  /** Per deal stage (level id): company row -> the day it FIRST had a deal in the stage; and the list [deal, day] of its deals (same rule as the "ever" numbers). */
  var dealFirstCache = null;
  function dealFirstMonths() {
    if (dealFirstCache) return dealFirstCache;
    var out = {}, deals = {};
    DEALS.deals.forEach(function (d, n) {
      var c = d[DEAL_F.company], e = d[DEAL_F.entries], seen = {};
      for (var p = 0; p + 1 < e.length; p += 2) {
        var day = e[p + 1], m = out[e[p]] || (out[e[p]] = {});
        if (m[c] === undefined || day < m[c]) m[c] = day;
        if (seen[e[p]] === undefined || day < seen[e[p]]) seen[e[p]] = day;      // this deal's first day in the stage
      }
      for (var lv in seen) { var dl = deals[lv] || (deals[lv] = []); dl.push([n, seen[lv]]); }
    });
    dealFirstCache = { co: out, de: deals };
    return dealFirstCache;
  }
  /** The month column a day (days since 1970-01-01) falls in (K = after the last month). */
  function monthOfDay(day) {
    var ends = DATA.monthEndDays;
    for (var k = 0; k < ends.length; k++) if (ends[k] >= day) return k;
    return ends.length;
  }
  /** Sort newest first by day; ties A to Z by name. `list` holds [id, day, name]. */
  function newestFirst(list) {
    return list.sort(function (a, b) { return b[1] - a[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : a[0] - b[0]); }).map(function (t) { return t[0]; });
  }

  /** The companies that first reached lifecycle stage s in month k (row numbers, newest in the stage first). */
  function newInStage(s, k) {
    var out = [];
    rows.forEach(function (r, i) {
      var f = r[11];
      if (!(f && f.length && f[s] === k)) return;
      var e = r[14] || [], day = -1;                          // the day it first entered the stage (entries are [stage, day, ...])
      for (var p = 0; p + 1 < e.length; p += 2) if (e[p] === s && (day < 0 || e[p + 1] < day)) day = e[p + 1];
      out.push([i, day, (r[0] || "").toLowerCase()]);
    });
    return newestFirst(out);
  }
  /** The companies whose first deal in deal stage `lv` was in month k (row numbers, newest in the stage first). */
  function newInDealStage(lv, k) {
    var m = dealFirstMonths().co[lv] || {}, out = [];
    for (var c in m) if (rows[c] && monthOfDay(m[c]) === k) out.push([+c, m[c], (rows[c][0] || "").toLowerCase()]);
    return newestFirst(out);
  }
  /** The deals whose first month in deal stage `lv` was k (deal numbers, newest in the stage first). */
  function newDealsInStage(lv, k) {
    var out = [];
    (dealFirstMonths().de[lv] || []).forEach(function (t) {
      if (monthOfDay(t[1]) === k) out.push([t[0], t[1], String(DEALS.deals[t[0]][DEAL_F.name]).toLowerCase()]);
    });
    return newestFirst(out);
  }
  /** Markdown for a deal: its name linked to HubSpot, then its company. */
  function dealLink(n) {
    var d = DEALS.deals[n], nm = String(d[DEAL_F.name] || "(no name)").replace(/([\[\]\\~])/g, "\\$1");
    var base = (DATA.hubspotBase || "").replace("/record/0-2/", "/record/0-3/");
    return (base && d[DEAL_F.id] ? "[" + nm + "](" + base + encodeURIComponent(d[DEAL_F.id]) + ")" : nm) + (rows[d[DEAL_F.company]] ? " (" + coLink(d[DEAL_F.company]) + ")" : "");
  }

  /**
   * The deal stages of month k as a tree, in the order of the chart: for each pipeline its open stages, then "Closed" with Won and Lost.
   * @return {Array} [{pipe, name, stages:[{x, lv}], closed:[{x, lv}]}] (stages with no company and no deal are left out).
   */
  function dealTree(k) {
    var byPipe = {}, order = [];
    DEALS.levels.forEach(function (lv, x) {
      var co = DEALS.everCompanies[k][x], de = DEALS.everDeals[k][x];
      if (!co && !de) return;
      var t = byPipe[lv.pipe];
      if (!t) { t = byPipe[lv.pipe] = { pipe: lv.pipe, name: cleanName(DEALS.pipes[lv.pipe].name), stages: [], closed: [] }; order.push(lv.pipe); }
      (lv.kind === "won" || lv.kind === "lost" ? t.closed : t.stages).push({ x: x, lv: lv });
    });
    return order.map(function (pn) {
      var t = byPipe[pn];
      t.closed.sort(function (a, b) { return (a.lv.kind === "won" ? 0 : 1) - (b.lv.kind === "won" ? 0 : 1); });
      return t;
    });
  }
  /** "Closed Won" -> "Won" (the "Closed:" line above says the rest). */
  function closedLabel(name) { var n = cleanName(name).replace(/^closed[\s:_-]*/i, ""); return n || cleanName(name); }

  /**
   * The funnel numbers as table rows: Month, Section, Stage, Companies, New companies, Deals, New deals, New company names
   * (newest month first; the deal pipelines sit between Opp and Customer).
   * @param {Array} only Which months (true/false per month).
   * @return {Array<Array>} The rows (blank text where there is no value).
   */
  function funnelRows(only) {
    var K = MONTHS.length, S = STAGE.length, ever = everTable(), out = [], k, cust = lastCopyStage();
    var withNew = copyNew && showNewApplies(only);
    var names = function (list) { return withNew ? list.map(coLink).join("; ") : ""; };
    for (k = K - 1; k >= 0; k--) {
      if (only && !only[k]) continue;
      var dealRows = function () {
        if (!(DEALS && copyDeals && DEALS.everCompanies)) return;
        dealTree(k).forEach(function (t) {
          t.stages.concat(t.closed).forEach(function (it) {
            var x = it.x, co = DEALS.everCompanies[k][x], de = DEALS.everDeals[k][x], closed = it.lv.kind === "won" || it.lv.kind === "lost";
            out.push([MONTHS[k], t.name, (closed ? (closedLabel(it.lv.name).toLowerCase() === "closed" ? "Closed" : "Closed > " + closedLabel(it.lv.name)) : cleanName(it.lv.name)), co, k > 0 ? co - DEALS.everCompanies[k - 1][x] : "",
                      de, k > 0 ? de - DEALS.everDeals[k - 1][x] : "", names(newInDealStage(it.lv.id, k)),
                      withNew ? newDealsInStage(it.lv.id, k).map(dealLink).join("; ") : ""]);
          });
        });
      };
      for (var s = 0; s < S; s++) {
        if (!COPY_NAMES[s]) continue;
        if (s === cust) dealRows();                                       // the pipelines come just before Customer
        out.push([MONTHS[k], "Funnel", COPY_NAMES[s], ever[s][k], k > 0 ? ever[s][k] - ever[s][k - 1] : "", "", "", names(newInStage(s, k)), ""]);
      }
      if (cust < 0) dealRows();
    }
    return out;
  }

  /**
   * Build the text that the Export button copies (or saves as TXT) for the Funnel.
   * @param {Array} only Which months (true/false per month).
   * @return {string} One block per month, separated by a blank line.
   */
  function funnelText(only) {
    var K = MONTHS.length, S = STAGE.length, ever = everTable(), k, cust = lastCopyStage(), blocks = [];
    var withNew = copyNew && showNewApplies(only);
    for (k = K - 1; k >= 0; k--) {                         // newest month first
      if (only && !only[k]) continue;                      // a month that was not asked for
      var lines = [MONTHS[k]];
      // "New in this stage this month:" then ONE bullet per kind: the newest 25 names in a comma list, "(+x more)" for the rest
      var NEW_MAX = 25;
      var newBullet = function (label, list, one, depth) {
        if (!list.length) return;
        lines.push(indent(depth) + "* " + label + ": " + list.slice(0, NEW_MAX).map(one).join(", ") + (list.length > NEW_MAX ? " (+" + fmtN(list.length - NEW_MAX) + " more)" : ""));
      };
      var newIntro = function (depth, cos, deals) {
        if (!withNew || !(cos.length || (deals && deals.length))) return false;
        lines.push(indent(depth) + "New in this stage this month:");
        return true;
      };
      var dealLines = function () {
        if (!(DEALS && copyDeals && DEALS.everCompanies)) return;
        var one = function (it, label, depth) {
          var x = it.x, co = DEALS.everCompanies[k][x], de = DEALS.everDeals[k][x];
          lines.push(indent(depth) + "* " + label + ": Companies " + fmtN(co) + delta(co, k > 0 ? DEALS.everCompanies[k - 1][x] : 0, k) +
                     ", Deals " + fmtN(de) + delta(de, k > 0 ? DEALS.everDeals[k - 1][x] : 0, k));
          var cos = withNew ? newInDealStage(it.lv.id, k) : [], des = withNew ? newDealsInStage(it.lv.id, k) : [];
          if (newIntro(depth + 1, cos, des)) {
            newBullet("Companies", cos, coLink, depth + 1);
            newBullet("Deals", des, dealLink, depth + 1);
          }
        };
        dealTree(k).forEach(function (t) {
          lines.push("* " + t.name);
          t.stages.forEach(function (it) { one(it, cleanName(it.lv.name), 1); });
          if (t.closed.length === 1 && closedLabel(t.closed[0].lv.name).toLowerCase() === "closed") {
            one(t.closed[0], "Closed", 1);                    // a lone stage called Closed: one line, not "Closed:" over "Closed:"
          } else if (t.closed.length) {
            lines.push(indent(1) + "* Closed:");
            t.closed.forEach(function (it) { one(it, closedLabel(it.lv.name), 2); });
          }
        });
      };
      for (var s = 0; s < S; s++) {
        if (!COPY_NAMES[s]) continue;                      // the Other box is not part of the copied funnel
        if (s === cust) dealLines();                       // the pipelines come just before Customer
        var n = ever[s][k];
        lines.push("* " + COPY_NAMES[s] + ": " + fmtN(n) + delta(n, k > 0 ? ever[s][k - 1] : 0, k));
        var fresh = withNew ? newInStage(s, k) : [];
        if (newIntro(1, fresh)) newBullet("Companies", fresh, coLink, 1);
      }
      if (cust < 0) dealLines();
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
  var copyNow = null, copyMenu = null, copyDeals = true;      // the Funnel export: its months, the menu, and the check box that adds the deal stages

  /** Which months a copy choice covers, as an array of true/false per month (null = every month). */
  function copyMonths(spec) {
    var K = MONTHS.length, only = [], k;
    // No choice made (the default): the months Dates shows when it has a range, otherwise the newest month only.
    if (!spec && rangeNow) spec = rangeNow;
    for (k = 0; k < K; k++) only.push(spec ? (spec.lo === null ? true : monthHit(k, spec.lo, spec.hi)) : k === K - 1);
    return only;
  }

  // ---- the camera button: save a picture of the page ----
  // The picture is built here in the browser (no extra library): the page heading and notes, the
  // selected company's panel (with its logo when the logo's server allows it), and the chart with
  // the pink highlight on top. The search box and buttons are left out.
  var snapMsg = document.getElementById("snapmsg");
  var snapBusy = false;                      // true while a picture is being made (ignores double clicks)

  /**
   * Show a toast: a short message that slides in at the bottom of the window and goes away by itself.
   * Every export (copy, CSV, TXT, MD, image) ends with one, for success and for failure.
   * @param {string} text The message.
   * @param {string} [kind] "ok" (green), "err" (red) or "info" (plain, the default).
   * @param {number} [ms] Hide it after this many milliseconds (default 4 s, errors 9 s; 0 keeps it until the next toast).
   */
  var toastBox = null, toastTimer = 0;
  function toast(text, kind, ms) {
    if (!toastBox) {
      toastBox = el("div", "", "");
      toastBox.id = "toast";
      toastBox.setAttribute("role", "status");
      toastBox.setAttribute("aria-live", "polite");
      toastBox.addEventListener("click", function () { toastBox.className = ""; });      // a click dismisses it
      document.body.appendChild(toastBox);
    }
    clearTimeout(toastTimer);
    toastBox.textContent = text;
    toastBox.className = "show " + (kind || "info");
    if (ms === undefined) ms = kind === "err" ? 9000 : 4000;
    if (ms) toastTimer = setTimeout(function () { toastBox.className = ""; }, ms);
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
    var m = current === null ? { name: "", rest: "", second: "", details: [], logo: null } : infoModel(current);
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
    if (DEALS && dsvg.childNodes.length) {                  // the deal pipeline's strip / bar, shading and counts go under the pink line
      var under = dsvg.cloneNode(true);
      Array.prototype.slice.call(under.childNodes).reverse().forEach(function (n) { copy.insertBefore(n, copy.firstChild); });
    }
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
    var r = current === null ? null : rows[current], who = r ? (r[0] || r[1] || "company") : "all companies";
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
    if (snapBusy) return;
    snapBusy = true;
    try {
      var asPng = canvasReadable();                // false = the browser would scramble a PNG
      var fileName = snapshotName(asPng ? "png" : "svg");
      var handle = null;
      // Ask WHERE to save first, while the click is still fresh: browsers only allow the
      // save window straight after a click. It opens in the Downloads folder (Chrome and Edge; Firefox has no such window and
      // saves to the folder set in its own download settings).
      if (window.showSaveFilePicker) {
        try {
          handle = await window.showSaveFilePicker({
            startIn: "downloads",
            suggestedName: fileName,
            types: [asPng ? { description: "PNG image", accept: { "image/png": [".png"] } }
                          : { description: "SVG image", accept: { "image/svg+xml": [".svg"] } }]
          });
        } catch (e) {
          if (e && e.name === "AbortError") { snapBusy = false; toast("Image export cancelled.", "info"); return; }   // Cancel was pressed
          handle = null;                                                    // any other problem: fall back to a normal download
        }
      }
      toast("Creating the picture ...", "info", 0);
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
        toast("Image saved: " + (handle && handle.name ? handle.name : fileName), "ok");
      } else {
        toast("Saved as an SVG picture (open it in a browser) because your browser's privacy protection blocks PNG " +
              "images. If Firefox asks about canvas data, choose Allow and export the image again, or use Chrome or Edge.", "ok", 20000);
      }
    } catch (e) {
      toast("Image export failed: " + (e && e.message ? e.message : e), "err");
    }
    snapBusy = false;
    refit();                                           // the window may have changed while the picture was made
  }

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
  /**
   * The summary boxes (the closed deal pipeline's "Deal Pipeline" box and a collapsed pipeline's box) are never thinner than 15 px, growing
   * upwards from their bottom edge. Only the drawing changes, never a number, and the ribbons still meet the box at its real size.
   */
  var FLOW_BOX_MIN_PX = 15;
  function tallClosedBoxes() {
    if (!DEALS) return;
    gd.querySelectorAll(".sankey-node").forEach(function (e) {
      var d = e.__data__, key = d && idxKey[d.index];
      var summary = key && ((DEALS.flowLevel !== null && DEALS.flowLevel !== undefined && key[1] === DEALS.flowLevel) ||
                            (LVL[key[1]] && LVL[key[1]].kind === "pipe" && !levelHidden(key[1])));
      if (!summary || e.style.display === "none") return;
      var rect = e.querySelector(".node-rect"), label = e.querySelector(".node-label");
      if (!rect) return;
      var cur = parseFloat(rect.getAttribute("height"));
      if (rect.dataset.tallH && Math.abs(cur - parseFloat(rect.dataset.tallH)) < 0.01) cur = parseFloat(rect.dataset.origH);
      var nh = Math.max(cur, FLOW_BOX_MIN_PX), grow = nh - cur;
      rect.dataset.origH = String(cur);
      rect.dataset.tallH = String(nh);
      rect.setAttribute("height", String(nh));
      rect.setAttribute("y", String(-grow));
      if (label && grow > 0 && label.getAttribute("transform") !== label.dataset.tallT) {      // Plotly puts the label back on every draw
        var m = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(label.getAttribute("transform") || "");
        if (m) {
          var t = "translate(" + m[1] + "," + (parseFloat(m[2]) - grow / 2) + ")";
          label.setAttribute("transform", t);
          label.dataset.tallT = t;
        }
      }
    });
  }

  function hideDummies() {
    gd.querySelectorAll(".sankey-node").forEach(function (e) {
      var d = e.__data__;
      if (!d) return;
      var c = nodeColumn(d.index);
      var lv = idxKey[d.index];
      e.style.display = DATA.dummyNodes.indexOf(d.index) !== -1 || (c !== undefined && !columnShown(c)) || nodeHidden(d.index) ||
                        (VAR.hideOther && lv && lv[1] === DATA.otherLevel) ? "none" : "";
    });
    tallClosedBoxes();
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
    var zt = document.getElementById("zvaltxt");
    if (!zt && zoomBtn.val) { zt = document.createElement("span"); zt.id = "zvaltxt"; zoomBtn.val.appendChild(zt); }     // never let a missing label stop the redraw
    if (zt) zt.textContent = Math.round(zoom * 100) + "%";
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
  var ICONS = {clear: "<svg class=\"bicon\" viewBox=\"0 0 16 16\" width=\"15\" height=\"15\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"8\" cy=\"8\" r=\"6.2\"/><path d=\"M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4\"/></svg>",
    random: "<svg class=\"bicon\" viewBox=\"0 0 16 16\" width=\"15\" height=\"15\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"2\" y=\"2\" width=\"12\" height=\"12\" rx=\"2.5\"/><circle cx=\"5.6\" cy=\"5.6\" r=\".7\" fill=\"currentColor\"/><circle cx=\"10.4\" cy=\"10.4\" r=\".7\" fill=\"currentColor\"/><circle cx=\"8\" cy=\"8\" r=\".7\" fill=\"currentColor\"/></svg>",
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
            self.refresh();                                 // the button's own text and highlight follow every change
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
      title: "Pick any company on the chart, chosen with equal chance, a quick way to see what a journey looks like" },
    { key: "ascension", text: "Random ascension", pool: [],
      title: "Pick a company that has moved up the funnel: it is in a higher stage now than the stage it started in" },
    { key: "qualified", text: "Random qualified lead", pool: [],
      title: "Pick a company that is in MQL or SQL now and was a Subscriber or Lead before" },
    { key: "success", text: "Random success", pool: [],
      title: "Pick a company that is now an Opportunity or Customer, started below MQL and passed through MQL or SQL" }
  ];
  var RKIND = {};
  RAND.forEach(function (k) { RKIND[k.key] = k; });
  rows.forEach(function (r, i) {
    if (!r[6]) RKIND.random.pool.push(i);        // a company that is not charted has no journey to show
    if (r[10] === 1) RKIND.success.pool.push(i);
    if (r[17] === 1) RKIND.qualified.pool.push(i);
    if (!r[6] && r[4]) {                       // ascension: the stage now ranks above the first stage it had
      var a = -1, b = -1;
      for (var c = 0; c < r[4].length; c++) if (r[4].charAt(c) !== "-") { if (a < 0) a = lvOf(r[4].charAt(c)); b = lvOf(r[4].charAt(c)); }
      if (a >= 0 && b !== DATA.otherLevel && rk(b) > rk(a)) RKIND.ascension.pool.push(i);
    }
  });
  if (DEALS) {
    // With deals in the page, say "Company" so the buttons cannot be mistaken for the deal one, and add Random Deal
    RKIND.random.text = "Random Company"; RKIND.ascension.text = "Random Company ascension";
    RKIND.qualified.text = "Random Company qualified lead"; RKIND.success.text = "Random Company success";
    var dealPool = [];
    DEALS.deals.forEach(function (d, n) { if (rows[d[DEAL_F.company]] && !rows[d[DEAL_F.company]][6]) dealPool.push(n); });
    RAND.splice(RAND.length - 1, 0, { key: "deal", text: "Random Deal", pool: dealPool, deal: true,
                title: "Pick a deal at random and show the journey of its Company (the deal pipeline opens for it)" });
  }
  // The button starts on Random success (falls back to Random when no company qualifies).
  function defaultRand() { return RKIND.success.pool.length ? RAND.indexOf(RKIND.success) : 0; }
  var randNow = defaultRand();   // the kind the button picks (a number in RAND)
  var lastPick = {};             // the last company picked for each kind, so the same one does not come twice in a row

  /** A whole number from 0 to n - 1, every value equally likely (the browser's secure random source, no modulo bias). */
  function randomBelow(n) {
    if (n <= 1) return 0;
    var cr = window.crypto, limit = Math.floor(4294967296 / n) * n, buf = new Uint32Array(1);
    if (!cr || !cr.getRandomValues) return Math.floor(Math.random() * n);
    do { cr.getRandomValues(buf); } while (buf[0] >= limit);
    return buf[0] % n;
  }

  /** Pick a company of the chosen kind at random and show it. */
  function rollRandom() {
    var kind = RAND[randNow], pool = kind.pool;
    if (!pool.length) return;
    var k = randomBelow(pool.length);
    if (pool.length > 1 && pool[k] === lastPick[kind.key]) k = (k + 1 + randomBelow(pool.length - 1)) % pool.length;   // never the same twice in a row
    lastPick[kind.key] = pool[k];
    var i = pool[k];
    if (kind.deal) i = DEALS.deals[i][DEAL_F.company];       // a deal was picked: show its company
    q.value = rows[i][0] || rows[i][1];
    matches = search(q.value).all;
    pendingFocus = true;                                      // zoom and scroll to the company's latest stage once the page is ready
    if (!choose(i)) { pendingFocus = false; focusSelected(); }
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

  // ==================================================================================================================
  // THE DEAL PIPELINE (only when a deals export was given: DATA.deal). The deal stages sit between Opportunity and Customer.
  // Two kinds of page exist (Python built both): the lifecycle page, where the deal pipeline is CLOSED (a 15 px strip under the
  // Customer boxes), and the page where it is OPEN (DATA.deal.open = 1: the deal stages are boxes of their own, every pipeline
  // on a shaded background). Opening or closing swaps to the other page (the selected company stays selected).
  // Inside an open page a single pipeline can be collapsed to a 15 px strip too, and "Gap between stages" spaces the stages;
  // both need the boxes laid out again, which reflow() does with the same arithmetic as Python's layout_for.
  // ==================================================================================================================
  if (!DEALS) { var hd = document.getElementById("helpdeals"); if (hd && hd.parentNode) hd.parentNode.removeChild(hd); }
  var LAY = DATA.lay, dealOpen = !!(DEALS && DEALS.open);
  var DEAL_STRIP = 15, GAP_ON_PX = 16, PIPE_GAP_PX = 30;    // a collapsed pipeline's height, the gap "Gap between stages" adds, the extra gap between pipelines
  var gapOn = carried && carried.gap !== undefined ? !!carried.gap : true;      // on at first
  var holdClosed = !!(carried && carried.userClosed);       // the deal pipeline was just closed by hand: the selected company must not open it again
  var savedCollapse = null;                                 // the collapsed pipelines before a company was selected (put back when it is cleared)
  var collapsedPipes = {};                                  // pipeline number -> true while collapsed (open page only)
  var autoOpened = !!(carried && carried.autoOpened);       // the page was opened by selecting a company (clearing it closes it again)
  var autoExpanded = {};                                    // pipelines opened because the selected company has a deal there
  var PIPE_LEVEL = [], STAGE_FORM = {};                     // pipeline -> its summary box level; deal stage level -> the summary box level of its pipeline
  var LVL = {}, PIPE_DEALS = [];                            // level id -> {pipe, kind, name, color}; pipeline -> number of deals
  var dealBase = (DATA.hubspotBase || "").replace("/record/0-2/", "/record/0-3/");
  if (DEALS) {
    DEALS.levels.forEach(function (l) { LVL[l.id] = l; });
    (DEALS.pipeLevels || []).forEach(function (id, p) {         // the open page's summary box of every pipeline (its collapsed form)
      PIPE_LEVEL[p] = id;
      LVL[id] = { id: id, pipe: p, kind: "pipe", name: DEALS.pipes[p].name, color: DEALS.pipes[p].color };
    });
    DEALS.levels.forEach(function (l) { if (PIPE_LEVEL[l.pipe] !== undefined) STAGE_FORM[l.id] = PIPE_LEVEL[l.pipe]; });
    DEALS.pipes.forEach(function () { PIPE_DEALS.push(0); });
    DEALS.deals.forEach(function (d) { if (d[DEAL_F.pipe] >= 0) PIPE_DEALS[d[DEAL_F.pipe]]++; });
    // Every pipeline starts collapsed (one summary box each, the ribbons run through it); a list carried over from the other
    // page, or the pipelines of a selected company, say which ones are open.
    if (Array.isArray(carried && carried.collapsed)) carried.collapsed.forEach(function (p) { collapsedPipes[p] = true; });
    else if (dealOpen) DEALS.pipes.forEach(function (p, n) { collapsedPipes[n] = true; });
    if (carried && carried.keepPipes && dealOpen) {
      DEALS.pipes.forEach(function (p, n) { collapsedPipes[n] = carried.keepPipes.indexOf(n) === -1; });
    }
  }
  var curValues = null, curKy = null;                       // the ribbon widths and scale the chart is drawn with now
  (function () {
    var m = DATA.scale === "fit" ? DATA.fit.base : DATA.scale;
    if (DATA.scales[m]) { curValues = DATA.scales[m].values; curKy = DATA.scales[m].ky; }
  })();
  var lastLay = null;                                       // the layout last worked out: {pH, hS, slots: [{key, pipe, top, bottom}]}

  /** Is every pipeline collapsed (the way the open page starts)? */
  function allCollapsed() { return !DEALS || DEALS.pipes.every(function (p, n) { return !!collapsedPipes[n]; }); }
  /** Collapse every pipeline. */
  function collapseAll() { collapsedPipes = {}; if (DEALS) DEALS.pipes.forEach(function (p, n) { collapsedPipes[n] = true; }); }
  /** Does the page need its own layout (instead of the ready-made one from Python)? The open page always does: it keeps one form of every pipeline. */
  function needReflow() { return gapOn || dealOpen; }
  /** Is a box of the form the pipeline is NOT in (a stage of a collapsed pipeline, or the summary box of an open one)? */
  function levelHidden(l) {
    var v = LVL[l];
    if (!dealOpen || !v) return false;
    return v.kind === "pipe" ? !collapsedPipes[v.pipe] : !!collapsedPipes[v.pipe];
  }
  function nodeHidden(i) {
    if (!dealOpen || !LAY) return false;
    var l = LAY.nodeLevel[i];
    return l >= 0 && levelHidden(l);
  }
  /** The box level a company's stage is drawn in now: a stage of a collapsed pipeline is drawn as the pipeline's summary box. */
  function effLv(l) {
    var sm = STAGE_FORM[l];
    return sm !== undefined && dealOpen && collapsedPipes[LVL[l].pipe] ? sm : l;
  }

  /**
   * Lay the boxes out again: the arithmetic of layout_for in sankey.py, plus the gap between stages and collapsed pipelines.
   * @param {number[]} values The ribbon widths of the scale (core ribbons, the helper ribbon, the thin ones).
   * @param {number} ky Pixels per unit of width (the scale's own value).
   * @return {Object} {values, nodeY, domainTop, height, pH, hS, slots}
   */
  function reflow(values, ky) {
    var L = LAY, n = L.nodeLevel.length, nCore = L.nLink0, gap = gapOn ? GAP_ON_PX : L.gap, j, x;
    var core = values.slice(0, nCore);
    for (j = 0; j < nCore; j++) if (nodeHidden(L.src[j]) || nodeHidden(L.dst[j])) core[j] = 1e-4;
    var inflow = [], outflow = [], val = [];
    for (x = 0; x < n; x++) { inflow.push(0); outflow.push(0); }
    for (j = 0; j < nCore; j++) { outflow[L.src[j]] += core[j]; inflow[L.dst[j]] += core[j]; }
    for (x = 0; x < n; x++) val.push(Math.max(inflow[x], outflow[x]));
    // band heights: the tallest box of each stage (deal stages never thinner than minBand); a collapsed pipeline is one strip
    var bandH = {}, present = {};
    for (x = 0; x < L.nReal; x++) {
      var lv = L.nodeLevel[x];
      if (lv < 0 || nodeHidden(x)) continue;
      present[lv] = true;
      bandH[lv] = Math.max(bandH[lv] || 0, val[x] * ky);
    }
    if (L.minBand) for (var b in bandH) if (+b >= L.minBand[0]) bandH[b] = Math.max(bandH[b], L.minBand[1]);
    var order = Object.keys(present).map(Number).sort(function (a, c) { return rk(c) - rk(a); });
    var slots = [], slotOf = {}, cursor = L.edgePad + (L.stripTop ? L.stripPx : 0), prevGrp = null;
    order.forEach(function (lv) {
      var grp = LVL[lv] ? "p" + LVL[lv].pipe : "l", h = bandH[lv] || 0;
      if (gapOn && prevGrp !== null && grp !== prevGrp && (grp !== "l" || prevGrp !== "l")) cursor += PIPE_GAP_PX;     // more room between pipelines
      prevGrp = grp;
      var slot = { key: "l" + lv, pipe: -1, level: lv, top: cursor, bottom: cursor + h };
      slots.push(slot);
      slotOf[lv] = slot;
      cursor += h + gap;
      if (L.stripBelow !== null && L.stripBelow !== undefined && lv === L.stripBelow) cursor += L.stripPx;
    });
    var hS = cursor - gap + L.edgePad;
    var colS = {}, colN = {};
    for (x = 0; x < L.nReal; x++) { colS[L.nodeCol[x]] = (colS[L.nodeCol[x]] || 0) + val[x]; colN[L.nodeCol[x]] = (colN[L.nodeCol[x]] || 0) + 1; }
    var need = 0;
    for (var c in colN) need = Math.max(need, ky * colS[c] + L.pad * colN[c]);
    hS = Math.max(hS, need + 1);
    var D = 0;
    if (L.useDummy) D = Math.max(0, Math.min((hS - L.pad * colN[0]) / ky - colS[0], hS / ky));
    var pH = Math.ceil(hS + L.hdrGap), center = [];
    for (x = 0; x < L.nReal; x++) {
      var l2 = L.nodeLevel[x];
      if (l2 < 0) { center.push(hS / 2); continue; }
      var sl = slotOf[l2];
      center.push(!sl ? hS / 2 : sl.bottom - val[x] * ky / 2);
    }
    if (L.pre >= 0) {
      var wsum = 0, csum = 0;
      for (j = 0; j < nCore; j++) {
        if (L.src[j] === L.pre && L.nodeLevel[L.dst[j]] >= 0) {
          var s2 = slotOf[L.nodeLevel[L.dst[j]]];
          if (!s2) continue;
          wsum += core[j]; csum += core[j] * (s2.top + s2.bottom) / 2;
        }
      }
      if (wsum) center[L.pre] = csum / wsum;
    }
    var nodeY = center.map(function (c2) { return Math.min(Math.max(c2 / hS, 0.001), 0.999); });
    for (x = L.nReal; x < n; x++) nodeY.push(0.5);
    var out = core.slice();
    if (L.useDummy) { out.push(D); for (j = 0; j < L.nThin; j++) out.push(1e-4); }
    return { ky: ky, base: values, values: out, nodeY: nodeY, domainTop: hS / pH, height: pH + L.marginT + L.marginB, pH: pH, hS: hS, slots: slots };
  }

  /** The layout for a ribbon scale in the state the page is in (gap, collapsed pipelines), or null to use Python's ready-made one. */
  function ownPack(mode) {
    if (!LAY) return null;
    var F = DATA.fit, base = mode === "fit" ? DATA.scales[F.base] : DATA.scales[mode];
    if (!base) return null;
    if (mode !== "fit") return reflow(base.values, base.ky);
    // Fit: the largest scale whose chart is not taller than the window (the chart height only grows with the scale)
    var avail = scroller.clientHeight / zoom, lo = 0.02, hi = 4000, best = null, t, r;
    for (t = 0; t < 30; t++) {
      var mid = Math.sqrt(lo * hi);
      r = reflow(base.values, mid);
      if (r.height <= avail) { lo = mid; best = r; } else hi = mid;
    }
    return best || reflow(base.values, lo);
  }

  /** The box colors and texts when some boxes are not shown (a hidden month, Hide Other, a collapsed pipeline). */
  function nodeStyle() {
    captureNodes();
    var nc = nodeColor0.slice(), nl = nodeLabel0.slice();
    for (var i = 0; i < nc.length; i++) {
      var col = nodeColumn(i), lv = idxKey[i];
      if (col === undefined) continue;
      if (!columnShown(col) || (VAR.hideOther && lv && lv[1] === DATA.otherLevel) || nodeHidden(i)) { nc[i] = "rgba(0,0,0,0)"; nl[i] = ""; }
    }
    return { "node.color": [nc], "node.label": [nl] };
  }

  /** Draw the chart again after the gap or a pipeline changed. */
  function relayoutDeals() {
    var done = setScale(scaleNow);
    return done;
  }

  // --- the overlay: the closed strip, the bar of the open deal pipeline, the shaded pipelines ---------------------------------
  var dsvg = mk("svg", { id: "dov" });
  dsvg.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;overflow:visible";
  svg.parentNode.insertBefore(dsvg, svg);

  /** Make a text element (SVG). */
  function stext(x, y, text, attrs) {
    var t = mk("text", attrs || {});
    t.setAttribute("font-family", "Arial, sans-serif");
    t.setAttribute("x", x); t.setAttribute("y", y);
    t.textContent = text;
    return t;
  }

  /** The pixel rows of the sankey inside the chart (from the layout last worked out). */
  function sankeyTop() { return LAY.marginT + (lastLay.pH - lastLay.hS); }

  /**
   * Draw the deal pipeline's furniture over the chart: in the closed page the 15 px strip with its open arrow and the deal counts; in
   * the open page the bar with its close arrow, the deal counts, and for every pipeline its shading, name and arrow.
   */
  function drawDeals() {
    dsvg.innerHTML = "";
    if (!DEALS || !LAY || !gd._fullLayout) return;
    var W = wrap.offsetWidth, H = wrap.offsetHeight, size = gd._fullLayout._size;
    dsvg.setAttribute("width", W); dsvg.setAttribute("height", H);
    lastLay = reflow(curValues, curKy);
    var top = sankeyTop(), sl, colC = {}, boxes = nodeBoxes();
    for (var idx in boxes) { var kl = idxKey[idx]; if (kl) colC[kl[0]] = (boxes[idx].l + boxes[idx].r) / 2; }
    var strokeCol = dark ? "#8fd6d2" : "#0f766e", txt = dark ? "#d6dce6" : "#12313a";
    var x0 = 4, x1 = W - 4, k, i2, sx = scroller.scrollLeft / zoom;      // sx: the buttons and names stay at the left edge of what is seen
    // where the strip / bar goes: right under the Customer band
    var custSlot = null;
    lastLay.slots.forEach(function (s) { if (s.level === LAY.stripBelow) custSlot = s; });
    if (!custSlot && !LAY.stripTop) return;
    var by = (custSlot ? top + custSlot.bottom + (gapOn ? GAP_ON_PX : LAY.gap) : top) + 16, bw = 0;     // no Customer band: the strip sits at the top      // 16 px of room between Customer and the bar
    for (var bi in boxes) { if (idxKey[bi]) { bw = boxes[bi].r - boxes[bi].l; break; } }
    function counts(y, lines) {
      for (k = 0; k < MONTHS.length; k++) {
        if (colC[k] === undefined || !columnShown(k + colOffset)) continue;
        var c = DEALS.counts[k], parts = ["+" + c[0].toLocaleString("en-US") + " new deals", c[1].toLocaleString("en-US") + " carried over",
                                          c[2].toLocaleString("en-US") + " total deals"];
        if (lines === 1) {
          dsvg.appendChild(stext(colC[k], y, "+" + c[0] + " new, " + c[1] + " carried, " + c[2] + " total deals",
                                 { "text-anchor": "middle", "font-size": 9, fill: txt }));
        } else {
          parts.forEach(function (p, n) { dsvg.appendChild(stext(colC[k], y + n * 12, p, { "text-anchor": "middle", "font-size": 10.5, fill: txt })); });
        }
      }
    }
    if (!dealOpen) return;                          // closed: the deals are the "Deal Pipeline" boxes themselves (the button is in the toolbar)
    counts(by + 12, 3);
    // the shaded background of every pipeline: from its highest band to its lowest
    DEALS.pipes.forEach(function (pp, p) {
      var t = Infinity, b = -Infinity;
      lastLay.slots.forEach(function (s) {
        if (s.level >= 0 && LVL[s.level] && LVL[s.level].pipe === p) { t = Math.min(t, s.top); b = Math.max(b, s.bottom); }
      });
      if (!isFinite(t)) return;
      var col = pp.color, y0 = top + t - 2, hh = b - t + 4;
      dsvg.appendChild(mk("rect", { x: 2, y: y0, width: W - 4, height: hh, rx: 4, fill: col, "fill-opacity": dark ? 0.16 : 0.09,
                                    stroke: col, "stroke-opacity": 0.5, "stroke-width": 1 }));
      var open = !collapsedPipes[p], g = mk("g", { style: "pointer-events:auto;cursor:pointer" });
      var words = pp.name.split(" "), lines = [], cur = "";
      if (open) {
        words.forEach(function (w) { if ((cur + " " + w).trim().length > 17 && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); });
        lines.push(cur);
      } else {
        lines.push(pp.name.length > 18 ? pp.name.slice(0, 17) + "..." : pp.name);       // a collapsed pipeline is only 15 px high: one short line
      }
      g.appendChild(mk("rect", { x: 5 + sx, y: y0 + 2, width: 118, height: Math.min(hh - 4, open ? 16 + 12 * lines.length : 18), rx: 3, fill: dark ? "#10161c" : "#ffffff",
                                 "fill-opacity": 0.9, stroke: col, "stroke-width": 1 }));
      g.appendChild(stext(10 + sx, y0 + 14, (open ? "▾ " : "▸ ") + lines[0], { "font-size": 10.5, "font-weight": "bold", fill: col }));
      for (i2 = 1; i2 < lines.length; i2++) g.appendChild(stext(10 + sx, y0 + 14 + 12 * i2, lines[i2], { "font-size": 10.5, "font-weight": "bold", fill: col }));
      if (!open) {
        g.appendChild(stext(130 + sx, y0 + 12, PIPE_DEALS[p].toLocaleString("en-US") + " deals in " + (DEALS.pipes[p].ids.length) + " stages. Click the name to open the stages.", { "font-size": 10, fill: txt }));
      }
      var tt2 = mk("title", {}); tt2.textContent = (open ? "Collapse " : "Open ") + "the deal pipeline " + pp.name; g.appendChild(tt2);
      g.addEventListener("click", function (ev) { ev.stopPropagation(); togglePipe(p); });
      dsvg.appendChild(g);
    });
  }

  var dealFrame = 0;
  scroller.addEventListener("scroll", function () {
    if (!DEALS || dealFrame) return;
    dealFrame = requestAnimationFrame(function () { dealFrame = 0; drawDeals(); });
  });

  /** Open or close the whole deal pipeline (swaps to the other page). */
  function openDealFlow(on, extra) {
    if (!!on === dealOpen) return;
    switchVersion({ dealsOpen: on ? 1 : 0 }, undefined, extra || { autoOpened: false, userClosed: !on });
  }

  /** The button (on the chart and beside Minimize details): open the deal pipeline, or close it; a selected company keeps its own pipelines. */
  function toggleDealFlow() {
    if (dealOpen) { openDealFlow(false, { autoOpened: false, userClosed: true }); return; }
    var mine = current !== null && !rows[current][6] && companyDeals(current).length ? companyPipes(current) : null;
    openDealFlow(true, { autoOpened: false, keepPipes: mine });
  }

  /** Collapse or open one pipeline (open page only). */
  function togglePipe(p) {
    collapsedPipes[p] = !collapsedPipes[p];
    delete autoExpanded[p];
    relayoutDeals();
    hideMenu.refresh();
  }

  /** The pipelines the deals of a company are in (pipeline numbers). */
  function companyPipes(i) {
    var out = [];
    (rows[i][18] || []).forEach(function (n) {
      var p = DEALS.deals[n][DEAL_F.pipe];
      if (p >= 0 && out.indexOf(p) === -1) out.push(p);
    });
    return out;
  }

  /** The deal the pink line follows in the last month (the first deal, unless it closed lost: then the one furthest up, else the first). */
  function pinkDeal(i) {
    var ns = companyDeals(i), K = MONTHS.length - 1;
    if (!ns.length) return -1;
    var here = ns.filter(function (n) { return DEALS.deals[n][DEAL_F.pos][K] >= 0; });
    if (!here.length) here = ns;
    var kindAt = function (n) { var l = LVL[DEALS.deals[n][DEAL_F.pos][K]]; return l ? l.kind : "open"; };
    if (kindAt(here[0]) !== "lost") return here[0];
    var best = -1;
    here.forEach(function (n) {
      if (kindAt(n) === "open" && (best < 0 || rk(DEALS.deals[n][DEAL_F.pos][K]) > rk(DEALS.deals[best][DEAL_F.pos][K]))) best = n;
    });
    return best >= 0 ? best : here[0];
  }

  /** The numbers (in DEALS.deals) of a company's deals, oldest first. */
  function companyDeals(i) { return DEALS ? (rows[i][18] || []) : []; }

  /** A company was selected: open the deal pipeline (closed page) or open just its pipelines (open page). */
  function dealSelect(i) {
    if (!DEALS) return false;
    if (rows[i][6] || !companyDeals(i).length) {             // no deal, no deal stage: the deal pipeline closes
      if (!dealOpen) return false;
      current = i;
      switchVersion({ dealsOpen: 0 }, undefined, { autoOpened: false, userClosed: true });
      return true;
    }
    if (!dealOpen) {
      if (holdClosed || !openTwinExists()) return false;     // it was just closed by hand, or this combination has no open version: stay closed
      current = i;
      autoOpened = true;
      switchVersion({ dealsOpen: 1 }, undefined, { autoOpened: true, keepPipes: companyPipes(i) });
      return true;
    }
    // open: only the pipelines the company's deals passed through stay open
    var pipes = companyPipes(i), changed = false;
    if (savedCollapse === null) savedCollapse = JSON.parse(JSON.stringify(collapsedPipes));
    DEALS.pipes.forEach(function (pp, p) {
      var want = pipes.indexOf(p) === -1;
      if (!!collapsedPipes[p] !== want) { collapsedPipes[p] = want; changed = true; }
    });
    autoExpanded = {};
    if (changed) relayoutDeals();
    return false;
  }

  /** The selection was cleared: close what the selection opened. */
  function dealClear() {
    if (!DEALS) return;
    if (dealOpen && autoOpened) { autoOpened = false; switchVersion({ dealsOpen: 0 }, undefined, { autoOpened: false, noSelect: true }); return; }
    var changed = false;
    for (var p in autoExpanded) { collapsedPipes[p] = true; changed = true; }
    autoExpanded = {};
    if (savedCollapse !== null) { collapsedPipes = savedCollapse; savedCollapse = null; changed = true; }
    if (changed) { relayoutDeals(); hideMenu.refresh(); }
  }

  // --- the links: every link opens in a background tab, so this page stays in front ---------------------------------------
  /**
   * Open a web address in a tab behind this one (a ctrl+click on a link, which the browser opens in the background).
   * @param {string} url The address.
   */
  function openBackground(url) {
    var a = document.createElement("a");
    a.href = url; a.rel = "noopener noreferrer"; a.target = "_blank";
    var ev = new MouseEvent("click", { bubbles: false, cancelable: true, view: window, ctrlKey: true, metaKey: true });
    ev.__bg = true;
    var ok = a.dispatchEvent(ev);
    if (ok === false) return;
    try { var w = window.open(url, "_blank", "noopener"); if (w) w.blur(); window.focus(); } catch (e) { /* the browser said no */ }
  }
  document.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest("a[target='_blank']") : null;
    if (!a || ev.__bg || !/^https?:/i.test(a.href)) return;
    ev.preventDefault();
    openBackground(a.href);
  }, true);

  /** Make a link element (HubSpot or the web): it opens behind this page. */
  function mkLink(text, href, title, cls) {
    var a = el("a", cls || "", text);
    a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer";
    if (title) a.title = title;
    return a;
  }

  /** The text of the "Lead status" and "# Deals" company details of a row ("" when unknown). */
  function detailText(r, label) {
    var f = DATA.detailLabels.indexOf(label), d = r[12];
    if (f < 0 || !d) return "";
    for (var k = 0; k + 1 < d.length; k += 2) if (d[k] === f) { var v = d[k + 1]; return typeof v === "number" ? DATA.strs[v] : v; }
    return "";
  }

  /** One line about a deal for the company panel and the lists. */
  function dealSummary(n) {
    var d = DEALS.deals[n], lv = LVL[d[DEAL_F.stage]];
    var bits = [DEALS.pipes[d[DEAL_F.pipe]] ? DEALS.pipes[d[DEAL_F.pipe]].name : "No pipeline", lv ? lv.name : "?"];
    if (d[DEAL_F.amount]) bits.push("Amount " + d[DEAL_F.amount]);
    if (d[DEAL_F.owner]) bits.push(d[DEAL_F.owner]);
    bits.push("created " + dayText(d[DEAL_F.created]));
    if (d[DEAL_F.closed] >= 0) bits.push((d[DEAL_F.kind] === "won" ? "closed won " : "closed lost ") + dayText(d[DEAL_F.closed]));
    if (d[DEAL_F.quiet]) bits.push("no sales activity, next step or future date");
    return bits.join(" | ");
  }

  /** The teal dot: a deal that is open and has no sales activity, no next step and no future date. */
  function quietDot() {
    var s = el("span", "tealdot", "•");
    s.title = "This deal has no sales activity, no next step and no future date";
    return s;
  }

  // --- the popup's two lists: companies (Logos) and deals --------------------------------------------------------------------
  var kindBox = document.getElementById("mkind"), kindCo = null, kindDeal = null;
  var dealView = false, dealStageKl = null, dealGroups = { now: [], ever: [], fresh: [] };
  var dealHi = true, dealLo = true, dealChecks = document.getElementById("mdealchecks"), dealBoxes = {};
  if (DEALS && dealChecks) {                                 // Now Higher / Now Lower for the Deal list: deals now above or below this stage
    [["hi", "Now Higher", "Keep deals whose current stage is higher than the stage you clicked"],
     ["lo", "Now Lower", "Keep deals whose current stage is lower than the stage you clicked"]].forEach(function (g) {
      var lab = el("label", "nowbox"), box = document.createElement("input");
      box.type = "checkbox"; box.checked = true;
      box.addEventListener("change", function () { if (g[0] === "hi") dealHi = box.checked; else dealLo = box.checked; renderModal(); });
      lab.appendChild(box); lab.appendChild(document.createTextNode(" " + g[1])); lab.title = g[2];
      dealChecks.appendChild(lab);
      dealBoxes[g[0]] = box;
    });
  }

  /** Show the Company list's boxes (Now ..., Select All / None) or the Deal list's two boxes in the "Show only" row. */
  function showChecksFor(deals) {
    document.getElementById("mchecks").style.display = deals ? "none" : "";
    document.getElementById("mall").style.display = deals ? "none" : "";
    document.getElementById("mnone").style.display = deals ? "none" : "";
    if (dealChecks) dealChecks.style.display = deals ? "contents" : "none";
  }
  if (DEALS && kindBox) {
    kindCo = el("button", "mmode on", "Company list");
    kindDeal = el("button", "mmode", "Deal list");
    kindCo.title = "List the companies that have a deal in this stage (the Logos number)";
    kindDeal.title = "List the deals in this stage (the Deals number)";
    kindBox.appendChild(kindCo); kindBox.appendChild(kindDeal);
    kindCo.addEventListener("click", function () { setDealView(false); });
    kindDeal.addEventListener("click", function () { setDealView(true); });
  }

  /** Is level lv a deal stage? */
  function isDealLevel(lv) { return !!LVL[lv]; }
  var popKl = null;                                          // [month column, level] of the open stage popup (null for other popups)

  /** Reset (or set up) the popup's Company list / Deal list switch for the popup that is about to open. */
  function prepareKind(kl) {
    popKl = kl;
    if (!DEALS || !kindBox) return;
    var isD = !!kl && isDealLevel(kl[1]);
    kindBox.style.display = isD ? "flex" : "none";
    dealStageKl = isD ? kl : null;
    dealView = false;
    kindCo.className = "mmode on"; kindDeal.className = "mmode";
    document.getElementById("mshow").style.display = "";
    showChecksFor(false);
    dealHi = dealLo = true;
    if (dealBoxes.hi) { dealBoxes.hi.checked = true; dealBoxes.lo.checked = true; }
    mshort.style.display = "";
    mfilter.placeholder = "Filter these companies by name or domain";
    sortBtns.high.title = "By the highest stage the company has reached by the end of this month";
    sortBtns.name.title = "Alphabetically company name";
    sortBtns.created.title = "By the date the company was created";
    sortBtns.entered.title = "By the date the company entered this stage";
  }

  /** Does company i have a deal in this stage box (month, level) that is open with nothing planned? */
  function quietIn(i, kl) {
    if (!DEALS || !isDealLevel(kl[1])) return false;
    return companyDeals(i).some(function (n) {
      var d = DEALS.deals[n];
      return d[DEAL_F.pos][kl[0]] === kl[1] && d[DEAL_F.quiet] && d[DEAL_F.kind] === "open";
    });
  }

  /** Switch the open popup between its company list and its deal list. */
  function setDealView(on) {
    dealView = on;
    kindCo.className = "mmode" + (on ? "" : " on");
    kindDeal.className = "mmode" + (on ? " on" : "");
    showChecksFor(on);
    sortBtns.high.title = on ? "By the highest stage the deal has reached by the end of this month" : "By the highest stage the company has reached by the end of this month";
    mshort.style.display = on ? "none" : "";
    mfilter.placeholder = on ? "Filter these deals by deal name, company or owner" : "Filter these companies by name or domain";
    if (on && popMode === "short") popMode = "now";
    sortBtns.name.title = on ? "Alphabetically by deal name" : "Alphabetically company name";
    sortBtns.created.title = on ? "By the date the deal was created" : "By the date the company was created";
    sortBtns.entered.title = on ? "By the date the deal entered this stage" : "By the date the company entered this stage";
    if (on) {
      var kl = dealStageKl, lv = kl[1], monthEnd = DATA.monthEndDays[kl[0]];
      dealGroups = { now: [], ever: [], fresh: [] };
      var monthStart = DATA.monthStartDays[kl[0]];
      DEALS.deals.forEach(function (d, n) {
        if (d[DEAL_F.pos][kl[0]] === lv) dealGroups.now.push(n);
        var e = d[DEAL_F.entries], isNew = false, was = false;
        for (var p = 0; p + 1 < e.length; p += 2) {
          if (e[p] !== lv || e[p + 1] > monthEnd) continue;
          was = true;
          if (e[p + 1] >= monthStart) isNew = true;
        }
        if (was) dealGroups.ever.push(n);
        if (isNew) dealGroups.fresh.push(n);
      });
      mnow.textContent = "In the stage at month end (" + dealGroups.now.length.toLocaleString() + " deals)";
      mever.textContent = "Ever been in the stage (" + dealGroups.ever.length.toLocaleString() + " deals)";
      mnew.textContent = "New this month (" + dealGroups.fresh.length.toLocaleString() + " deals)";
    } else {
      mnow.textContent = "In the stage at month end (" + membersNow.length.toLocaleString() + ")";
      mever.textContent = "Ever been in the stage (" + membersEver.length.toLocaleString() + ")";
      mnew.textContent = "New this month (" + membersNew.length.toLocaleString() + ")";
    }
    setMode(popMode);
  }

  /** The day deal n entered level lv (its first entry), or 0. */
  function dealEntered(n, lv) {
    var e = DEALS.deals[n][DEAL_F.entries];
    for (var p = 0; p + 1 < e.length; p += 2) if (e[p] === lv) return e[p + 1];
    return 0;
  }

  /** The deals the popup lists right now (group, Now Higher/Lower and filter applied, already sorted): {list, shown, lv}. */
  function dealShown() {
    var list = popMode === "ever" ? dealGroups.ever : popMode === "new" ? dealGroups.fresh : dealGroups.now, t = mfilter.value.trim().toLowerCase(), lv = dealStageKl[1];
    var rkHere = rk(lv), monthEndD = DATA.monthEndDays[dealStageKl[0]];
    // the highest stage the deal had reached by the end of the month shown
    var highOf = function (n) {
      var e = DEALS.deals[n][DEAL_F.entries], top = rkHere;
      for (var p = 0; p + 1 < e.length; p += 2) if (e[p + 1] <= monthEndD && rk(e[p]) > top) top = rk(e[p]);
      return top;
    };
    var nameOf = function (n) { return DEALS.deals[n][DEAL_F.name].toLowerCase(); };
    var coOf = function (n) { var c = DEALS.deals[n][DEAL_F.company]; return rows[c] ? (rows[c][0] || rows[c][1]).toLowerCase() : ""; };
    var shown = list.filter(function (n) {
      var d = DEALS.deals[n], now = rk(d[DEAL_F.stage]);
      if ((now > rkHere && !dealHi) || (now < rkHere && !dealLo)) return false;     // Now Higher / Now Lower
      return !t || nameOf(n).indexOf(t) !== -1 || coOf(n).indexOf(t) !== -1 || String(d[DEAL_F.owner]).toLowerCase().indexOf(t) !== -1;
    });
    var key = sortBy, up = sortAsc;
    shown.sort(function (a, b) {
      var c = 0;
      if (key === "created") c = DEALS.deals[a][DEAL_F.created] - DEALS.deals[b][DEAL_F.created];
      else if (key === "entered") c = dealEntered(a, lv) - dealEntered(b, lv);
      else if (key === "high") c = highOf(a) - highOf(b);
      else c = nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0;
      return c ? (up ? c : -c) : a - b;
    });
    return { list: list, shown: shown, lv: lv };
  }

  /** The facts after a deal's name, one text per fact (the popup joins them with " | "). */
  function dealParts(n, lv) {
    var d = DEALS.deals[n], r = rows[d[DEAL_F.company]], ent = dealEntered(n, lv), parts = [dealSummary(n)];
    if (ent) parts.push("entered this stage " + dayText(ent));
    return parts;
  }

  /** Redraw the popup list as a list of deals. */
  function renderDeals() {
    var ds = dealShown(), list = ds.list, shown = ds.shown, lv = ds.lv;
    mlist.innerHTML = "";
    shown.slice(0, SHOW_MAX).forEach(function (n) {
      var d = DEALS.deals[n], row = el("div", "mrow"), c = d[DEAL_F.company], r = rows[c];
      var nm = d[DEAL_F.name] || "(no name)";
      row.appendChild(dealBase && d[DEAL_F.id] ? mkLink(nm, dealBase + encodeURIComponent(d[DEAL_F.id]), "Open this deal in HubSpot", "dealname") : el("b", "", nm));
      var ent = dealEntered(n, lv), fresh = ent >= DATA.monthStartDays[dealStageKl[0]] && ent <= DATA.monthEndDays[dealStageKl[0]];
      if (fresh) row.appendChild(el("span", "new", "*"));
      if (d[DEAL_F.quiet] && d[DEAL_F.kind] === "open") row.appendChild(quietDot());
      var sub = el("span", "sub", "   Company: ");
      if (r && coUrl(r)) sub.appendChild(mkLink(r[0] || r[1] || "(no name)", coUrl(r), "Open this company in HubSpot", "coname"));
      else sub.appendChild(document.createTextNode(r ? (r[0] || r[1] || "(no name)") : "?"));
      sub.appendChild(document.createTextNode("   |   " + dealParts(n, lv).join("   |   ")));
      row.appendChild(sub);
      row.addEventListener("click", function (ev) {
        if (ev.target.closest && ev.target.closest("a")) return;
        if (!r) return;
        leaveForCompany();
        q.value = r[0] || r[1]; matches = search(q.value).all; choose(c);
      });
      mlist.appendChild(row);
    });
    mcount.textContent = shown.length.toLocaleString() + " of " + list.length.toLocaleString() + " deals" +
      (shown.length > SHOW_MAX ? " (showing the first " + SHOW_MAX + ", type to narrow)" : "") +
      (popMode === "ever" ? ", including ones that have since moved on" : "") +
      (popMode === "new" ? ", entered this stage during this month (some may have moved on)" : "") + ". Click a deal row to see its Company's journey.";
    mcount.appendChild(document.createTextNode("  "));
    mcount.appendChild(el("span", "new", "*"));
    mcount.appendChild(document.createTextNode(" = entered this stage during this month.  "));
    mcount.appendChild(quietDot());
    mcount.appendChild(document.createTextNode(" = open deal with no sales activity, next step or future date."));
  }

  // the deal pipeline button in the toolbar, beside Show/Hide: Open deal pipeline, or Close deal pipeline while it is open
  (function () {
    var b = document.getElementById("dealbtn");
    if (!b) return;
    if (!DEALS) { b.parentNode.removeChild(b); return; }
    b.hidden = false;
    b.textContent = dealOpen ? "\u25B2 Close deal pipeline" : "\u25BC Open deal pipeline";
    b.title = dealOpen ? "Close the deal pipeline: all deals fold into one Deal Pipeline box"
                       : "Open the deal pipeline: one box per deal pipeline, each can be opened into its stages";
    b.addEventListener("click", toggleDealFlow);
  })();

  // the Show/Hide items of the deal pipeline
  var DEAL_MENU_ITEMS = function () {
    if (!DEALS) return [];
    var items = [{ sep: true }];
    items.push({ text: "Deal Pipeline: " + (dealOpen ? "open" : "closed"), checked: dealOpen, keepOpen: false,
                 title: dealOpen ? "Close the deal pipeline: all deals fold into one Deal Pipeline box" : "Open the deal pipeline: one box per deal pipeline, each can be opened into its stages",
                 run: function () { openDealFlow(!dealOpen); } });
    DEALS.pipes.forEach(function (p, n) {
      items.push({ text: "Deal pipeline: " + p.name, checked: dealOpen && !collapsedPipes[n], disabled: !dealOpen,
                   title: dealOpen ? "Open this pipeline into its stages, or collapse it into one box" : "Open the deal pipeline first", keepOpen: true,
                   run: function () { togglePipe(n); } });
    });
    return items;
  };

  // A test page may ask for a peek inside (it sets window.__funnelTest before the page opens); nothing else uses this.
  if (typeof window.__funnelTest === "function") {
    window.__funnelTest({ reflow: reflow, choose: choose, clearAll: clearAll, togglePipe: togglePipe, openStage: openStage, rows: rows,
                          setGap: function (on) { gapOn = on; return relayoutDeals(); }, state: function () { return { scaleNow: scaleNow, dealOpen: dealOpen, collapsed: collapsedPipes, curKy: curKy }; },
                          curValues: function () { return curValues; }, gd: gd, boxes: nodeBoxes, drawDeals: drawDeals, setDealView: setDealView, pinkDeal: pinkDeal });
  }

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
  var nodeStyleDirty = false;
  function fitPack() {
    var F = DATA.fit, base = DATA.scales && F && DATA.scales[F.base];
    if (!base || !F.packs || !F.packs.length) return null;
    var avail = scroller.clientHeight / zoom, pick = F.packs[0];
    F.packs.forEach(function (p) { if (p.height <= avail) pick = p; });
    var values = base.values.slice();
    if (F.dIndex >= 0) values[F.dIndex] = pick.D;     // only the helper ribbon's width differs from the base scale
    return { values: values, nodeY: pick.nodeY, domainTop: pick.domainTop, height: pick.height, ky: pick.ky };
  }

  /**
   * Draw the chart with another ribbon width scale. Only the drawing changes: the counts do not.
   * @param {string} mode "log", "ln", "cbrt", "sqrt", "none" or "fit".
   */
  function setScale(mode) {
    var own = needReflow() ? ownPack(mode) : null;           // gap between stages or a collapsed pipeline: laid out here
    var pk = own || (mode === "fit" ? fitPack() : DATA.scales && DATA.scales[mode]);
    if (!pk) return;
    scaleNow = mode;
    if (own) { curValues = own.base; curKy = own.ky; }
    else if (mode === "fit") { curValues = DATA.scales[DATA.fit.base].values; curKy = pk.ky; }
    else { curValues = pk.values; curKy = pk.ky; }
    scaleMenu.refresh();
    plotBox.style.height = pk.height + "px";
    // The page redraws and its "afterplot" handler re-places the month names and the highlight.
    var upd = { "link.value": [pk.values], "node.y": [pk.nodeY], "domain.y": [[0, pk.domainTop]] };
    if (LAY && (own || nodeStyleDirty)) { var st = nodeStyle(); upd["node.color"] = st["node.color"]; upd["node.label"] = st["node.label"]; nodeStyleDirty = !!own; }
    var done = Plotly.update(gd, upd, { height: pk.height }, [0]);
    syncZoomBox();
    showCompass();
    return done;
  }

  /** The Fit scale follows the window: pick the layout that fits again (only when it would be a different one). */
  function refit() {
    if (scaleNow !== "fit" || snapBusy) return;       // not while a picture is being made: the chart must hold still
    var pk = fitPack();
    if (needReflow()) { var own = ownPack("fit"); if (own && own.height !== parseFloat(plotBox.style.height)) setScale("fit"); return; }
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
           (VAR.hidePre ? 1 : 0) + (DIMS.excluded && !VAR.showExcluded ? 1 : 0) + (VAR.only ? 1 : 0) +
           (DEALS && DEALS.orphans && !VAR.orphans ? 1 : 0);
  }

  /**
   * Swap to the version of the chart that matches the Show/Hide choices. The password screen decrypts that version and
   * writes it over this page; the choices that are not part of the chart (hidden ribbons, scale, dates, zoom, the selected
   * company) are left in window.__funnelState and picked up again by the new page.
   * @param {Object} change The flags to change: any of hidePre, hideOther, showExcluded (0 or 1) and only ("", "success" or "qualified").
   * @param {Object=} keepHid The ribbon hide choices the new page starts with (default: the ones now).
   */
  function versionKey(v) {
    return "p" + (v.hidePre ? 1 : 0) + "o" + (v.hideOther ? 1 : 0) + "e" + (v.showExcluded ? 1 : 0) +
           "m" + ({ success: "s", qualified: "q", both: "b", deals: "x", won: "w" }[v.only] || "n") + (v.orphans ? "r1" : "") + (DEALS ? "d" + (v.dealsOpen ? 1 : 0) : "");
  }

  /** Does the deal pipeline have an open version for the Show/Hide choices this page is built for? */
  function openTwinExists() {
    var v = { only: VAR.only, hidePre: VAR.hidePre, hideOther: VAR.hideOther, showExcluded: VAR.showExcluded, orphans: VAR.orphans || 0, dealsOpen: 1 };
    return typeof window.__funnelHas !== "function" || window.__funnelHas(versionKey(v));
  }

  function switchVersion(change, keepHid, extra) {
    var v = { only: VAR.only, hidePre: VAR.hidePre, hideOther: VAR.hideOther, showExcluded: VAR.showExcluded, dealsOpen: VAR.dealsOpen || 0, orphans: VAR.orphans || 0 };
    for (var f in change) v[f] = change[f];
    if (v.only) v.hideOther = 0;                       // successes, qualified leads and companies with deals are never picked from Other
    var mkKey = function () { return versionKey(v); };
    var key = mkKey(), has = function (k) { return typeof window.__funnelHas !== "function" || window.__funnelHas(k); };
    if (v.orphans && !has(key)) {                      // only a few versions hold the deals without companies
      v.hideOther = 0; v.hidePre = 0; v.showExcluded = 0;
      key = mkKey();
      if (!has(key)) { v.orphans = 0; key = mkKey(); snapMsg.textContent = "Deals without connected companies is only available with the usual Show/Hide choices, so it is off here."; }
    }
    if (typeof window.__funnelOpen !== "function") { snapMsg.textContent = "This page cannot switch views here."; return; }
    if (DEALS && v.dealsOpen && typeof window.__funnelHas === "function" && !window.__funnelHas(key)) {
      key = key.slice(0, -1) + "0";                    // no open twin for this combination: show it with the deal pipeline closed
      v.dealsOpen = 0;
      extra = extra || {};                              // the page that loads must stay closed, or it would try to open again (a reload loop)
      extra.autoOpened = false; extra.userClosed = true;
      snapMsg.textContent = "The deal pipeline can only be opened with " + preLabel + " and the excluded companies in their usual setting, so it is closed here.";
    }
    window.__funnelState = {
      hid: keepHid || { down: hid.down, lateral: hid.lateral, skip: hid.skip },
      scale: scaleNow, range: rangeNow, zoom: zoom, gap: gapOn,
      collapsed: !dealOpen && !Object.keys(collapsedPipes).length ? null : Object.keys(collapsedPipes).filter(function (p) { return collapsedPipes[p]; }).map(Number),
      autoOpened: extra && extra.autoOpened !== undefined ? extra.autoOpened : autoOpened,
      userClosed: !!(extra && extra.userClosed), focus: pendingFocus,
      keepPipes: extra && extra.keepPipes ? extra.keepPipes : null,
      anon: extra && extra.anon !== undefined ? extra.anon : ANON,
      selected: current === null || (extra && extra.noSelect) ? null : (rows[current].oid || rows[current][2]),
      back: extra && extra.reopen ? null : backState, reopen: extra && extra.reopen ? extra.reopen : null
    };
    if (extra && extra.reset) for (var rk0 in extra.reset) window.__funnelState[rk0] = extra.reset[rk0];     // Clear: start from the defaults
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
                  title: DIMS.excluded ? "On: the " + (DATA.nExcluded || 0).toLocaleString("en-US") + " companies " + HS + " has but this chart leaves out stay out. Off: they are drawn in the chart (the older ones in " + preLabel + "). Every number changes."
                                       : "No company is excluded",
                  run: function () { switchVersion({ showExcluded: VAR.showExcluded ? 0 : 1 }); } });
      list.push({ sep: true });
      [["success", "Show only successes", DIMS.success,
        "Only the companies the Random success button can pick: created before the Random cut-off date, now an Opp or Customer, started below MQL, and passed through MQL or SQL. Every number changes."],
       ["qualified", "Show only qualified leads", DIMS.qualified,
        "Only the companies the Random qualified lead button can pick: created before the Random cut-off date, now in MQL or SQL, and a Subscriber or Lead before. Every number changes."]
      ].concat([["both", "Show both success and QL", DIMS.success || DIMS.qualified,
        "The companies of Show only successes and Show only qualified leads together. Every number changes."]
      ]).forEach(function (o) {
        list.push({ text: o[1], checked: VAR.only === o[0], disabled: !o[2] && VAR.only !== o[0],
                    title: o[2] || VAR.only === o[0] ? o[3] : "No company matches yet",
                    run: function () { switchVersion({ only: VAR.only === o[0] ? "" : o[0] }); } });
      });
      list.push({ sep: true });
      if (DEALS) {
        [["deals", "Only companies with deals", "Only the companies that have at least one deal. Every number changes.", DIMS.deals_only !== false],
         ["won", "Only companies with closed-won deals", "Only the companies that have at least one closed-won deal. Every number changes.", DIMS.won_only !== false]
        ].forEach(function (o) {
          list.push({ text: o[1], checked: VAR.only === o[0], disabled: !o[3] && VAR.only !== o[0],
                      title: o[3] || VAR.only === o[0] ? o[2] : "No company matches yet (no deal is connected to a company in this export)",
                      run: function () { switchVersion({ only: VAR.only === o[0] ? "" : o[0] }); } });
        });
        if (DEALS.orphans) {
          list.push({ text: "Show deal-only companies", checked: !!VAR.orphans,
                      title: VAR.orphans ? "On: deals that are not connected to any company are drawn as their own companies (" + DEALS.orphans.toLocaleString("en-US") + "), only in the deal stages. They are never Opportunity or Customer. Click to hide them."
                                         : "Off: deals that are not connected to any company stay out of the chart. Click to show them (" + DEALS.orphans.toLocaleString("en-US") + " deal-only companies) in the deal stages, never as Opportunity or Customer. ",
                      run: function () { switchVersion({ orphans: VAR.orphans ? 0 : 1 }); } });
        }
        list.push({ sep: true });
      }
      list.push({ text: "Gap between stages", checked: gapOn, keepOpen: true,
                  title: "Leave a gap between the bottom of one stage and the next, and more between deal pipelines (on at first)",
                  run: function () { gapOn = !gapOn; hideMenu.refresh(); relayoutDeals(); } });
      DEAL_MENU_ITEMS().forEach(function (it) { list.push(it); });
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

  // --- The Clear menu ---------------------------------------------------------------------------------------------
  // The button resets EVERYTHING to the way the page opened: no selected company, Random on Random success, all months,
  // the opening Show/Hide choices, the opening ribbon width and 100% zoom. The list resets one part at a time.
  /** Is the chart version (company list) the opening one: nothing hidden, no "show only", deal pipeline closed? */
  function viewIsDefault() {
    return !VAR.hideOther && !VAR.hidePre && !VAR.only && !(DIMS.excluded && VAR.showExcluded) && !VAR.dealsOpen && !VAR.orphans;
  }
  var OPENING = { only: "", hideOther: 0, hidePre: 0, showExcluded: 0, dealsOpen: 0, orphans: 0 }, OPENING_HID = { down: true, lateral: false, skip: false };

  /** Back to the opening Show/Hide choices (this may load another version of the chart). */
  function resetShowHide() {
    if (!viewIsDefault()) {
      switchVersion(OPENING, OPENING_HID, { reset: { gap: true, collapsed: null }, autoOpened: false });
      return;
    }
    hid.down = true; hid.lateral = false; hid.skip = false;
    if (!gapOn || (dealOpen && !allCollapsed())) { gapOn = true; if (dealOpen) collapseAll(); relayoutDeals(); }
    hideMenu.refresh();
    applyRibbons(true);
  }

  /** Back to the opening Random kind (Random success). */
  function resetRandom() { randNow = defaultRand(); randMenu.refresh(); }
  /** Back to all months. */
  function resetDates() { if (rangeNow) applyRange(null); }
  /** Back to the ribbon width the page opened with. */
  function resetWidth() { if (scaleNow !== DATA.scale) setScale(DATA.scale); }
  /** Back to 100% zoom. */
  function resetZoom() { if (zoom !== 1) setZoom(1); }

  /** Everything back to the opening state, the selected company too. */
  function resetAll() {
    if (!viewIsDefault()) {
      // another version of the chart has to be loaded: it starts from the opening values
      switchVersion(OPENING, OPENING_HID, { noSelect: true, autoOpened: false,
                    reset: { scale: DATA.scale, range: null, zoom: 1, gap: true, collapsed: null } });
      return;
    }
    clearAll(); resetRandom(); resetDates(); resetWidth(); resetZoom(); resetShowHide();
  }

  var clearMenu = makeMenu(document.getElementById("clearmenu"), {
    icon: "clear",
    split: resetAll,
    face: function () { return "Clear"; },
    title: function () { return "Reset everything to the way the page opened: no selected company, Random success, all months, opening Show/Hide choices, ribbon width and zoom. The arrow resets one part."; },
    items: function () {
      return [
        { text: "Reset everything", title: "The same as the Clear button", run: resetAll },
        { sep: true },
        { text: "Selected company", title: "Remove the selected company and its pink line", disabled: current === null, run: clearAll },
        { text: "Random success", title: "Put the Random button back on Random success", disabled: randNow === defaultRand(), run: resetRandom },
        { text: "Date filter", title: "Show all months again", disabled: rangeNow === null, run: resetDates },
        { text: "Show/Hide", title: "Back to the opening Show/Hide choices (downward ribbons hidden, nothing else, deal pipeline closed)",
          disabled: viewIsDefault() && hid.down && !hid.lateral && !hid.skip && !gapOn && (!dealOpen || allCollapsed()), run: resetShowHide },
        { text: "Ribbon width", title: "Back to the ribbon width the page opened with", disabled: scaleNow === DATA.scale, run: resetWidth },
        { text: "Zoom", title: "Back to 100%", disabled: zoom === 1, run: resetZoom },
        { sep: true },
        ANON ? { text: "Show real data", title: "Bring the real names, links and logos back (this page is anonymous now)",
                 run: function () { switchVersion({}, undefined, { anon: false }); } }
             : { text: "Anonymize all data", title: "Hide every company, client, owner, source and deal stage name, domain, logo, link, record ID and amount (X for capitals, x for lower case, # for numbers, - for punctuation). Dates and stage movement stay. Temporary: the real data comes back with Show real data.",
                 run: function () { switchVersion({}, undefined, { anon: true }); } }
      ];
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

  /** The presets are whole months counted back from the newest month of the chart: [id, text, first day, last day] (All time has no days). */
  function datePresets() {
    var K = MONTHS.length, list = [["all", "All time", null, null], null];
    [[1, "This month"], [2, "Last 2 months"], [3, "Last 3 months"], [4, "Last 4 months"], [6, "Last 6 months"], [12, "Last 12 months"]].forEach(function (p) {
      list.push(["n" + p[0], p[1], DATA.monthStartDays[Math.max(0, K - p[0])], DATA.monthEndDays[K - 1]]);
    });
    return list;
  }

  /** "Oct 2026" or "Aug 2026 to Oct 2026": the months of the chart that fall inside the days lo to hi. */
  function rangeText(lo, hi) {
    var first = -1, last = -1;
    for (var k = 0; k < MONTHS.length; k++) if (monthHit(k, lo, hi)) { if (first < 0) first = k; last = k; }
    return first < 0 ? "" : first === last ? MONTHS[first] : MONTHS[first] + " to " + MONTHS[last];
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
      if (!columnShown(col) || (VAR.hideOther && lv && lv[1] === DATA.otherLevel) || nodeHidden(i)) { nc[i] = "rgba(0,0,0,0)"; nl[i] = ""; }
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
    if (copyMenu) copyMenu.refresh();                           // its default period follows the Dates range
    var done = applyRibbons(false, { "node.x": [nx], "node.color": [nc], "node.label": [nl] }, ly);
    var after = function () { hideDummies(); placeMonthRow(); goStart(); showCompass(); setTimeout(draw, 50); };
    if (done && done.then) done.then(after); else setTimeout(after, 300);
  }

  /** A drop-down that lists the months of the chart (the data is by month, so a day can never be picked). Value = month number. */
  function monthPicker(label) {
    var sel = document.createElement("select");
    sel.setAttribute("aria-label", label);
    MONTHS.forEach(function (m, k) { var o = document.createElement("option"); o.value = k; o.textContent = m; sel.appendChild(o); });
    return sel;
  }

  // The custom range: two month drop-downs and an Apply button, inside the menu.
  var custBox = el("div", "ddcustom", "");
  var custFrom = monthPicker("From month"), custTo = monthPicker("To month"), custMsg = el("div", "ddmsg", "");
  var custApply = el("button", "ddapply", "Apply");
  custApply.type = "button";
  custBox.appendChild(el("div", "ddcusthead", "Custom months"));
  var custRow1 = el("label", "ddcustrow", "From"), custRow2 = el("label", "ddcustrow", "To");
  custRow1.appendChild(custFrom); custRow2.appendChild(custTo);
  custBox.appendChild(custRow1); custBox.appendChild(custRow2);
  custBox.appendChild(custApply); custBox.appendChild(custMsg);

  /** The first day of the month chosen in a month drop-down. */
  function monthFirstDay(inp) { return DATA.monthStartDays[+inp.value]; }
  /** The last day of the month chosen in a month drop-down. */
  function monthLastDay(inp) { return DATA.monthEndDays[+inp.value]; }

  /** Apply the custom range when it is a real range with at least one month of the chart inside it. */
  function applyCustom() {
    var lo = monthFirstDay(custFrom), hi = monthLastDay(custTo);
    if (lo > hi) { custMsg.textContent = "The first month is after the last month."; return; }
    custMsg.textContent = "";
    applyRange({ id: "custom", text: rangeText(lo, hi), lo: lo, hi: hi });
    rangeMenu.close(true);
  }
  custApply.addEventListener("click", applyCustom);
  [custFrom, custTo].forEach(function (inp) {
    inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); applyCustom(); } });
  });
  custTo.value = MONTHS.length - 1;

  // ---- The Export menu: choose a FORMAT (clipboard, CSV, TXT, MD, image) and WHAT (the funnel numbers, or the detailed list of
  // companies), then press Export. Nothing is exported until Export is pressed. ----
  var expFormat = "clip", expWhat = "funnel", expPipes = {};
  var FORMATS = [["clip", "Copy to Clipboard", "Copy as text"], ["csv", "CSV", "A .csv file, one company per line"], ["txt", "TXT", "A .txt file with the same text as the clipboard"],
                 ["md", "MD", "A .md file with a table"], ["img", "Image", "A picture of the page, the same as the old camera button"]];
  var WHATS = [["funnel", "Funnel", "The funnel numbers month by month"],
               ["success", "Detailed Success", "Every company that matches Random success, Customer first, then deal stages, then Opportunity"],
               ["ql", "Detailed Qualified Leads", "Every company that matches Random qualified lead, newest first"],
               ["both", "Detailed Success + QL", "The success companies, then the qualified leads"]];

  // the period of the Funnel export: the same periods as Dates, plus Current month (the default) and All months
  var cpBox = el("div", "ddcustom", "");
  var cpFrom = monthPicker("Export from month"), cpTo = monthPicker("Export to month"), cpMsg = el("div", "ddmsg", "");
  cpTo.value = MONTHS.length - 1;
  var cpApply = el("button", "ddapply", "Use these months");
  cpApply.type = "button";
  cpBox.appendChild(el("div", "ddcusthead", "Custom months"));
  var cpRow1 = el("label", "ddcustrow", "From"), cpRow2 = el("label", "ddcustrow", "To");
  cpRow1.appendChild(cpFrom); cpRow2.appendChild(cpTo);
  cpBox.appendChild(cpRow1); cpBox.appendChild(cpRow2);
  cpBox.appendChild(cpApply); cpBox.appendChild(cpMsg);

  /** Use the custom range for the Funnel export when it holds at least one month of the chart. */
  function copyCustom() {
    var lo = monthFirstDay(cpFrom), hi = monthLastDay(cpTo);
    if (lo > hi) { cpMsg.textContent = "The first month is after the last month."; return; }
    cpMsg.textContent = "";
    copyNow = { id: "custom", text: rangeText(lo, hi), lo: lo, hi: hi };
    copyMenu.render();                                          // the ticks move to "Custom months" at once
    copyMenu.refresh();
  }
  cpApply.addEventListener("click", copyCustom);
  [cpFrom, cpTo].forEach(function (inp) {
    inp.addEventListener("change", copyCustom);                 // a changed month applies at once, no need to press the button
    inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); copyCustom(); } });
  });

  /** Put text on the clipboard (the modern way, or the old textarea way). */
  function toClipboard(text, done) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(copyOldWay(text)); });
    } else done(copyOldWay(text));
  }

  /** Save text as a file download. */
  function saveText(text, ext, mime) {
    var blob = new Blob([ext === "csv" ? "﻿" + text : text], { type: mime + ";charset=utf-8" });
    var url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = exportFileName(ext);
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    return link.download;
  }

  /** A file name: the page heading, what was exported and today's date. */
  function exportFileName(ext) {
    var headingEl = document.querySelector("#head h1");
    var heading = (headingEl && headingEl.textContent) || "Funnel Tracking";
    var what = expWhat === "funnel" ? "funnel" : expWhat === "success" ? "detailed success" : expWhat === "ql" ? "detailed qualified leads" : "detailed success and QL";
    var d = new Date(), two = function (n) { return (n < 10 ? "0" : "") + n; };
    var stamp = d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
    return (heading + " - " + what + " - " + stamp).replace(/[\\\/:*?"<>|]+/g, "-").slice(0, 120) + "." + ext;
  }

  /** CSV text of a table. */
  function toCSV(headers, body) {
    var q = function (v) { v = v === null || v === undefined ? "" : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return [headers].concat(body).map(function (r) { return r.map(q).join(","); }).join("\r\n");
  }

  /** Markdown table of a table. */
  function toMD(headers, body) {
    var q = function (v) { return (v === null || v === undefined ? "" : String(v)).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>"); };
    var lines = ["| " + headers.map(q).join(" | ") + " |", "| " + headers.map(function () { return "---"; }).join(" | ") + " |"];
    body.forEach(function (r) { lines.push("| " + r.map(q).join(" | ") + " |"); });
    return lines.join("\n");
  }

  /**
   * The companies of a Detailed export, in order: Customer first, then the deal pipeline stages (highest stage first), then
   * Opportunity, then (for the qualified leads) SQL and MQL. Inside a group the newest stage entry comes first.
   * @param {string} what "success", "ql" or "both".
   * @return {Array<Object>} {i, group, pipeline, stage, order, since}
   */
  function detailedList(what) {
    var out = [], cust = 6, rkOf = function (l) { return DATA.rank && DATA.rank[l] !== undefined ? DATA.rank[l] : l; };
    var lifeName = function (l) { return COPY_NAMES[l] || STAGE[l] || "Stage " + l; };
    rows.forEach(function (r, i) {
      if (r[6]) return;                                   // not on the chart
      var isS = r[10] === 1, isQ = r[17] === 1;
      if (!((what !== "ql" && isS) || (what !== "success" && isQ))) return;
      var lvl = r[20], pl = r[19] === undefined ? -1 : r[19], g, pipe = "", stage, order;
      if (isS) {
        if (lvl === cust) { g = "Customer"; stage = lifeName(cust); order = [0, 0]; }
        else if (pl >= 0 && LVL[pl]) {
          pipe = DEALS.pipes[LVL[pl].pipe].name; stage = LVL[pl].name; g = pipe + " > " + stage;
          if (expPipes[LVL[pl].pipe] === false) return;   // that pipeline is unticked
          order = [1, -rkOf(pl)];
        } else { g = lifeName(lvl); stage = g; order = [2, -lvl]; }
      } else { g = lifeName(lvl); stage = g; order = [3, -lvl]; }
      var since = r[8] || r[3] || "";
      out.push({ i: i, group: g, pipeline: pipe, stage: stage, order: order, since: since });
    });
    out.sort(function (a, b) {
      if (a.order[0] !== b.order[0]) return a.order[0] - b.order[0];
      if (a.order[1] !== b.order[1]) return a.order[1] - b.order[1];
      return a.since < b.since ? 1 : a.since > b.since ? -1 : 0;           // newest first
    });
    return out;
  }

  /** Every detail of one company: the raw value of every detail label (blank when missing). */
  function detailValues(r) {
    var byField = {}, d = r[12] || [];
    for (var k = 0; k + 1 < d.length; k += 2) { var v = d[k + 1]; byField[d[k]] = typeof v === "number" ? DATA.strs[v] : v; }
    return (DATA.detailLabels || []).map(function (_l, fi) { return byField[fi] === undefined ? "" : byField[fi]; });
  }

  /** The detailed companies as a table (headers, rows) and as text. */
  function detailedTable(list) {
    var maxDeals = 0;
    list.forEach(function (c) { maxDeals = Math.max(maxDeals, (rows[c.i][18] || []).length); });
    var headers = ["Group", "Pipeline", "Stage", "Name", "Domain", "Record ID", "Created", "Current stage", "Month-end path"].concat(DATA.detailLabels || []);
    for (var n = 1; n <= maxDeals; n++) headers.push("Deal " + n, "Deal " + n + " details");
    var body = list.map(function (c) {
      var r = rows[c.i], m = infoModel(c.i), line = [c.group, c.pipeline, c.stage, r[0], r[1], r[2], r[3], stageSince(r),
                                                    String(m.second).replace(/^Month-end path: /, "")].concat(detailValues(r));
      var dl = r[18] || [];
      for (var k = 0; k < maxDeals; k++) line.push(dl[k] !== undefined ? DEALS.deals[dl[k]][DEAL_F.name] : "", dl[k] !== undefined ? dealSummary(dl[k]) : "");
      return line;
    });
    return { headers: headers, body: body };
  }

  function detailedText(list) {
    return list.map(function (c) {
      var m = infoModel(c.i), lines = [m.name + m.rest, "Group: " + c.group];
      if (m.second) lines.push(m.second);
      m.details.forEach(function (d) { lines.push(d[0] + ": " + d[1]); });
      return lines.join("\n");
    }).join("\n\n");
  }

  /** Do the export the menu is set to. */
  function doExport() {
    if (expFormat === "img") { takeSnapshot(); return; }
    var text, table = null, count;
    if (expWhat === "funnel") {
      var only = copyMonths(copyNow);
      if (expFormat === "csv" || expFormat === "md") {
        var heads = ["Month", "Section", "Stage", "Companies", "New companies", "Deals", "New deals", "New company names", "New deal names"];
        var keep = [0, 1, 2, 3, 4];                       // columns used: the deal columns need the deal stages, the names need Show New
        if (DEALS && copyDeals) keep.push(5, 6);
        if (copyNew && showNewApplies(only)) keep.push(7, 8);       // new company names, and new deal names when the deal stages are in
        if (!(DEALS && copyDeals) && keep[keep.length - 1] === 8) keep.pop();
        table = { headers: keep.map(function (c) { return heads[c]; }),
                  body: funnelRows(only).map(function (r) { return keep.map(function (c) { return r[c]; }); }) };
      } else text = funnelText(only);
      count = only.filter(Boolean).length + (only.filter(Boolean).length === 1 ? " month" : " months");
    } else {
      var list = detailedList(expWhat);
      if (!list.length) { toast("Nothing to export: no company matches that choice with these Show/Hide settings.", "err"); return; }
      if (expFormat === "csv" || expFormat === "md") table = detailedTable(list); else text = detailedText(list);
      count = list.length + (list.length === 1 ? " company" : " companies");
    }
    if (expFormat === "clip") {
      toClipboard(text, function (ok) {
        if (ok) toast("Copied " + count + " to the clipboard.", "ok");
        else toast("Copy failed: the browser blocked access to the clipboard. Use TXT instead.", "err");
      });
      return;
    }
    try {
      var name;
      if (expFormat === "csv") name = saveText(toCSV(table.headers, table.body), "csv", "text/csv");
      else if (expFormat === "md") name = saveText(toMD(table.headers, table.body), "md", "text/markdown");
      else name = saveText(text, "txt", "text/plain");
      toast("Saved " + count + " as " + name + " (your browser's download folder).", "ok");
    } catch (e) {
      toast("Export failed: " + (e && e.message ? e.message : e), "err");
    }
  }

  var copyMenu = makeMenu(document.getElementById("copymenu"), {
    icon: "copy",
    face: function () { return "Export"; },
    title: function () { return "Export: choose a format and what to export, then press the Export button at the bottom of the list"; },
    items: function () {
      var list = [{ node: el("div", "ddcusthead", "Format") }];
      FORMATS.forEach(function (f) {
        list.push({ text: f[1], title: f[2], checked: expFormat === f[0], keepOpen: true, run: function () { expFormat = f[0]; } });
      });
      list.push({ sep: true });
      list.push({ node: el("div", "ddcusthead", expFormat === "img" ? "What (not used for an image)" : "What") });
      WHATS.forEach(function (w) {
        list.push({ text: w[1], title: w[2], checked: expWhat === w[0], disabled: expFormat === "img", keepOpen: true, run: function () { expWhat = w[0]; } });
      });
      if (expFormat !== "img" && expWhat === "funnel") {
        list.push({ sep: true });
        list.push({ node: el("div", "ddcusthead", "Funnel months") });
        var K = MONTHS.length;
        list.push({ text: rangeNow ? "Same as Dates" : "Current month", note: rangeNow ? rangeNow.text : MONTHS[K - 1], checked: copyNow === null, keepOpen: true,
                    title: rangeNow ? "The months the Dates menu shows now (the default)" : "Only the newest month of the chart (the default)",
                    run: function () { copyNow = null; } });
        list.push({ text: "All months", note: K + (K === 1 ? " month" : " months"), checked: !!copyNow && copyNow.id === "all", keepOpen: true,
                    run: function () { copyNow = { id: "all", text: "All months", lo: null, hi: null }; } });
        datePresets().forEach(function (p) {
          if (!p || p[2] === null) return;
          if (p[0] === "n1" && !rangeNow) return;
          var n = monthsInside(p[2], p[3]);
          list.push({ text: p[1], note: n ? n + (n === 1 ? " month" : " months") : "none on the chart", title: rangeText(p[2], p[3]),
                      checked: !!copyNow && copyNow.id === p[0], disabled: n === 0, keepOpen: true,
                      run: function () { copyNow = { id: p[0], text: p[1], lo: p[2], hi: p[3] }; } });
        });
        cpBox.className = "ddcustom" + (copyNow && copyNow.id === "custom" ? " on" : "");
        list.push({ node: cpBox });
        if (DEALS) list.push({ text: "Include the deal stages", checked: copyDeals, keepOpen: true,
                               title: "Tick to add the deal stages (companies and deals that have ever been in each) to the funnel export",
                               run: function () { copyDeals = !copyDeals; } });
        var newOk = showNewApplies(copyMonths(copyNow));
        list.push({ text: "Show New", checked: copyNew && newOk, disabled: !newOk, keepOpen: true,
                    title: newOk ? "Under each stage, list the companies (and, in the deal stages, the deals) that first reached it this month: the ones in its (+n) numbers"
                                 : "Only for the Current month: choose Current month (or a Dates range that is only the newest month) to use this",
                    run: function () { copyNew = !copyNew; } });
      }
      if (expFormat !== "img" && expWhat !== "funnel" && DEALS) {
        list.push({ sep: true });
        list.push({ node: el("div", "ddcusthead", "Deal pipelines to include") });
        DEALS.pipes.forEach(function (pp, n) {
          list.push({ text: pp.name, checked: expPipes[n] !== false, keepOpen: true,
                      title: "Untick to leave out the success companies that are in a stage of this pipeline now",
                      run: function () { expPipes[n] = expPipes[n] === false; } });
        });
      }
      list.push({ sep: true });
      var go = el("button", "ddapply", "Export");
      go.type = "button";
      go.addEventListener("click", function () { copyMenu.close(true); doExport(); });
      list.push({ node: go });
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
                 title: p[2] === null ? "Every month of the chart" : rangeText(p[2], p[3]),
                 checked: rangeNow ? rangeNow.id === p[0] : p[0] === "all", disabled: n === 0,
                 run: function () { applyRange(p[2] === null ? null : { id: p[0], text: p[1], lo: p[2], hi: p[3] }); } };
      });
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
    themeLabel.textContent = "";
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
      gd.on("plotly_afterplot", function () { hideDummies(); syncZoomBox(); placeMonthRow(); setTimeout(draw, 50); setTimeout(tallClosedBoxes, 120); setTimeout(tallClosedBoxes, 600); });
      // Re-draw the highlight when the browser window changes size.
      window.addEventListener("resize", function () { setTimeout(draw, 300); });
      // The chart is ready: give it the dark look when that is the remembered choice.
      chartReady = true;
      if (dark) applyLook();
      // Pick up what the page before left (a switch of version) and apply the opening choices.
      syncZoomBox();
      if (carried && carried.zoom && carried.zoom !== 1) setZoom(carried.zoom);
      if (carried && carried.range) applyRange(carried.range); else if (VAR.hideOther) applyRange(null);
      if (scaleNow !== DATA.scale || scaleNow === "fit" || needReflow()) setScale(scaleNow);   // the figure is drawn with DATA's base scale
      if (hid.down || hid.lateral || hid.skip) applyRibbons(true);               // downward movement starts hidden
      hideMenu.refresh();
      if (carried && carried.reopen) reopenModal(carried.reopen);          // Back from a company: the popup again
      if (carried && carried.selected) {
        pendingBack = carried.back || null;
        for (var ci = 0; ci < rows.length; ci++) {
          if ((rows[ci].oid || rows[ci][2]) === carried.selected) { q.value = rows[ci][0] || rows[ci][1]; matches = search(q.value).all; choose(ci); break; }
        }
        if (carried.focus) focusSelected();
      }
      holdClosed = false;                                  // a company chosen from now on may open the deal pipeline again
      document.body.style.cursor = "";
    }
  }, 100);
};