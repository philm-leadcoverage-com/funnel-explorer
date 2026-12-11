# Copyright (c) 2026 Phil Mann, LeadCoverage. All rights reserved. Proprietary and confidential.
# Authorized editor: Phil Mann (phil.m@leadcoverage.com). Copying, changing, redistributing or reusing this
# code without his written permission is not permitted.
"""The final HTML page: fills the template, encrypts it with the password and writes index.html."""
from __future__ import annotations

import base64
import hashlib
import html
import importlib
import json
import os
import pathlib
import re
import secrets
import webbrowser
import zlib
from datetime import datetime
from typing import Any

from . import progress
from .assets import ASSETS_FOLDER, minify_embedded, web_file
from .clients import client_name
from .context import Context
from .settings import (
    CREATED_BY_EMAIL,
    CREATED_BY_NAME,
    PBKDF2_ITERATIONS,
    PICTURE_CREATED_BY,
    build_id,
)


def load_aesgcm() -> Any:
    """Load the AES-GCM encryption class from the ``cryptography`` package.

    The package is imported *by name* (``importlib.import_module``) instead of with a normal
    ``import`` line for two reasons: a missing package then produces a clear, friendly
    message with the exact command to run, and code editors do not underline a normal
    import in red when VS Code is pointed at a different Python than the one you run.

    Returns:
        The ``AESGCM`` class (``cryptography.hazmat.primitives.ciphers.aead.AESGCM``).

    Raises:
        SystemExit: if ``cryptography`` is not installed. The message says how to fix it.
    """
    try:
        return importlib.import_module("cryptography.hazmat.primitives.ciphers.aead").AESGCM
    except ImportError:
        raise SystemExit("The password feature needs the cryptography package. Run:  "
                         "python -m pip install cryptography   (then run this script again)") from None



def build_page_and_write_files(ctx: Context) -> None:
    """Fill in the page template, build the password screen, encrypt and write index.html.

    Replaces the placeholders in the HTML template, then (when PASSWORD is set) encrypts the whole
    page with AES-256-GCM and hides it inside the lock page, writes index.html into this run's folder (made by
    the previous step), optionally writes the PNG there too, and opens the result in the browser unless
    --no-open was given.

    Args:
        ctx: The shared Context (see context.py). The step reads what earlier steps stored in it and
            adds its own results.
    """
    # --- values produced by earlier steps ---
    cfg = ctx.cfg
    CHART_W, banner_text, css_v, fig, js_v, out_dir, plotly_v = (
        ctx.CHART_W, ctx.banner_text, ctx.css_v, ctx.fig, ctx.js_v, ctx.out_dir, ctx.plotly_v,
    )

    # wrap_style: a very wide chart gets a fixed pixel width, otherwise it fills the window.
    wrap_style = "width:100%" if CHART_W is None else f"width:{CHART_W}px"
    # The moment this script ran, in the computer's own time zone.
    _now = datetime.now().astimezone()
    _tz = _now.tzname() or ""
    if " " in _tz:
        _tz = "".join(w[0] for w in _tz.split())      # "Eastern Daylight Time" -> "EDT"
    created_at_text = f"{_now:%Y-%m-%d %H:%M} {_tz}".strip()
    # The HTML comments in the template are for you, not for the visitor: they are removed.
    page_template = re.sub(r"<!--.*?-->", "", web_file("page.html"), flags=re.DOTALL)

    client = client_name(cfg.portal_id)
    for_client = f" for {client}" if client else ""                   # the credit line: "Created by <name> for <client> on <time>"

    def inner_page(vctx: Context) -> str:
        """Fill in the page template for ONE variant (one combination of the Show/Hide choices)."""
        if vctx.n_excluded:
            excluded_text = f"{vctx.n_excluded:,} excluded"
        elif vctx.n_excluded_shown:
            excluded_text = f"{vctx.n_excluded_shown:,} companies excluded by default are shown in this graph"
        else:
            excluded_text = ""
        # Replace every placeholder in the template. html.escape() makes the text safe inside HTML
        # (for example & < > and quotes), so a heading like  A & B  cannot break the page.
        return (page_template.replace("__BUILD_ID__", build_id(cfg.portal_id, cfg.run_time)).replace("__HEADING__", html.escape(cfg.heading))          # page title and h1
                .replace("__EMAIL__", html.escape(CREATED_BY_EMAIL, quote=True))         # mailto address in the credit line
                .replace("__CREATED_BY__", html.escape(CREATED_BY_NAME))                 # name shown in the credit line
                .replace("__FORCLIENT__", html.escape(for_client))                       # " for <client name>" (or nothing)
                .replace("__CREATED_AT__", html.escape(created_at_text))                 # when this run happened
                .replace("__PICTURE_CREDIT__",                                           # credit line inside saved pictures
                         html.escape(f"By {PICTURE_CREATED_BY}{for_client} on {created_at_text}", quote=True))
                .replace("__EXCLUDED__", html.escape(excluded_text))                     # "N excluded" note
                .replace("__CSS_V__", css_v).replace("__JS_V__", js_v).replace("__PLOTLY_V__", plotly_v)   # cache-busting codes
                .replace("__WRAPSTYLE__", wrap_style).replace("__PLOT__", vctx.plot_html)  # chart width and the chart itself
                .replace("__DATA__", vctx.data_json))                                    # the data, replaced last (it is big)

    # One finished page for every variant (the default first). The password screen holds all of them: the page asks it
    # for another one when a Show/Hide choice that changes the company list is made.
    default_key = next(iter(ctx.variants))

    # The password screen is public (anyone can open index.html), so its explanatory comments are
    # removed and its code and styles are minified (level 1 only: no renaming), and it gets the same
    # notice and robots directive as the other public files.
    lock_template = minify_embedded(
        web_file("lock.html").replace('content="noindex, nofollow, noarchive, nosnippet">',
                          'content="noindex, nofollow, noarchive, nosnippet, noai, noimageai">'),
        banner_text)

    # -----------------------------------------------------------------------------
    # COMPRESS, ENCRYPT AND WRITE THE FILE
    # -----------------------------------------------------------------------------
    # Every page is compressed (raw deflate, which the browser unpacks itself) and then encrypted with AES-256-GCM.
    # With no password the pages are still packed the same way, under the fixed word "open", and the password screen
    # opens by itself.
    password = cfg.password or "open"
    # The AES-GCM class from the "cryptography" package (the check at the top of the file
    # already made sure it is installed when a password is set).
    AESGCM = load_aesgcm()
    # salt: random bytes mixed into the key derivation (so equal passwords give different keys). One salt and one key
    # serve every variant; each variant gets its own iv, the 12 random bytes AES-GCM needs (never reused with one key).
    salt = secrets.token_bytes(16)
    # Password -> 32-byte key (PBKDF2-HMAC-SHA256, PBKDF2_ITERATIONS rounds).
    key = hashlib.pbkdf2_hmac("sha256", password.strip().strip("\u200b\u200c\u200d\ufeff").encode("utf-8"), salt, PBKDF2_ITERATIONS, dklen=32)
    cipher = AESGCM(key)

    def seal(text: str) -> str:
        """Compress, encrypt and Base64 one text (a page, or the shared company columns)."""
        packer = zlib.compressobj(9, zlib.DEFLATED, -15)      # -15 = raw deflate, no header
        packed = packer.compress(text.encode("utf-8")) + packer.flush()
        iv = secrets.token_bytes(12)
        # blob = iv + encrypted text (AES-GCM appends its authentication tag to the end).
        return base64.b64encode(iv + cipher.encrypt(iv, packed, None)).decode("ascii")

    # (each page is built, sealed and dropped one at a time: all of them together would be hundreds of MB of text)
    tracker = progress.TRACKER
    payloads = {}
    for n, (name, vctx) in enumerate(ctx.variants.items(), 1):
        tracker.begin(f"Packing and encrypting chart {n} of {len(ctx.variants)}", (n - 1) / len(ctx.variants))
        payloads[name] = seal(inner_page(vctx))
        tracker.advance(progress.SEAL_UNITS, n / len(ctx.variants))
    # The company columns that are the same in every version (name, domain, Record ID, details, logo ...) are stored ONCE,
    # sealed the same way: the password screen unpacks them the first time a version opens and each page builds its rows
    # from them. Without this every version would carry its own full copy.
    static_cols = ctx.row_cache["static"]["cols"]
    common = json.dumps({"s": sorted(static_cols), "cols": [static_cols[f] for f in sorted(static_cols)],
                         "shared": ctx.row_cache["static"]["shared"]}, separators=(",", ":"))
    # Put the salt, the pages and their names into the password screen.
    final_html = (lock_template.replace("__SALT__", base64.b64encode(salt).decode("ascii"))
                  .replace("__DEFAULT__", default_key)
                  .replace("__PAYLOADS__", json.dumps(payloads))
                  .replace("__COMMON__", json.dumps(seal(common)))
                  .replace("__ITER__", str(PBKDF2_ITERATIONS))
                  .replace("__AUTO__", "false" if cfg.password else "true"))
    if cfg.password:
        print(f"      Page is password protected and encrypted ({len(payloads)} version(s) of the chart inside)")
    else:
        print("      WARNING: no password set, the page is readable by anyone with the file")

    # Write index.html into this run's folder, next to its assets folder (utf-8 so accents in company names survive).
    tracker.begin("Writing index.html")
    out_html = os.path.join(out_dir, "index.html")
    with open(out_html, "w", encoding="utf-8") as f:
        f.write(final_html)
    print(f"      Saved {out_html} ({len(final_html) // 1024 // 1024:,} MB)")
    print(f"      UPLOAD BOTH: index.html and the {ASSETS_FOLDER} folder from {out_dir} (the page shows a message if the folder is missing)")
    # Optional picture of the chart (needs the kaleido package; see the pip install guide).
    if cfg.save_png:
        tracker.begin("Saving the picture", 0.5)
        try:
            out_png = os.path.join(out_dir, "company_lifecycle_sankey.png")
            # no box outlines in the PNG: the invisible helper boxes would otherwise show theirs
            fig.update_traces(node=dict(line=dict(width=0, color="rgba(0,0,0,0)")))
            fig.write_image(out_png, width=2400, height=1100, scale=1)
            print(f"      Saved {out_png} (not password protected)")
        except Exception as e:  # noqa: BLE001 - the optional PNG must never stop the run
            # Missing kaleido (or its browser) must not stop the run: the HTML is already saved.
            print(f"      PNG skipped ({type(e).__name__}); install it with: pip install kaleido")
    tracker.advance(progress.INDEX_UNITS, 1.0)
    # Open the finished page in the default browser (unless --no-open was given).
    tracker.begin("Opening in your browser", 0.5)
    if cfg.open_browser:
        print("Opening in your browser ...")
        webbrowser.open(pathlib.Path(out_html).as_uri())
    tracker.advance(progress.OPEN_UNITS, 1.0)
    print("Done.")

