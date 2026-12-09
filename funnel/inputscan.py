"""Find the newest companies and deals exports in the input folder and check that they belong together.

At start-up the input folder is scanned for ``.csv`` files whose name contains "compan" (company, companies) or "deal".
Each candidate is opened and checked: a companies file needs the columns of a companies export, a deals file those of a
deals export. Candidates are tried from the newest (by the file's creation date) to the oldest. The newest valid companies
file wins. The deals file must be for the same account: its associated company IDs (or, without those, its company names)
must be found in the companies file. When the newest deals file belongs to another account, older ones are tried; when none
fits, no deals file is filled in. The companies file always has priority.
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field

import pandas as pd

COMPANY_COLUMNS = ("Record ID", "Company name", "Lifecycle Stage", "Create Date")
DEAL_COLUMNS = ("Record ID", "Deal Name", "Pipeline", "Deal Stage", "Create Date")
MIN_SHARE = 0.5                       # at least this share of a deals file's links must be found in the companies file
_ID_COLUMNS = ("associated company ids (primary)", "associated company ids", "primary associated company id", "associated company id")


@dataclass
class InputChoice:
    """What the scan decided: the two paths ("" = none) and the plain-language notes to show the person."""

    companies: str = ""
    deals: str = ""
    notes: list[str] = field(default_factory=list)


def created_at(path: str) -> float:
    """When the file was created (Windows: creation time; macOS: birth time; Linux: the last change time as the closest)."""
    st = os.stat(path)
    return getattr(st, "st_birthtime", None) or (st.st_ctime if os.name == "nt" else min(st.st_ctime, st.st_mtime))


def _header(path: str) -> list[str]:
    try:
        return [str(c).strip().lstrip("﻿") for c in pd.read_csv(path, nrows=0, encoding="utf-8-sig").columns]
    except Exception:  # noqa: BLE001 - an unreadable file is simply not a candidate
        return []


def candidates(folder: str) -> tuple[list[str], list[str]]:
    """The valid companies and deals files in the folder, each list with the newest first."""
    comp, deal = [], []
    if not os.path.isdir(folder):
        return comp, deal
    for name in os.listdir(folder):
        low = name.lower()
        full = os.path.join(folder, name)
        if not (low.endswith(".csv") and os.path.isfile(full)):
            continue
        has_c, has_d = "compan" in low, "deal" in low
        if not (has_c or has_d):
            continue
        head = set(_header(full))
        is_comp = all(c in head for c in COMPANY_COLUMNS) and "Deal Name" not in head
        is_deal = all(c in head for c in DEAL_COLUMNS)
        if has_c and is_comp:
            comp.append(full)
        elif has_d and is_deal:
            deal.append(full)
        elif has_c and has_d:                                    # a name with both words: the columns decide
            (comp if is_comp else deal if is_deal else []).append(full)
    comp.sort(key=created_at, reverse=True)
    deal.sort(key=created_at, reverse=True)
    return comp, deal


def _tokens(value: object) -> list[str]:
    return [t for t in re.split(r"[;,\s]+", str(value)) if t and t != "nan"]


def same_account(companies_path: str, deals_path: str) -> tuple[bool, str]:
    """Do the two files belong to one HubSpot account? Returns (yes/no, a short reason)."""
    ids = set(pd.read_csv(companies_path, usecols=["Record ID"], dtype=str, encoding="utf-8-sig")["Record ID"].dropna().str.strip())
    head = _header(deals_path)
    low = {c.lower(): c for c in head}
    id_col = next((low[c] for c in _ID_COLUMNS if c in low), None)
    if id_col:
        series = pd.read_csv(deals_path, usecols=[id_col], dtype=str, encoding="utf-8-sig")[id_col].dropna()
        linked = [_tokens(v) for v in series]
        linked = [t for t in linked if t]
        if linked:
            hit = sum(1 for t in linked if any(x in ids for x in t))
            share = hit / len(linked)
            return share >= MIN_SHARE, f"{hit:,} of {len(linked):,} linked deals point to a company in the companies file"
    if "Company name" in head:
        names = pd.read_csv(companies_path, usecols=["Company name"], dtype=str, encoding="utf-8-sig")["Company name"].dropna()
        known = {" ".join(n.lower().split()) for n in names}
        dn = pd.read_csv(deals_path, usecols=["Company name"], dtype=str, encoding="utf-8-sig")["Company name"].dropna()
        dn = [" ".join(n.lower().split()) for n in dn if n.strip()]
        if dn:
            hit = sum(1 for n in dn if n in known)
            return hit / len(dn) >= MIN_SHARE, f"{hit:,} of {len(dn):,} deal company names are in the companies file"
    return True, "no company links or names in the deals file to compare, so they were assumed to match"


def pick_inputs(folder: str) -> InputChoice:
    """Choose the companies and deals files in ``folder`` (see the module text). Never raises."""
    out = InputChoice()
    try:
        comp, deal = candidates(folder)
        if not comp:
            out.notes.append("No companies export (a .csv with 'compan' in its name) was found in the input folder.")
        else:
            out.companies = comp[0]
            out.notes.append(f"Companies file: {os.path.basename(comp[0])} (newest of {len(comp)} valid)")
            if not deal:
                out.notes.append("No deals export (a .csv with 'deal' in its name) was found, so there is no deal flow.")
            for path in deal:
                ok, why = same_account(comp[0], path)
                if ok:
                    out.deals = path
                    out.notes.append(f"Deals file: {os.path.basename(path)} ({why})")
                    break
                out.notes.append(f"Skipped {os.path.basename(path)}: it looks like another account ({why})")
            if deal and not out.deals:
                out.notes.append("No deals file matches the companies file, so no deal flow is filled in. The companies file has priority.")
    except Exception as err:  # noqa: BLE001 - the scan only helps; a failure must never stop the run
        out.notes.append(f"The input folder could not be scanned ({type(err).__name__}: {err}).")
    return out
