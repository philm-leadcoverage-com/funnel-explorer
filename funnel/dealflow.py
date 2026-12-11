# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""Step 4b: where every company and every deal is at the end of each month once the deal pipeline is added.

The deal pipeline sits between Opportunity and Customer. In the OPEN chart a company that has a deal is drawn in the stage of its
deal instead of in Opportunity; a company that has no deal is drawn as before. The lifecycle chart (the deal pipeline closed) is
the old chart and is not touched: ``ctx.snap`` stays as it is. This step adds ``ctx.open_snap`` (the same table with deal
stages in it) and the per-deal tables the page needs.

Rules for one company at one month end (``L`` = its lifecycle stage then):
  * L is Other, or the company does not exist yet: unchanged.
  * L is Customer: Customer. One of its deals has closed won but L is not Customer yet: the Closed Won stage of that deal.
  * Opportunity and Customer come ONLY from the lifecycle stage: a deal never makes a company an Opportunity, and a closed
    won deal never makes it a Customer (it sits in its Closed Won stage until HubSpot says Customer).
  * it has a deal that exists by then, and (L is Opportunity or the company never reached Opportunity before): the stage of
    its PINK deal. A company that went on to a lower stage after reaching Opportunity is drawn in that lower stage, so the
    ribbon from its deal stage to the lower stage shows the downward move.
  * otherwise L.
The PINK deal of a company is its first deal (by creation date) while that deal is open or won. When the first deal closed
lost, the pink line moves to a won deal, else to the open deal that is furthest up the flow, else it stays on the lost deal.
"""
from __future__ import annotations

import re

import numpy as np
import pandas as pd

from .context import Context
from .journeys import _temporary_rows
from .settings import OPEN_STRIP_PX, pattern_columns


def deal_kind_by_level(deals) -> dict:
    """Level id -> "open", "won" or "lost" for every deal stage."""
    return {s["id"]: s["kind"] for s in deals.stages}


def stage_order_table(deals, n_lifecycle: int, customer: int) -> list[int]:
    """Vertical order of every level id (lifecycle 0..5 as they are, the deal stages above, Customer on top)."""
    n_deal = len(deals.stages) if deals else 0
    order = list(range(n_lifecycle))
    for lv in range(customer):
        order[lv] = lv
    order[customer] = customer + n_deal
    for j in range(n_deal):
        order.append(customer + j)
    return order


def step4b_deal_positions(ctx: Context) -> None:
    """Work out ``open_snap`` and the per-deal tables (see the module text). Does nothing without a deals export."""
    deals = ctx.deals
    ctx.open_snap = None
    ctx.deal_idx = []
    ctx.deal_pos = []
    ctx.company_deals = {}
    ctx.deal_first_by_company = {}
    if deals is None:
        return
    K, NONE, snap, month_ends, all_idx = ctx.K, ctx.NONE, ctx.snap, ctx.month_ends, ctx.all_idx
    keys = ctx.BUCKET_KEYS
    OPP, CUST, OTHER = keys.index("OPP"), keys.index("CUSTOMER"), ctx.OTHER_LEVEL
    order = stage_order_table(deals, len(keys), CUST)
    kinds = deal_kind_by_level(deals)
    row_of = {i: r for r, i in enumerate(all_idx)}
    n = len(deals.df)
    # --- the stage of every deal at every month end (-1 = the deal does not exist yet) ---
    pos = np.full((n, K), -1, dtype=int)
    for j in range(n):
        line = deals.timeline[j]
        if not line:
            continue
        times = [t for t, _ in line]
        made = deals.created[j]
        for k, end in enumerate(month_ends):
            if made > end:
                continue
            at = max((p for p, t in enumerate(times) if t <= end), default=0)
            pos[j, k] = line[at][1]
    by_company: dict[int, list[int]] = {}
    for j in range(n):
        i = deals.company_row[j]
        if i in row_of:
            by_company.setdefault(i, []).append(j)
    for js in by_company.values():
        js.sort(key=lambda j: (deals.created[j], j))
    open_snap = snap.copy()
    temp = _temporary_rows(ctx)
    for i, js in by_company.items():
        r = row_of[i]
        if i in temp:                                         # deal-only company: in no lifecycle box, only in its deal stage
            snap[r, :] = NONE
            open_snap[r, :] = NONE
            for k in range(K):
                here = [j for j in js if pos[j, k] >= 0]
                if here:
                    open_snap[r, k] = int(pos[pick_pink(here, pos, k, kinds, order), k])
            continue
        reached = False
        for k in range(K):
            life = int(snap[r, k])
            if life == NONE:
                continue
            if life >= OPP:
                reached = True
            here = [j for j in js if pos[j, k] >= 0]
            if life == OTHER or not here:
                continue
            won = [j for j in here if kinds.get(int(pos[j, k])) == "won"]
            if life == CUST:
                open_snap[r, k] = CUST
                continue
            if won:                                           # the deal closed won but the company is not a Customer yet
                open_snap[r, k] = int(pos[won[0], k])
                continue
            if life >= OPP or not reached:
                open_snap[r, k] = int(pos[pick_pink(here, pos, k, kinds, order), k])
    ctx.open_snap = open_snap
    ctx.deal_idx = [j for j in range(n) if deals.company_row[j] in row_of]
    ctx.deal_pos = pos
    ctx.company_deals = by_company
    ctx.order = order


def deal_month_counts(ctx: Context) -> list:
    """Per month column ``[new deals, carried over, total]`` for the deal pipeline header (same idea as the company header)."""
    pos = ctx.deal_pos
    out = []
    if pos is None or len(ctx.deal_idx) == 0:
        return [[0, 0, 0] for _ in range(ctx.K)]
    sub = pos[ctx.deal_idx]
    for k in range(ctx.K):
        now = sub[:, k] >= 0
        before = (sub[:, k - 1] >= 0) if k else np.zeros(len(sub), dtype=bool)
        total = int(now.sum())
        new = int((now & ~before).sum())
        out.append([new, total - new, total])
    return out


_ICONS = re.compile("[\U0001F000-\U0001FFFF\u2190-\u21FF\u2300-\u23FF\u2460-\u27BF\u2900-\u2BFF\uFE00-\uFE0F\u200D]")


def strip_icons(text: str) -> str:
    """Stage names may carry icons from HubSpot (a gift, a no-entry sign). The overview leaves them out; the popups show them."""
    return " ".join(_ICONS.sub("", text).split())


def apply_open_chart(ctx: Context) -> None:
    """Turn this variant into the chart with the deal pipeline OPEN (deal stages between Opportunity and Customer).

    The lifecycle levels keep their ids (Customer stays 6); the deal stages are ids 7 and up and ``ctx.rank`` says where
    each id sits from bottom to top. Step 5 reads ``rank``, ``band_colors``, ``ever_extra`` and ``label_hook``.
    """
    from .settings import BAND_COLORS
    deals = ctx.deals
    K = ctx.K
    kinds, order, pos = deal_kind_by_level(deals), ctx.order, ctx.deal_pos
    colors = deal_stage_colors(deals)
    names = {s["id"]: s["name"] for s in deals.stages}
    ctx.deals_open = True
    ctx.snap = ctx.open_snap
    nlife = len(ctx.BUCKET_KEYS)
    # Every pipeline also gets a SUMMARY box (its collapsed form): ids after the stages. A collapsed pipeline is drawn as that box
    # and the ribbons run through it; an open one as its stages. Both sets of boxes and ribbons are in the chart and the page
    # switches between them (see sankey.py: form_map).
    stage_pipe = {s["id"]: p for p, pipe in enumerate(deals.pipelines) for s in pipe["stages"]}
    pipe_levels = [nlife + len(deals.stages) + p for p in range(len(deals.pipelines))]
    ctx.pipe_levels = pipe_levels
    ctx.form_map = {lv: pipe_levels[p] for lv, p in stage_pipe.items()}
    ctx.rank = list(order) + [min(order[s["id"]] for s in pipe["stages"]) + 0.5 for pipe in deals.pipelines]
    ctx.labels = list(ctx.labels) + [s["name"] for s in deals.stages] + [pipe["name"] for pipe in deals.pipelines]
    ctx.band_colors = (list(BAND_COLORS) + [colors[s["id"]] for s in deals.stages]
                       + [PIPE_COLORS[p % len(PIPE_COLORS)] for p in range(len(deals.pipelines))])
    ctx.strip_below = ctx.BUCKET_KEYS.index("CUSTOMER")      # the bar of the open deal pipeline and its header sit under Customer
    ctx.strip_px = OPEN_STRIP_PX
    # --- the journeys with the stages of the company's pink deal merged in, and every deal's stages for the ever counts ---
    new_paths, extra = [], []
    temp = _temporary_rows(ctx)
    for r, (c0, times, lvls) in enumerate(ctx.paths):
        i = ctx.all_idx[r]
        js = ctx.company_deals.get(i, [])
        ev = [] if i in temp else list(zip(times, lvls))
        first = {}
        if js:
            here = [j for j in js if pos[j, K - 1] >= 0] or js
            pink = pick_pink(here, pos, K - 1, kinds, order)
            ev += list(deals.timeline[pink])
            for j in js:
                for t, lv in deals.timeline[j]:
                    if lv not in first or t < first[lv]:
                        first[lv] = t
        for lv, t in list(first.items()):                    # the summary box of a pipeline: the first time any of its stages was entered
            sm = pipe_levels[stage_pipe[lv]]
            if sm not in first or t < first[sm]:
                first[sm] = t
        n_life = 0 if i in temp else len(lvls)
        tagged = [(t, 0 if p < n_life else 1, p, lv) for p, (t, lv) in enumerate(ev)]
        tagged.sort(key=lambda x: (x[0], x[1], x[2]))
        mt, ml = [], []
        for t, _, _, lv in tagged:
            if ml and ml[-1] == lv:
                continue
            mt.append(t)
            ml.append(lv)
        new_paths.append((c0, mt, ml))
        extra.append(first)
    ctx.paths = new_paths
    ctx.ever_extra = extra
    # --- the box text of deal stages and pipelines: Logos X (xx) Deals Y [yy] ---
    deals_in, deals_ever = deal_box_counts(ctx, {lv: [lv, ctx.form_map[lv]] for lv in ctx.form_map})

    def short(text: str) -> str:
        text = strip_icons(text)
        return text if len(text) <= 22 else text[:21].rstrip() + "..."

    names.update({pipe_levels[p]: pipe["name"] for p, pipe in enumerate(deals.pipelines)})
    ctx.label_hook = _box_label_hook(names, nlife, deals_in, deals_ever, short)
    ctx.min_band = (nlife, 50)
    pipe_of = stage_pipe
    ctx.level_tips = {lv: f"{names[lv]}<br>Deal pipeline: {deals.pipelines[pipe_of[lv]]['name']}" for lv in pipe_of}
    ctx.level_tips.update({pipe_levels[p]: f"{pipe['name']}<br>Deal pipeline, collapsed: click its name to open the stages"
                           for p, pipe in enumerate(deals.pipelines)})


def deal_box_counts(ctx: Context, targets: dict):
    """Deals in each box per month, and deals that ever were in it, for boxes that stand for one or several deal stages.

    Args:
        ctx: The context (deal positions and timelines).
        targets: deal stage id -> the level ids of the boxes that stage counts for (its own box, its pipeline's box ...).

    Returns:
        ``(deals_in[k, level], deals_ever[k, level])``.
    """
    from bisect import bisect_left
    deals, pos, K, month_ends = ctx.deals, ctx.deal_pos, ctx.K, ctx.month_ends
    n_lv = len(ctx.labels)
    deals_in = np.zeros((K, n_lv), dtype=int)
    first_k = np.zeros((K + 1, n_lv), dtype=int)
    for j in ctx.deal_idx:
        for k in range(K):
            if pos[j, k] >= 0:
                for tg in set(targets.get(int(pos[j, k]), ())):
                    deals_in[k, tg] += 1
        seen = {}
        for t, lv in deals.timeline[j]:
            k0 = bisect_left(month_ends, t)
            if k0 < K:
                for tg in set(targets.get(lv, ())):
                    if tg not in seen or k0 < seen[tg]:
                        seen[tg] = k0
        for tg, k0 in seen.items():
            first_k[k0, tg] += 1
    return deals_in, np.cumsum(first_k[:K], axis=0)


def _box_label_hook(names: dict, nlife: int, deals_in, deals_ever, short):
    """The box text of a deal box: name, logos here (ever), deals here [ever]."""
    def hook(k: int, lvl: int, here: int, ever: int):
        if lvl < nlife:
            return None
        return (f"{short(names[lvl])}<br>Logos {here:,} ({ever:,})"
                f"<br>Deals {int(deals_in[k, lvl]):,} [{int(deals_ever[k, lvl]):,}]")
    return hook


def prepare_chart_for_variant(ctx: Context) -> None:
    """Called after step 4b: the closed chart gets the 15 px strip, the open chart gets the deal stages."""
    ctx.deals_open = False
    ctx.rank = None
    ctx.band_colors = None
    ctx.ever_extra = None
    ctx.label_hook = None
    ctx.strip_below = None
    ctx.flow_level = None
    ctx.form_map = None
    ctx.pipe_levels = None
    ctx.strip_px = 0
    ctx.min_band = None
    ctx.level_tips = None
    if ctx.deals is None or ctx.open_snap is None:
        return
    ctx.deal_counts = deal_month_counts(ctx)
    if (ctx.variant or {}).get("deals_open"):
        apply_open_chart(ctx)
    else:
        apply_collapsed_chart(ctx)


def apply_collapsed_chart(ctx: Context) -> None:
    """Turn this variant into the chart with the deal pipeline CLOSED.

    Closing the deal pipeline only folds its stages into ONE box per month ("Deal Pipeline"), it does not make the deals disappear:
    a company whose stage is a deal stage that month sits in that box, so its ribbon runs Opportunity > Deal Pipeline > Customer
    like every other ribbon. The box sits between Opportunity and Customer; the 15 px strip with the Open button stays
    under the Customer band.
    """
    from .settings import BAND_COLORS
    deals = ctx.deals
    K, NONE = ctx.K, ctx.NONE
    nlife, n_deal = len(ctx.BUCKET_KEYS), len(deals.stages)
    flow = nlife + n_deal                                    # the id of the one Deal Pipeline level (after every real deal stage)
    opp = ctx.BUCKET_KEYS.index("OPP")
    colors = deal_stage_colors(deals)
    ctx.flow_level = flow
    ctx.rank = list(ctx.order) + [ctx.order[opp] + 0.5]       # just above Opportunity, below every real deal stage and Customer
    ctx.labels = list(ctx.labels) + [s["name"] for s in deals.stages] + ["Deal Pipeline"]
    ctx.band_colors = list(BAND_COLORS) + [colors[s["id"]] for s in deals.stages] + ["#0f766e"]
    ctx.min_band = (nlife, 50)
    ctx.snap = np.where((ctx.open_snap >= nlife) & (ctx.open_snap != NONE), flow, ctx.open_snap)
    temp = _temporary_rows(ctx)
    kinds, order, pos = deal_kind_by_level(deals), ctx.order, ctx.deal_pos
    new_paths, extra = [], []
    for r, (c0, times, lvls) in enumerate(ctx.paths):
        i = ctx.all_idx[r]
        js = ctx.company_deals.get(i, [])
        ev = [] if i in temp else list(zip(times, lvls))
        n_life = len(ev)
        first = {}
        if js:
            here = [j for j in js if pos[j, K - 1] >= 0] or js
            pink = pick_pink(here, pos, K - 1, kinds, order)
            ev += [(t, flow) for t, _lv in deals.timeline[pink]]
            starts = [t for j in js for t, _lv in deals.timeline[j]]
            if starts:
                first[flow] = min(starts)
        tagged = [(t, 0 if p < n_life else 1, p, lv) for p, (t, lv) in enumerate(ev)]
        tagged.sort(key=lambda x: (x[0], x[1], x[2]))
        mt, ml = [], []
        for t, _, _, lv in tagged:
            if ml and ml[-1] == lv:
                continue
            mt.append(t)
            ml.append(lv)
        new_paths.append((c0, mt, ml))
        extra.append(first)
    ctx.paths = new_paths
    ctx.ever_extra = extra
    names = {s["id"]: s["name"] for s in deals.stages}
    names[flow] = "Deal Pipeline"
    deals_in, deals_ever = deal_box_counts(ctx, {s["id"]: [flow] for s in deals.stages})
    ctx.label_hook = _box_label_hook(names, nlife, deals_in, deals_ever, lambda text: text)


def pick_pink(here: list[int], pos, k: int, kinds: dict, order: list[int]) -> int:
    """The deal (a row number of the deals table) the company's pink line follows at month k."""
    first = here[0]
    if kinds.get(int(pos[first, k])) != "lost":
        return first
    best = None
    for j in here:
        lv = int(pos[j, k])
        if kinds.get(lv) == "open" and (best is None or order[lv] > order[int(pos[best, k])]):
            best = j
    return best if best is not None else first


# ---- what the page gets -----------------------------------------------------------------------------------------------
DEAL_DETAIL_FIELDS = ["Amount", "Deal owner", "Deal Type", "Priority", "Close Date", "Number of Sales Activities",
                      "Last Activity Date", "Next Activity Date", "Number of times contacted", "Deal Marketing Source",
                      "Deal Closed Lost Reason", "Closed Lost Reason Old", "Not Now Reason", "Closed Won Reason",
                      "Deal Description", "Deal Score", "Create Date"]
PIPE_COLORS = ["#2b6cb0", "#6b46c1", "#0f766e", "#b7791f", "#c05621", "#2c7a7b", "#97266d", "#4a5568", "#3182ce", "#805ad5",
               "#38a169"]
WON_COLOR = "#15803d"
LOST_COLOR = "#a0616a"


def _shade(hex_color: str, t: float) -> str:
    """Lighten a #rrggbb color: t = 0 keeps it, t = 1 is white."""
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
    r, g, b = (int(c + (255 - c) * t) for c in (r, g, b))
    return f"#{r:02x}{g:02x}{b:02x}"


def deal_stage_colors(deals) -> dict:
    """Box color of every deal stage: closed won green, closed lost muted red, the stages between in the pipeline's color."""
    out = {}
    for p, pipe in enumerate(deals.pipelines):
        base = PIPE_COLORS[p % len(PIPE_COLORS)]
        open_stages = [s for s in pipe["stages"] if s["kind"] == "open"]
        for s in pipe["stages"]:
            if s["kind"] == "won":
                out[s["id"]] = WON_COLOR
            elif s["kind"] == "lost":
                out[s["id"]] = LOST_COLOR
            else:
                t = 0.45 * (1 - open_stages.index(s) / max(1, len(open_stages) - 1)) if len(open_stages) > 1 else 0.1
                out[s["id"]] = _shade(base, t)
    return out


def _clean(value) -> str:
    text = "" if value is None else str(value).strip()
    return "" if text in ("0", "0.0", "0.00", "nan", "NaT") else text


NOW_DEAL_LEVELS = [1000, 1001, 1002]                      # pseudo levels of the popup's "Now ..." boxes: closed won, deal, closed lost
NOW_DEAL_NAMES = {"1000": "C/W", "1001": "Deal", "1002": "C/L"}


def now_levels(ctx: Context) -> dict:
    """CSV row -> the pseudo level of the popup's "Now ..." group, for companies with deals (others keep their level).

    A customer with a closed-won deal is C/W (a customer without one stays Customer). A company that is not a customer
    and not in Other, whose pink deal is open now, is Deal; one whose pink deal is closed lost, C/L. A company with a deal
    that is in Opportunity is therefore no longer plain Opp.
    """
    deals = ctx.deals
    if deals is None:
        return {}
    keys = ctx.BUCKET_KEYS
    CUST, OTHER = keys.index("CUSTOMER"), ctx.OTHER_LEVEL
    kinds, order, pos, K = deal_kind_by_level(deals), ctx.order, ctx.deal_pos, ctx.K
    out = {}
    for i, js in ctx.company_deals.items():
        life = ctx.cur_list[i]
        if life == OTHER:
            continue
        if life == CUST:
            if any(deals.won[j] is not None for j in js):
                out[i] = NOW_DEAL_LEVELS[0]
            continue
        here = [j for j in js if pos[j, K - 1] >= 0] or js
        kind = kinds.get(int(pos[pick_pink(here, pos, K - 1, kinds, order), K - 1]), "open")
        out[i] = NOW_DEAL_LEVELS[2] if kind == "lost" else NOW_DEAL_LEVELS[1]
    return out


def deal_page_data(ctx: Context) -> tuple[dict | None, dict]:
    """The deal part of the page data.

    Returns:
        ``(deal, row_deals)``: ``deal`` is the dict for ``DATA.deal`` (None without a deals export) and
        ``row_deals[csv row]`` the numbers of its deals in ``deal["deals"]``, oldest first.
    """
    deals = ctx.deals
    if deals is None:
        return None, {}
    epoch = pd.Timestamp("1970-01-01")
    day = lambda t: (t.normalize() - epoch).days   # noqa: E731
    d = deals.df
    kinds = deal_kind_by_level(deals)
    numbering = {j: n for n, j in enumerate(ctx.deal_idx)}
    row_deals = {i: [numbering[j] for j in js] for i, js in ctx.company_deals.items()}
    now = ctx.cfg.today
    cache = ctx.row_cache.setdefault("deal_static", {}) if ctx.row_cache is not None else {}   # deal -> the parts of its record that every version shares
    if "cols" not in cache:                                   # the export's columns as lists, taken once (a pandas cell lookup is slow)
        wanted = {"Record ID", "Deal Name", "Amount", "Deal owner", "Number of Sales Activities", "Next Activity Date",
                  "Next Meeting Start Time", *DEAL_DETAIL_FIELDS}
        cache["cols"] = {c: d[c].tolist() for c in wanted if c in d.columns}
        extras = pattern_columns(d.columns, DEAL_DETAIL_FIELDS)        # roll-up and marketing fields (settings.DETAIL_PATTERNS)
        cache["extra"] = extras
        cache["cols"].update({c: d[c].tolist() for c in extras})
    cols = cache["cols"]
    detail_names = [*DEAL_DETAIL_FIELDS, *cache["extra"]]

    def static_record(j: int) -> tuple[list, list]:
        """The first part (fields 0 to 10) and the last part (fields 12 to 14) of deal j's record; the middle one is its position row."""
        line = deals.timeline[j]
        entries = []
        seen = set()
        for t, lv in line:
            if lv not in seen:
                seen.add(lv)
                entries += [lv, day(t)]
        cur = line[-1][1] if line else -1
        pipe = next((p for p, pp in enumerate(deals.pipelines) if any(s["id"] == cur for s in pp["stages"])), -1)
        done = deals.won[j] or deals.lost[j]
        kind = kinds.get(cur, "open")
        quiet = 0
        if kind == "open":
            sales = _clean(cols["Number of Sales Activities"][j]) if "Number of Sales Activities" in cols else ""
            nxt = [_clean(cols[c][j]) for c in ("Next Activity Date", "Next Meeting Start Time") if c in cols]
            future = False
            for text in nxt:
                t = pd.to_datetime(text, errors="coerce")
                future = future or (not pd.isna(t) and pd.Timestamp(t) >= now)
            quiet = 0 if (sales or future) else 1
        extra = []
        for name in detail_names:
            if name in cols and _clean(cols[name][j]):
                extra += [name, _clean(cols[name][j])]
        head = [cols["Record ID"][j], cols["Deal Name"][j].strip(), deals.company_row[j], pipe, cur,
                day(deals.created[j]), day(done) if done is not None else -1, _clean(cols["Amount"][j]) if "Amount" in cols else "",
                _clean(cols["Deal owner"][j]) if "Deal owner" in cols else "", quiet, entries]
        return head, [extra, deals.how[j], kind]

    records = []
    for j in ctx.deal_idx:
        if j not in cache:
            cache[j] = static_record(j)
        head, tail = cache[j]
        records.append([*head, [int(v) for v in ctx.deal_pos[j]], *tail])
    colors = deal_stage_colors(deals)
    # for the Copy funnel button: per month and deal stage, how many companies / deals have ever been in the stage
    from bisect import bisect_left
    K = ctx.K
    co_first, de_first = {}, {}
    for i, js in ctx.company_deals.items():
        for j in js:
            seen = {}
            for t, lv in deals.timeline[j]:
                k0 = bisect_left(ctx.month_ends, t)
                if k0 < K and (lv not in seen or k0 < seen[lv]):
                    seen[lv] = k0
            for lv, k0 in seen.items():
                de_first[(lv, k0)] = de_first.get((lv, k0), 0) + 1
                if (i, lv) not in co_first or k0 < co_first[(i, lv)]:
                    co_first[(i, lv)] = k0
    co_cnt = {}
    for (_i, lv), k0 in co_first.items():
        co_cnt[(lv, k0)] = co_cnt.get((lv, k0), 0) + 1
    ever_co, ever_de = [], []
    for k in range(K):
        ever_co.append([sum(v for (lv, k0), v in co_cnt.items() if lv == s["id"] and k0 <= k) for s in deals.stages])
        ever_de.append([sum(v for (lv, k0), v in de_first.items() if lv == s["id"] and k0 <= k) for s in deals.stages])
    deal = {
        "everCompanies": ever_co, "everDeals": ever_de,
        "nLife": 7,
        "levels": [{"id": s["id"], "name": s["name"], "pipe": p, "kind": s["kind"], "color": colors[s["id"]]}
                   for p, pipe in enumerate(deals.pipelines) for s in pipe["stages"]],
        "pipes": [{"name": pipe["name"], "ids": [s["id"] for s in pipe["stages"]],
                   "color": PIPE_COLORS[p % len(PIPE_COLORS)]} for p, pipe in enumerate(deals.pipelines)],
        "order": [int(v) for v in ctx.order],
        "open": 1 if ctx.deals_open else 0,
        "flowLevel": ctx.flow_level,
        "pipeLevels": ctx.pipe_levels,                              # the open chart's summary box of every pipeline (None when closed)                                # the id of the closed chart's one Deal Pipeline box (None when open)
        "orphans": int(ctx.deals.summary.get("temporary", 0)),      # temporary companies (deals without a connected company)
        "counts": ctx.deal_counts,
        "deals": records,
        "fields": ["id", "name", "company", "pipe", "stage", "created", "closed", "amount", "owner", "quiet", "entries",
                   "pos", "extra", "how", "kind"],
    }
    return deal, row_deals
