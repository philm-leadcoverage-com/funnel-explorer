# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""Which companies are charted, each company's journey through the stages, and the month-end snapshots: steps 2 to 4."""
from __future__ import annotations

from bisect import bisect_right
from collections.abc import Sequence

import numpy as np
import pandas as pd

from .context import Context
from .settings import (
    COUNT_BACKFILL_AS_MOVE,
)


def deal_pipeline_level_now(ctx: Context, i: int) -> int:
    """The deal stage level the company is in during the latest month (a stage that is not Closed Lost), or -1.

    Needs the deals export; without it nobody is. Remembered in ``ctx.pipe_now``.
    """
    if ctx.open_snap is None or not ctx.deals:
        return -1
    if ctx.pipe_now is None:
        nlife = len(ctx.BUCKET_KEYS)
        kinds = {s["id"]: s["kind"] for s in ctx.deals.stages}
        last = ctx.open_snap[:, ctx.K - 1]
        ctx.pipe_now = {int(ctx.all_idx[r]): int(last[r]) for r in range(len(last))
                        if int(last[r]) >= nlife and kinds.get(int(last[r]), "lost") != "lost"}
    return ctx.pipe_now.get(i, -1)


def in_deal_pipeline_now(ctx: Context, i: int) -> bool:
    """Is the company in a deal pipeline stage in the latest month (a stage that is not Closed Lost)?"""
    return deal_pipeline_level_now(ctx, i) >= 0


def random_kind(ctx: Context, i: int) -> str:
    """Which Random button a company fits: ``"success"``, ``"qualified"`` or ``""`` (neither).

    This is the ONE rule behind the Random success and Random qualified lead buttons and behind the Show only
    successes and Show only qualified leads choices of the Show/Hide menu (see ``is_success_company`` and
    ``is_qualified_lead_company``): the company was created before RANDOM_CREATED_BEFORE and is not in Other now, and
    then either is NOW Opp, Customer or in a deal pipeline stage (not Closed Lost) and passed through MQL or SQL, or is NOW MQL or SQL and was a Subscriber or Lead.
    The answer does not depend on which companies are charted, so it is remembered in ``ctx.kind_cache``.
    """
    cache = ctx.kind_cache
    if cache is not None and i in cache:
        return cache[i]
    # The same for every company, so worked out once per run (this function is called for every company).
    consts = ctx.row_cache.get("kind_consts") if ctx.row_cache is not None else None
    if consts is None:
        keys = ctx.BUCKET_KEYS
        consts = (tuple(keys.index(k) for k in ("SUBSCRIBER", "LEAD", "MQL", "SQL", "OPP")), ctx.OTHER_LEVEL,
                  pd.Timestamp(ctx.cfg.random_before))
        if ctx.row_cache is not None:
            ctx.row_cache["kind_consts"] = consts
    (sub, lead, mql, sql, opp), other, before = consts
    current = ctx.cur_list[i]
    created = pd.Timestamp(ctx.created_list[i])
    kind = ""
    if created < before and current >= sub:
        backfill = None if COUNT_BACKFILL_AS_MOVE else ctx.BACKFILL
        events = stamped_events(i, ctx.stage_dates, ctx.STAGE_LEVEL, backfill)
        if current >= opp or in_deal_pipeline_now(ctx, i):
            if is_success_company(created, events, current, sub, mql, sql, other):
                kind = "success"
        elif is_qualified_lead_company(created, events, current, sub, lead, mql, sql, other):
            kind = "qualified"
    if cache is not None:
        cache[i] = kind
    return kind


def _split_by_start(ctx: Context) -> dict:
    """The part of step 2 that is the same for every version of the chart: which companies are charted, which go in the
    Pre bucket and which are left out (and why), decided by the start date alone. One vectorised pass over the stage
    dates instead of a Python loop over every company and stage."""
    start, labels, PRE_MIN, SQL_LEVEL = ctx.start, ctx.labels, ctx.PRE_MIN, ctx.SQL_LEVEL
    n = len(ctx.df)
    start64 = np.datetime64(pd.Timestamp(start))
    created = pd.DatetimeIndex(ctx.created_list).to_numpy()
    old = created < start64                                   # NaT compares False: a company with no Create Date counts as new
    stage_arrays = {s_: pd.DatetimeIndex(ctx.stage_dates[s_]).to_numpy() for s_ in ctx.STAGE_LEVEL}

    def any_stage(min_level: int, test) -> np.ndarray:
        hit = np.zeros(n, dtype=bool)
        for s_, lvl in ctx.STAGE_LEVEL.items():
            if lvl >= min_level:
                hit |= test(stage_arrays[s_])                 # NaT compares False in every test, so "never entered" is skipped
        return hit

    backfill = ctx.BACKFILL
    if COUNT_BACKFILL_AS_MOVE or backfill is None:
        real = lambda a: a >= start64                         # noqa: E731
    else:
        backfill64 = np.datetime64(pd.Timestamp(backfill))
        real = lambda a: (a >= start64) & (a != backfill64)   # noqa: E731  (a REAL move after the start, not the backfill stamp)
    hi_before = any_stage(PRE_MIN, lambda a: a < start64)     # already that high before the chart began
    hi_after = any_stage(PRE_MIN, real)
    early_sql = any_stage(SQL_LEVEL, lambda a: a < start64)   # a stage date before the start although the company is newer
    is_pre = old & hi_after & ~hi_before
    is_old_out = old & ~is_pre
    is_sql_out = ~old & early_sql
    why_before = f"Not in the chart: reached {labels[PRE_MIN]} or above before {start:%b %Y}"
    why_nomove = f"Not in the chart: created before {start:%b %Y} with no move to {labels[PRE_MIN]} or above after that date"
    why_sql = f"Not in the chart: reached {labels[SQL_LEVEL]} or above before {start:%b %Y}"
    skip = {int(i): (why_before if hi_before[i] else why_nomove) for i in np.flatnonzero(is_old_out)}
    skip.update({int(i): why_sql for i in np.flatnonzero(is_sql_out)})
    # every row has exactly one fate; the lists stay in row order, as the loop produced them
    return {
        "keep": np.flatnonzero(~old & ~early_sql).tolist(), "pre_keep": np.flatnonzero(is_pre).tolist(),
        "excl_old": np.flatnonzero(is_old_out).tolist(), "excl_sql": np.flatnonzero(is_sql_out).tolist(),
        "skip_reason": dict(sorted(skip.items())),
    }


def step2_filter_companies(ctx: Context) -> None:
    """STEP 2: FILTER.

    Goal of this step: decide WHICH companies appear on the chart.
    keep      -> created on/after START (the normal case).
    pre_keep  -> created BEFORE START but moved up to PRE_BUCKET_MIN_STAGE or higher only
    on/after START. They are drawn in the extra "Pre" box on the far left.
    everything else is left out, and skip_reason remembers WHY so the search box can
    explain it ("Not in the chart: ...").

    Args:
        ctx: The shared Context (see context.py). The step reads what earlier steps stored in it and
            adds its own results.
    """
    # --- values produced by earlier steps ---
    cfg, labels, start, SQL_LEVEL, PRE_MIN, cur_list = ctx.cfg, ctx.labels, ctx.start, ctx.SQL_LEVEL, ctx.PRE_MIN, ctx.cur_list

    print(f"[2/7] Filtering (created before {start:%Y-%m-%d}, or {labels[SQL_LEVEL]}+ before that date) ...")
    base = ctx.filter_cache.get("base") if ctx.filter_cache is not None else None
    if base is None:                                          # the split does not depend on the Show/Hide choices: do it once
        base = _split_by_start(ctx)
        if ctx.filter_cache is not None:
            ctx.filter_cache["base"] = base
    keep, pre_keep, excl_old, excl_sql = list(base["keep"]), list(base["pre_keep"]), base["excl_old"], base["excl_sql"]
    n_old, n_sql_early = len(excl_old), len(excl_sql)
    skip_reason = dict(base["skip_reason"])                   # row index -> why a company is not in the chart
    # Two summary lines: how the companies created before the start were handled, and what was removed after it.
    print(f"      Created before start: {n_old + len(pre_keep):,}, of which "
          f"{len(pre_keep):,} moved to {labels[PRE_MIN]}+ only after start ({cfg.pre_name}) and "
          f"{n_old:,} are left out")
    print(f"      Created on/after start: {len(keep):,}; {n_sql_early:,} more removed "
          f"({labels[SQL_LEVEL]}+ before start)")
    # all_idx = the CSV row numbers that will be charted. Order matters: first all the normal
    # companies, then the Pre-bucket companies. pre_mask (step 3) relies on this order.
    n_excluded_default = len(excl_old) + len(excl_sql)        # the companies the chart leaves out unless the Excluded switch is off
    print(f"      {n_excluded_default:,} companies in the export are excluded from the chart")

    # --- the Show/Hide choices that change WHICH companies are charted (one chart is built for each combination) ---
    # show_excluded: the excluded companies join the chart (old ones in the Pre bucket, the others as normal companies);
    # hide_pre: the Pre bucket is left out; hide_other: the companies that are in Other now are left out.
    variant = ctx.variant or {}
    excluded_set = set(excl_old) | set(excl_sql)
    if variant.get("show_excluded"):
        keep = keep + excl_sql
        pre_keep = pre_keep + excl_old
        for i in excluded_set:
            skip_reason.pop(i, None)                          # these are charted now
    if variant.get("hide_pre"):
        for i in pre_keep:
            skip_reason[i] = f"Hidden by Show/Hide: starts in {cfg.pre_name}"
        pre_keep = []
    if variant.get("hide_other"):
        other = ctx.OTHER_LEVEL
        for i in keep + pre_keep:
            if cur_list[i] == other:
                skip_reason[i] = "Hidden by Show/Hide: in Other now"
        keep = [i for i in keep if cur_list[i] != other]
        pre_keep = [i for i in pre_keep if cur_list[i] != other]
    if ctx.deals is not None:
        # Deal-only companies (deals with no connected company) are drawn only in the deal stages of the OPEN deal pipeline, and
        # only when "Show deal-only companies" is on. Whatever their Create Date, they are then charted as normal companies.
        temp = _temporary_rows(ctx)
        if temp:
            show_temp = bool(variant.get("orphans"))
            keep = [i for i in keep if i not in temp]
            pre_keep = [i for i in pre_keep if i not in temp]
            for i in sorted(temp):
                if show_temp:
                    skip_reason.pop(i, None)
                    keep.append(i)
                else:
                    skip_reason[i] = "Hidden by Show/Hide: a deal-only company (a deal with no connected company)"
    only = variant.get("only")
    if only in ("deals", "won"):                              # Show only companies with deals / with closed-won deals
        has = _companies_with_deals(ctx, won_only=(only == "won"))
        why = ("Hidden by Show/Hide: no closed-won deal" if only == "won" else "Hidden by Show/Hide: no deal")
        for i in keep + pre_keep:
            if i not in has:
                skip_reason[i] = why
        keep = [i for i in keep if i in has]
        pre_keep = [i for i in pre_keep if i in has]
    elif only:                                                # Show only successes / qualified leads (same rule as Random)
        wanted = {"success", "qualified"} if only == "both" else {only}
        why = {"success": "Hidden by Show/Hide: not a success", "qualified": "Hidden by Show/Hide: not a qualified lead",
               "both": "Hidden by Show/Hide: not a success or a qualified lead"}[only]
        for i in keep + pre_keep:
            if random_kind(ctx, i) not in wanted:
                skip_reason[i] = why
        keep = [i for i in keep if random_kind(ctx, i) in wanted]
        pre_keep = [i for i in pre_keep if random_kind(ctx, i) in wanted]
    all_idx = keep + pre_keep
    n_shown_excluded = sum(1 for i in all_idx if i in excluded_set)     # excluded companies that are in this chart
    n_pre = len(pre_keep)                                     # how many companies are in the Pre bucket
    n_excluded = 0 if variant.get("show_excluded") else n_excluded_default   # the note "N more in HubSpot excluded"
    print(f"      Charting {len(all_idx):,} companies ({n_pre:,} in {cfg.pre_name})")

    # --- values handed to the later steps ---
    ctx.update(
        all_idx=all_idx, keep=keep, n_excluded=n_excluded, n_excluded_default=n_excluded_default,
        n_excluded_shown=max(n_shown_excluded, 0),
        n_pre=n_pre, pre_keep=pre_keep, skip_reason=skip_reason,
    )


def _temporary_rows(ctx: Context) -> set:
    """CSV rows of the temporary companies (made from deals that match no company, see ``add_temp_companies``)."""
    cache = ctx.filter_cache if ctx.filter_cache is not None else {}
    if "temp" not in cache:                                   # the same for every version of the chart
        df = ctx.df
        col = df["Temporary company"].tolist() if "Temporary company" in df.columns else []
        cache["temp"] = {int(i) for i, v in enumerate(col) if isinstance(v, str) and v.strip()}
    return cache["temp"]


def _companies_with_deals(ctx: Context, won_only: bool = False) -> set:
    """CSV rows of the companies that have at least one deal (or at least one closed-won deal)."""
    deals = ctx.deals
    if deals is None:
        return set()
    out = set()
    for j, i in enumerate(deals.company_row):
        if i is not None and i >= 0 and (not won_only or deals.won[j]):
            out.add(int(i))
    return out


def step3_build_stage_paths(ctx: Context) -> None:
    """STEP 3: BUILD EACH COMPANY'S STAGE PATH (same rules as the line chart).

    Goal of this step: for every charted company build its JOURNEY, a short list of
    (moment, stage level) points, for example:
    [(2025-06-26, 1), (2025-12-02, 2), (2026-08-17, 4)]
    = Subscriber from creation, Lead from 2 Dec, SQL from 17 Aug.
    (Levels: 0 Other, 1 Subscriber, 2 Lead, 3 MQL, 4 SQL, 5 Opp, 6 Customer.)
    Rules:
    * every stage-entry date is an "event";
    * events on the same day as creation count as "at creation";
    * events at exactly the same instant are collapsed into one point (the company's
    current stage if it is among them, otherwise the highest stage), because HubSpot
    stamps all skipped stages with the same minute when a record jumps ahead;
    * a company created ABOVE Subscriber first appears in Subscriber and "rises" at once, so the chart shows it
    arriving from below (a company created in Other starts in Other: it was never a Subscriber).

    Args:
        ctx: The shared Context (see context.py). The step reads what earlier steps stored in it and
            adds its own results.
    """
    # --- values produced by earlier steps ---
    (
        OTHER_LEVEL, STAGE_LEVEL, SUB_LEVEL, all_idx, created_list, cur_list, keep, n_pre, stage_dates,
    ) = (
        ctx.OTHER_LEVEL, ctx.STAGE_LEVEL, ctx.SUB_LEVEL, ctx.all_idx, ctx.created_list, ctx.cur_list, ctx.keep,
        ctx.n_pre, ctx.stage_dates,
    )

    print("[3/7] Building stage journeys ...")
    paths = []                                                # one tuple per charted company (same order as all_idx)
    cache = ctx.path_cache if ctx.path_cache is not None else {}   # a company's journey is the same in every version
    for i in all_idx:
        if i in cache:
            paths.append(cache[i])
            continue
        c0 = pd.Timestamp(created_list[i])
        cur_i = cur_list[i]                                   # level of the CURRENT stage
        events = []                                           # list of (moment, level)
        for s, lvl in STAGE_LEVEL.items():
            v = stage_dates[s][i]
            if v == v:                                        # not NaT (NaT never equals itself; cheaper than pd.isna)
                t = pd.Timestamp(v)
                if t.normalize() <= c0.normalize():  # pyright: ignore[reportAttributeAccessIssue]  (neither is ever NaT here)
                    t = c0                                    # same day (or earlier) as creation = "at creation"
                events.append((t, lvl))
        if not events:
            # No stage dates at all: the only thing known is the current stage, assumed to hold
            # from the day the company was created.
            events = [(c0, max(cur_i, 0))]
        # Collapse events that share an exact timestamp into ONE level per moment.
        groups = {}                                           # moment -> list of levels at that moment
        for t, lvl in events:
            groups.setdefault(t, []).append(lvl)
        pts = []                                              # chronological (moment, level) points
        for t in sorted(groups):
            lvls = groups[t]
            # if the company's current stage is one of the tied stages use it, otherwise the highest
            lvl = cur_i if cur_i in lvls else max(lvls)
            if not pts or pts[-1][1] != lvl:                  # skip a point that repeats the previous level
                pts.append((t, lvl))
        first_t, first_l = pts[0]
        if first_t == c0 and first_l == OTHER_LEVEL:
            path = [(c0, first_l)] + pts[1:]                  # created in Other: it starts there, it was never a Subscriber
        elif first_t == c0:
            path = [(c0, SUB_LEVEL)]                          # start in Subscriber ...
            if first_l > SUB_LEVEL:
                path.append((c0, first_l))                    # ... and rise immediately if it started higher
            path += pts[1:]
        else:
            path = [(c0, first_l)] + pts[1:]                  # first stage date is later than creation: start there
        # Store: creation date, list of moments, list of levels. (Two parallel lists make the
        # binary search in step 4 simple.)
        cache[i] = journey = (c0, [p[0] for p in path], [p[1] for p in path])
        paths.append(journey)
    print(f"      {len(paths):,} journeys built")
    # pre_mask[r] is True when charted company number r belongs to the Pre bucket. It works
    # because all_idx = keep + pre_keep (normal companies first, Pre companies last).
    pre_mask = np.array([False] * len(keep) + [True] * n_pre)

    # --- values handed to the later steps ---
    ctx.update(
        paths=paths, pre_mask=pre_mask,
    )


def step4_snapshot_each_month(ctx: Context) -> None:
    """STEP 4: SNAPSHOT EVERY COMPANY'S STAGE AT THE END OF EACH MONTH.

    Goal of this step: build a table "snap" with one row per charted company and one column
    per month. Each cell is the company's stage LEVEL (0..6) at the end of that month, or
    NONE (-1) if the company did not exist yet. The Sankey ribbons are made by comparing
    two neighbouring columns of this table.

    Args:
        ctx: The shared Context (see context.py). The step reads what earlier steps stored in it and
            adds its own results.
    """
    # --- values produced by earlier steps ---
    cfg = ctx.cfg
    paths, start = ctx.paths, ctx.start

    print("[4/7] Taking month-end snapshots ...")
    month_ends = []                                           # the moment each month's snapshot is taken
    m = start                                                 # m walks forward one month at a time
    while m <= cfg.today:
        # the last minute of m's month (23:59 on the last day)
        end_of_month = (m + pd.offsets.MonthEnd(0)).replace(hour=23, minute=59)
        # the current (unfinished) month is cut off at "now", so the last column means "to date"
        month_ends.append(min(end_of_month, cfg.today + pd.Timedelta(hours=23, minutes=59)))
        m = m + pd.offsets.MonthBegin(1)                      # jump to the first day of the next month
    # Column labels such as "Dec 2025". The unfinished last month (the month so far) is labelled like any other.
    col_labels = [f"{t:%b %Y}" for t in month_ends]
    K = len(month_ends)                                       # number of month columns

    NONE = -1   # company does not exist yet at that snapshot
    # Start with "does not exist" everywhere, then fill in the stage where the company exists.
    snap = np.full((len(paths), K), NONE, dtype=int)
    for r, (c0, times, lvls) in enumerate(paths):             # r = row in snap, one per company
        for k, me in enumerate(month_ends):                   # k = month column, me = month end moment
            if c0 > me:
                continue                                      # not created yet by the end of this month
            # bisect_right(times, me) - 1 = index of the LAST journey point at or before month end
            idx = bisect_right(times, me) - 1
            snap[r, k] = lvls[max(idx, 0)]                    # max(...,0) guards the (rare) idx = -1
    # Drop empty months at the very start (e.g. a start date before the first company was
    # created). An empty column would have no boxes to link to and would only add blank space.
    first_k = next((k for k in range(K) if (snap[:, k] != NONE).any()), 0)
    if first_k:                               # months before the first company exists are left out
        print(f"      Skipping {first_k} empty month(s) at the start: {', '.join(col_labels[:first_k])}")
        # Cut the same number of months off all three month lists, so they stay in step with each other.
        month_ends = month_ends[first_k:]
        col_labels = col_labels[first_k:]
        snap = snap[:, first_k:]
        K = len(month_ends)                               # the new number of months
    print(f"      {K} snapshots: {col_labels[0]} to {col_labels[-1]}")
    for k in range(K):                                    # one console line per month: how many companies exist then
        print(f"      {col_labels[k]:>22}: {int((snap[:, k] != NONE).sum()):>7,} companies")

    # --- values handed to the later steps ---
    ctx.update(
        K=K, NONE=NONE, col_labels=col_labels,
        month_ends=month_ends, snap=snap,
    )



def stamped_events(i: int, stage_dates: dict, stage_level: dict, backfill: pd.Timestamp | None) -> list[tuple[pd.Timestamp, int]]:
    """Return the dated stage entries of one company as (moment, level), oldest first.

    This is the company's own "Date entered ..." list. A date at the HubSpot backfill moment is not a real move,
    so it is left out (``backfill`` None keeps everything). Unlike the journey used for the chart, stages stamped at
    the same instant are NOT merged here: a company that HubSpot moved from Lead straight to Opp usually carries an
    MQL and an SQL date too (all equal to the Opp date), and those stamps show it passed through them.

    Args:
        i: The CSV row number of the company.
        stage_dates: stage name -> list with one date (or NaT) per CSV row (from the loader).
        stage_level: stage name -> level (from the loader).
        backfill: The HubSpot backfill stamp, or None.
    """
    events = []
    for name, level in stage_level.items():
        value = stage_dates[name][i]
        if value != value:                                    # NaT
            continue
        moment = pd.Timestamp(value)
        if backfill is not None and moment == backfill:
            continue
        events.append((moment, level))
    events.sort()
    return events


def starting_level(created: pd.Timestamp, events: Sequence[tuple[pd.Timestamp, int]], current: int, sub: int) -> int | None:
    """Return the stage a company started in, or None when its dates say nothing about it.

    Stage dates on the day of creation (or earlier) mean it was created in that stage; when several are stamped that
    day the company's current stage wins if it is one of them, otherwise the highest (the same rule as the chart's
    journeys). When the first date is LATER than creation, the company sat in an unrecorded stage first, which is
    taken to be Subscriber (HubSpot's usual starting stage).
    """
    if not events:
        return None
    day = created.normalize()
    at_creation = [level for moment, level in events if moment.normalize() <= day]
    if at_creation:
        return current if current in at_creation else max(at_creation)
    return sub


def is_success_company(created: pd.Timestamp, events: Sequence[tuple[pd.Timestamp, int]], current: int, sub: int,
                       mql: int, sql: int, other: int | None = None) -> bool:
    """Say whether a company is a "success story" for the Random success button.

    The caller checks that the company is NOW in the Opp or Customer bucket and was created early enough. This
    function checks the history, which has to
      * START below MQL (as a Subscriber or Lead, not created at MQL or SQL),
      * PASS THROUGH AT LEAST ONE of MQL or SQL: the company has a real "Date entered" for MQL or for SQL (one is
        enough, they need not be in a row, and a date equal to the date it entered Opp counts), and
      * NOT be in Other now. A visit to Other and back is fine.

    Examples (levels: 0 Other, 1 Subscriber, 2 Lead, 3 MQL, 4 SQL, 5 Opp, 6 Customer):
        Lead 1 May, MQL 3 May, Opp 9 May                 -> True
        Lead 1 May, MQL, SQL and Opp all on 9 Jun        -> True  (the MQL and SQL dates show it passed through)
        Subscriber, then Opp with no MQL or SQL date     -> False (jumped over both)
        Created at MQL, later Opp                        -> False (started at MQL)
        Everything stamped only at the backfill moment   -> False (not a real move)

    Args:
        created: The company's Create Date.
        events: Its real stage entries (see ``stamped_events``).
        current: The level of its current stage.
        sub: The level of the Subscriber bucket.
        mql: The level of the MQL bucket.
        sql: The level of the SQL bucket.
        other: The level of the Other bucket (None = there is none).
    """
    if other is not None and current == other:
        return False                                           # it is in Other now
    start = starting_level(created, events, current, sub)
    if start is None or start >= mql:
        return False
    return any(level in (mql, sql) for _, level in events)


def is_qualified_lead_company(created: pd.Timestamp, events: Sequence[tuple[pd.Timestamp, int]], current: int, sub: int,
                              lead: int, mql: int, sql: int, other: int | None = None) -> bool:
    """Say whether a company fits the Random qualified lead button.

    The company is NOW in MQL or SQL and, BEFORE that, was a Subscriber or a Lead. The caller checks the created-before
    date. A company created straight at MQL or SQL does not qualify (it was never a Subscriber or Lead), and visits to
    Other do not matter.

    Examples (levels: 0 Other, 1 Subscriber, 2 Lead, 3 MQL, 4 SQL, 5 Opp, 6 Customer):
        Lead 1 May, MQL 3 May, current MQL               -> True
        Created as Subscriber, MQL 9 Jun, current SQL    -> True
        Current Opp                                      -> False (not in MQL or SQL now)
        Created at MQL                                   -> False
    """
    if current not in (mql, sql):
        return False
    start = starting_level(created, events, current, sub)
    if start is None or start >= mql:
        return False
    return start in (sub, lead) or any(level in (sub, lead) for _, level in events)
