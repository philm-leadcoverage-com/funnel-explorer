# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""The deals export: reading it, ordering pipelines and stages, matching deals to companies, temporary companies.

The deal pipeline sits between Opportunity and Customer in the chart. This module only works out the DATA (which deal belongs to
which company, which stages exist in which order, when each deal entered each stage); step 4b in ``dealflow.py`` turns that
into month-end positions and ``search_index.py`` hands it to the page.

A deals export normally has no company column, so deals are matched to companies with, in this order:
  1. a company association column when the export has one ("Associated Company IDs" and similar, the exact link),
  2. the deal's "Company name" (exact match, ignoring capitals and spaces),
  3. the deal's own name equal to a company name,
  4. the domain of the contact's e-mail address equal to a company's domain (free mail domains are ignored),
  5. the deal's Create Date equal to exactly one company's "First Deal Created Date" (and to no other deal's).
A deal that matches nothing belongs to a TEMPORARY company named after the deal (see ``add_temp_companies``).
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from functools import cache

import numpy as np
import pandas as pd

from .settings import DEAL_PIPELINE_ORDER, DEAL_STAGE_ORDER, TEMP_COMPANIES_FOR_DEALS

FREE_MAIL = {"gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "msn.com", "icloud.com",
             "me.com", "aol.com", "naver.com", "qq.com", "163.com", "126.com", "proton.me", "protonmail.com", "gmx.com",
             "yandex.com", "mail.com", "walla.co.il", "yahoo.co.uk", "hotmail.co.uk", "outlook.co.il"}
GENERIC_DEAL_NAMES = {"", "new deal", "- new deal", "pre-sales deal from form submission"}
STAGE_ENTERED = re.compile(r'^Date entered "(.+)"$')
PRIMARY_ID_COLUMNS = ("associated company ids (primary)", "primary associated company id")      # the deal's primary company: tried first
ASSOCIATION_ID_COLUMNS = ("associated company ids", "associated company id")
ASSOCIATION_NAME_COLUMNS = ("associated company", "associated company name", "primary associated company")


@cache
def norm(text: object) -> str:
    """A name for comparing: lower case, one space between words, nothing else."""
    return re.sub(r"\s+", " ", str(text or "").strip().lower())


@dataclass
class Deals:
    """Everything the later steps need to know about the deals."""

    df: pd.DataFrame                                            # one row per deal (the columns used below)
    pipelines: list[dict] = field(default_factory=list)         # bottom to top: {"name", "stages": [stage dict]}
    stages: list[dict] = field(default_factory=list)            # every stage, bottom to top: {pipe, name, kind, id}
    stage_of: dict = field(default_factory=dict)                # (pipeline name, stage name) -> level id
    company_row: list = field(default_factory=list)             # per deal: CSV row of its company (-1 = none yet)
    how: list = field(default_factory=list)                     # per deal: how it was matched
    timeline: list = field(default_factory=list)                # per deal: [(timestamp, level id), ...] oldest first
    created: list = field(default_factory=list)                 # per deal: Timestamp
    won: list = field(default_factory=list)                     # per deal: Timestamp it closed won (or None)
    lost: list = field(default_factory=list)                    # per deal: Timestamp it closed lost (or None)
    summary: dict = field(default_factory=dict)                 # numbers printed after loading


def _split_stage_column(inner: str, pipes: dict) -> tuple[str, str] | None:
    """``Closed Won (The End) (Post-Sales & Implementation Pipeline)`` -> (pipeline, stage)."""
    text = re.sub(r"\s+\)\s*$", ")", inner.strip())
    for pipe_norm in sorted(pipes, key=len, reverse=True):
        tail = "(" + pipes[pipe_norm] + ")"
        if text.endswith(tail):
            return pipes[pipe_norm], text[: -len(tail)].strip()
    return None


def _order_stages(names: list[str], entries: dict, created: dict, pipe: str) -> list[str]:
    """The non-closed stages of a pipeline, lowest first, from the order deals actually entered them.

    For every pair of stages the deals that entered both vote on which came first; stages are ranked by the votes they win,
    and a stage no deal shared with another is placed by the typical number of days after the deal was created.
    """
    forced = [s for s in DEAL_STAGE_ORDER.get(pipe, []) if s in names]
    rest = [s for s in names if s not in forced]
    wins = Counter()
    for stage_a in rest:
        for stage_b in rest:
            if stage_a == stage_b:
                continue
            before = after = 0
            for times in entries.values():
                if stage_a in times and stage_b in times:
                    if times[stage_a] < times[stage_b]:
                        before += 1
                    elif times[stage_a] > times[stage_b]:
                        after += 1
            wins[stage_a] += (before > after) - (before < after)
    offsets = {}
    for stage in rest:
        days = [(times[stage] - created[deal]).total_seconds() / 86400 for deal, times in entries.items()
                if stage in times and deal in created]
        offsets[stage] = float(np.median(days)) if days else 0.0
    rest.sort(key=lambda s: (-wins[s], offsets[s], s))
    return forced + rest


def _pipeline_rank(name: str, count: int) -> tuple:
    """Bottom to top: pre-sales pipelines, then the other pipelines (small first), then post-sales / success pipelines."""
    low = name.lower()
    if low in [p.lower() for p in DEAL_PIPELINE_ORDER]:
        return (1, [p.lower() for p in DEAL_PIPELINE_ORDER].index(low), 0)
    if "pre" in low and "sales" in low:
        return (0, 0, -count)
    if any(word in low for word in ("post", "success", "implementation", "onboarding", "renewal", "support")):
        return (3, 0, count)
    return (2, 0, count)


def load_deals(path: str, companies: pd.DataFrame, today: pd.Timestamp) -> Deals:
    """Read the deals export and work out pipelines, stages, stage histories and the matching company of every deal.

    Args:
        path: The deals CSV.
        companies: The companies table (``ctx.df``) the deals are matched against.
        today: The run date (a deal with no dates at all is placed here).

    Returns:
        A ``Deals`` object. Deals whose company could not be found have ``company_row`` -1 (``add_temp_companies``
        gives them one).
    """
    raw = pd.read_csv(path, dtype=str, keep_default_na=False, low_memory=False)
    raw.columns = [str(c).strip() if not str(c).startswith("Date entered") else str(c).strip() for c in raw.columns]
    need = ["Record ID", "Deal Name", "Pipeline", "Deal Stage", "Create Date"]
    missing = [c for c in need if c not in raw.columns]
    if missing:
        raise SystemExit(f"The deals CSV is missing these HubSpot columns: {missing}")
    d = raw.copy()
    d["Pipeline"] = d["Pipeline"].str.strip()
    d["Deal Stage"] = d["Deal Stage"].str.strip()
    pipes = {norm(p): p for p in d["Pipeline"].unique() if p}
    n = len(d)

    def when(value: str) -> pd.Timestamp | None:
        t = pd.to_datetime(value, errors="coerce")
        return None if pd.isna(t) else pd.Timestamp(t)

    def when_column(col: str) -> list:
        """Every cell of a column as a Timestamp or None. One vectorised parse; a cell the bulk parse rejects (mixed
        formats) is retried on its own, so the result is the same as parsing cell by cell."""
        values = d[col].tolist()
        if not any(values):
            return [None] * n
        try:
            parsed = pd.to_datetime(d[col], errors="coerce")
            out = [None if pd.isna(t) else t for t in parsed]
        except (ValueError, TypeError):
            return [when(v) for v in values]
        return [t if (t is not None or not v) else when(v) for t, v in zip(out, values, strict=True)]

    # --- stage columns: (pipeline, stage) -> column --------------------------------------------------------------------
    stage_col = {}
    for col in d.columns:
        m = STAGE_ENTERED.match(col)
        if m:
            parts = _split_stage_column(m.group(1), pipes)
            if parts:
                stage_col[parts] = col
    # current stage text is "Closed Won (The End)" -> the stage name without the pipeline; some exports write it with a
    # trailing emoji, so stages are compared without surrounding spaces only
    created = when_column("Create Date")
    won_flag = d["Is Closed Won"].str.lower().eq("true") if "Is Closed Won" in d else pd.Series([False] * n)
    lost_flag = d["Is closed lost"].str.lower().eq("true") if "Is closed lost" in d else pd.Series([False] * n)

    # --- the history of every deal: stage -> first entered ----------------------------------------------------------
    hist: list[dict] = []
    pipe_of = d["Pipeline"].tolist()
    stage_now = d["Deal Stage"].tolist()
    col_times = {key: when_column(col) for key, col in stage_col.items()}
    cur_dates = when_column("Date entered current stage") if "Date entered current stage" in d else [None] * n
    first_match: dict = {}                                     # (pipeline, normalised stage) -> the stage column's own name
    for (p, s) in stage_col:
        first_match.setdefault((p, norm(s)), s)
    for i in range(n):
        pipe = pipe_of[i]
        # Every stage the deal has a date for, in ANY pipeline: a deal that moved from one pipeline to another (for example
        # from a pre-sales to a sales pipeline) keeps the dates of its earlier pipeline, so its journey crosses pipelines.
        times = {key: ts[i] for key, ts in col_times.items() if ts[i] is not None}
        cur = stage_now[i]
        cur_date = cur_dates[i]
        # the current stage always counts (its column may have no value, or the stage text differs a little)
        match = first_match.get((pipe, norm(cur)), cur)
        if (pipe, match) not in times and (cur_date or created[i]):
            times[(pipe, match)] = cur_date or created[i]
        hist.append(times)

    # --- stages per pipeline: only stages some deal sits in or passed through ------------------------------------------
    won_l, lost_l = won_flag.tolist(), lost_flag.tolist()
    by_pipe_stage = defaultdict(set)
    kind_votes = defaultdict(Counter)
    for i in range(n):
        for (p_, stage) in hist[i]:
            by_pipe_stage[p_].add(stage)
        cur = norm(stage_now[i])
        match = next((s for (p_, s) in hist[i] if p_ == pipe_of[i] and norm(s) == cur), stage_now[i])
        if won_l[i]:
            kind_votes[(pipe_of[i], match)]["won"] += 1
        elif lost_l[i]:
            kind_votes[(pipe_of[i], match)]["lost"] += 1

    def kind_of(pipe: str, stage: str) -> str:
        votes = kind_votes.get((pipe, stage))
        if votes:
            return votes.most_common(1)[0][0]
        low = norm(stage)
        if re.search(r"closed.?won|\bwon\b", low):
            return "won"
        if re.search(r"closed.?lost|\blost\b", low):
            return "lost"
        return "open"

    entries_by_pipe: dict = defaultdict(dict)                  # pipeline -> deal -> {stage: first entered}
    for i, times in enumerate(hist):
        for (p_, s), t in times.items():
            entries_by_pipe[p_].setdefault(i, {})[s] = t
    counts = Counter(d["Pipeline"])
    pipe_names = sorted((p for p in by_pipe_stage if p), key=lambda p: _pipeline_rank(p, counts[p]))
    deals = Deals(df=d)
    level_id = 7                                               # lifecycle levels are 0..6; deal stages follow
    for pipe in pipe_names:
        names = sorted(by_pipe_stage[pipe])
        lost = [s for s in names if kind_of(pipe, s) == "lost"]
        won = [s for s in names if kind_of(pipe, s) == "won"]
        mid = [s for s in names if s not in lost and s not in won]
        entries = entries_by_pipe.get(pipe, {})
        created_map = {i: created[i] for i in entries if created[i] is not None}
        ordered = lost + _order_stages(mid, entries, created_map, pipe) + won
        stage_dicts = []
        for s in ordered:
            sd = {"id": level_id, "pipe": pipe, "name": s, "kind": kind_of(pipe, s)}
            stage_dicts.append(sd)
            deals.stages.append(sd)
            deals.stage_of[(pipe, s)] = level_id
            level_id += 1
        deals.pipelines.append({"name": pipe, "stages": stage_dicts})

    # --- per deal: timeline, created, won / lost dates ---------------------------------------------------------------
    kinds = {st["id"]: st["kind"] for st in deals.stages}
    for i in range(n):
        line = sorted((t, deals.stage_of[key]) for key, t in hist[i].items() if key in deals.stage_of)
        start = created[i] or (line[0][0] if line else today)
        if line and line[0][0] < start:
            start = line[0][0]
        deals.created.append(start)
        deals.timeline.append(line)
        w = next((t for t, lv in line if kinds.get(lv) == "won"), None)
        lo = next((t for t, lv in line if kinds.get(lv) == "lost"), None)
        deals.won.append(w)
        deals.lost.append(lo)

    _match_companies(deals, companies)
    return deals


def _match_companies(deals: Deals, companies: pd.DataFrame) -> None:
    """Fill ``deals.company_row`` and ``deals.how`` (see the module text for the order of the rules)."""
    d = deals.df
    n = len(d)
    deals.company_row = [-1] * n
    deals.how = [""] * n
    by_id = {str(v).strip(): i for i, v in enumerate(companies["Record ID"].astype(str))}
    by_name = defaultdict(list)
    for i, v in enumerate(companies["Company name"].fillna("")):
        if str(v).strip():
            by_name[norm(v)].append(i)
    by_domain = defaultdict(list)
    domain_col = next((c for c in ("Company Domain Name", "Company domain name") if c in companies.columns), None)
    if domain_col:
        for i, raw_domain in enumerate(companies[domain_col].fillna("")):
            v = str(raw_domain).strip().lower().removeprefix("www.")
            if v:
                by_domain[v].append(i)
    by_first_deal = defaultdict(list)
    if "First Deal Created Date" in companies.columns:
        first_deal = companies["First Deal Created Date"].fillna("")
        try:
            parsed = pd.to_datetime(first_deal, errors="coerce")
        except (ValueError, TypeError):
            parsed = first_deal.map(lambda v: pd.to_datetime(v, errors="coerce"))
        for i, (bulk, v) in enumerate(zip(parsed, first_deal, strict=True)):
            t = pd.to_datetime(v, errors="coerce") if (pd.isna(bulk) and v) else bulk   # rejected by the bulk parse: retry alone
            if not pd.isna(t):
                by_first_deal[pd.Timestamp(t)].append(i)
    create_counts = Counter(deals.created)

    def pick(rows: list[int]) -> int:
        return rows[0] if len(rows) == 1 else -1

    cols = {c.lower(): c for c in d.columns}
    id_col = next((cols[c] for c in ASSOCIATION_ID_COLUMNS if c in cols), None)
    primary_col = next((cols[c] for c in PRIMARY_ID_COLUMNS if c in cols), None)
    exact_only = bool(id_col or primary_col)         # the export carries HubSpot's own links: a deal with none is not guessed at
    name_col = next((cols[c] for c in ASSOCIATION_NAME_COLUMNS if c in cols), None)
    col_list = {c: d[c].tolist() for c in {primary_col, id_col, name_col, "Company name", "Deal Name", "email"} if c in d.columns}
    company_name_l, deal_name_l, email_l = col_list.get("Company name"), col_list["Deal Name"], col_list.get("email")
    name_l = col_list.get(name_col)
    token_split = re.compile(r"[;,\s]+").split
    for i in range(n):
        row = -1
        how = ""
        for col, label in ((primary_col, "association (primary)"), (id_col, "association")):
            if col and row < 0:
                for token in token_split(str(col_list[col][i])):
                    if token.strip() in by_id:
                        row, how = by_id[token.strip()], label
                        break
        if exact_only:
            deals.company_row[i] = row
            deals.how[i] = how
            continue
        if row < 0 and name_col:
            r = pick(by_name.get(norm(name_l[i]), []))
            if r >= 0:
                row, how = r, "association name"
        if row < 0 and company_name_l is not None and company_name_l[i].strip():
            r = pick(by_name.get(norm(company_name_l[i]), []))
            if r >= 0:
                row, how = r, "company name"
        if row < 0 and norm(deal_name_l[i]) not in GENERIC_DEAL_NAMES:
            r = pick(by_name.get(norm(deal_name_l[i]), []))
            if r >= 0:
                row, how = r, "deal name"
        if row < 0 and email_l is not None and "@" in email_l[i]:
            dom = email_l[i].split("@")[-1].strip().lower()
            if dom and dom not in FREE_MAIL:
                r = pick(by_domain.get(dom, []))
                if r >= 0:
                    row, how = r, "e-mail domain"
        if row < 0 and create_counts[deals.created[i]] == 1:
            r = pick(by_first_deal.get(deals.created[i], []))
            if r >= 0:
                row, how = r, "first deal date"
        deals.company_row[i] = row
        deals.how[i] = how
    deals.summary = {"deals": n, "matched": sum(1 for r in deals.company_row if r >= 0), "by": dict(Counter(h for h in deals.how if h))}


def add_temp_companies(deals: Deals, df: pd.DataFrame, opp_col: str | None, cust_col: str | None) -> pd.DataFrame:
    """Give every unmatched deal a TEMPORARY company (a new row at the end of the companies table).

    A temporary company is named after the deal's "Company name" (deals with the same name share one company) or, without it,
    after the deal's own name (one company per deal). It is created when its first deal was created, has a lifecycle
    stage of "Other" only to keep the table valid: the chart takes it out of every lifecycle box (no Opportunity, no Customer)
    and draws it in the deal stages of the open deal pipeline. Its "Temporary company" column says so on the page.

    Args:
        deals: The matched deals (``company_row`` is updated for every deal that gets a temporary company).
        df: The companies table.
        opp_col: The "Date entered Opportunity ..." column of ``df`` (None = the stage has no column).
        cust_col: The "Date entered Customer ..." column of ``df`` (None = none).

    Returns:
        The table with the extra rows (the same table when there is nothing to add or the setting is off).
    """
    if not TEMP_COMPANIES_FOR_DEALS:
        deals.summary["temporary"] = 0
        return df
    d = deals.df
    groups: dict[str, list[int]] = {}
    for i, row in enumerate(deals.company_row):
        if row >= 0:
            continue
        label = d["Company name"].iat[i].strip() if "Company name" in d.columns else ""
        key = ("n:" + norm(label)) if label else f"d:{d['Record ID'].iat[i]}"
        groups.setdefault(key, []).append(i)
    base = len(df)
    new_rows = []
    for g, members in enumerate(groups.values()):
        first = min(members, key=lambda i: deals.created[i])
        label = d["Company name"].iat[first].strip() if "Company name" in d.columns else ""
        name = label or d["Deal Name"].iat[first].strip() or f"Deal {d['Record ID'].iat[first]}"
        rec = dict.fromkeys(df.columns)
        rec["Record ID"] = f"deal-{d['Record ID'].iat[first]}"
        rec["Company name"] = name
        rec["Create Date"] = deals.created[first].strftime("%Y-%m-%d %H:%M")
        rec["Lifecycle Stage"] = "Other"                   # never Opportunity or Customer: a deal-only company shows in the deal stages only
        rec["Temporary company"] = "Yes (made from the deal " + d["Deal Name"].iat[first].strip() + ")"
        if "Date entered current stage" in rec:
            rec["Date entered current stage"] = rec["Create Date"]
        new_rows.append(rec)
        for i in members:
            deals.company_row[i] = base + g
            deals.how[i] = "temporary company"
    if not new_rows:
        deals.summary["temporary"] = 0
        return df
    extra = pd.DataFrame(new_rows)
    out = pd.concat([df, extra], ignore_index=True)
    deals.summary["temporary"] = len(new_rows)
    return out
