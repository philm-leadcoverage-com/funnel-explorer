# Funnel Tracking

A HubSpot lifecycle Sankey dashboard generator, by Phil Mann at LeadCoverage (phil.m@leadcoverage.com).

## Step-by-step guide

You need two HubSpot exports from the SAME account: all companies and all deals. Each export must have every property and every association, or the page cannot show the full history.

### 1. Export the companies

1. In HubSpot open Companies and pick the view that holds ALL companies (no filters).
2. Choose Export. Export all properties (not only the columns in the view) as a CSV file.
3. Include the associations in the export, so that the deals can be linked to companies.
4. Check that these columns are in the file: Record ID, Company name, Company Domain Name, Create Date, Lifecycle Stage, and a "Date entered" column for every lifecycle stage (for example Date entered "Lead (Lifecycle Stage Pipeline)"). Without the "Date entered" columns a company can only be drawn in the stage it is in now.

### 2. Export the deals

1. Open Deals and pick the view that holds ALL deals in ALL pipelines (no filters).
2. Choose Export. Export all properties as a CSV file.
3. Include the associations to companies. The file must have the columns "Associated Company IDs (Primary)" and "Associated Company IDs". Deals with no association are not matched by name, they become deal-only companies.

HubSpot changes its menus from time to time. If a menu is not where this says, look for "Export" with the "all properties" and "associations" choices, and check the columns afterwards.

### 3. Put the files in the input folder

1. Save both CSV files in the `input` folder next to `lcs-graph.py` (a subfolder per client is fine).
2. Keep "companies" (or "company") in the companies file name and "deals" in the deals file name. The script finds them by those words and picks the newest of each.
3. Use the companies and deals of ONE client only. The script checks that the deal associations point to companies in the companies file. Never mix two clients: the page would show one client's deals on another client's companies.

### 4. Start the script

On Windows double-click `run-funnel.bat`, or open a terminal in this folder and run `python lcs-graph.py`. The first time, install the packages (see the PIP INSTALL GUIDE below). The setup window opens with both files already filled in.

### 5. Fill in the setup window

Go from the top to the bottom:

1. **HubSpot portal ID.** Pick the client in the drop-down. This also fills in the start date, the page heading and the password for that client. If the client is not in the list, choose "Other - Type ID" and type the portal ID. With nothing picked, company names are not links to HubSpot. It is easiest to pick the client first, then change the other boxes.
2. **Start date.** The first month the chart should show. Companies created before it go into the Pre-LeadCoverage box. The date is ignored while "Auto-detect start date" is ticked.
3. **Auto-detect start date.** Tick it to start at the oldest company.
4. **Password.** The password that opens the page. Tick "Show" to read it. Blank means no password (you are asked to confirm). A password made from the client name can be guessed, so type your own when the data matters.
5. **Page heading.** The title at the top of the page.
6. **HubSpot export (CSV).** The companies file. Check that it is the right one, or press Browse and choose it.
7. **HubSpot Deals export (CSV).** The deals file. Check that it is the same client, or press Browse. Press Clear to build the page without deals.
8. **Random Success picks companies created before.** Only the Random success and Random qualified lead buttons use it. The first day of this month is fine.
9. **Pre-bucket name.** The label of the box for companies created before the start date.
10. Read the "Input folder scan" note at the bottom. It tells you which files were chosen and which were skipped.
11. Press **Run** (Cancel stops without making anything).

### 6. Wait for the page

A progress window shows the steps. The password is copied to the clipboard when it starts. When it finishes, `index.html` opens in your browser. Paste the password to open it.

### 7. Check it and share it

1. Open a few stage boxes and compare the numbers with HubSpot.
2. The page is in its own new folder: `<client-name>/<date-time>/`. To share it, upload BOTH `index.html` and the `assets` folder to the same place.
3. If anything could affect a client (a wrong file pair, a wrong password, data from another account), check with your pod leader before you send it.

The rest of this file explains every setting and every button.

```text
"Funnel Tracking": a HubSpot lifecycle Sankey dashboard generator
By Phil Mann at LeadCoverage phil.m@leadcoverage.com
===============================================================================

PURPOSE
-------
Reads a HubSpot COMPANIES export (a CSV file) and turns it into ONE password-protected web
page (index.html, with a small assets folder next to it). The page shows how every company moved
through the lifecycle funnel (Subscriber -> Lead -> MQL -> SQL -> Opp -> Customer)
month by month, as a Sankey diagram, with a search box, a Random menu, Dates, Show/Hide and Ribbon width
menus, clickable stage boxes and links back to the HubSpot records.

WHAT YOU GET
------------
Every run writes into its OWN new folder, so an older run is never overwritten or deleted:
      <client-name>/<yyyy-mm-dd-hh-mm-ss>/        (created next to this script; see OUTPUT_ROOT)
and that folder holds:
  index.html                        The password screen with the whole dashboard (headings, chart,
                                    ALL the company data) encrypted inside it with PASSWORD
                                    (a few MB for 34,000 companies; see "HOW THE PAGE IS KEPT SMALL" below).
  assets/funnel.js, funnel.css      The page's code and styles, minified. They contain NO company
  assets/plotly.min.js              data, the page hands the data to them at run time. They are
                                    NOT password protected. plotly.min.js is the public Plotly library.
                                    UPLOAD index.html AND the assets folder together.
  company_lifecycle_sankey.png      Optional static picture (only if SAVE_PNG = True).
                                    NOT password protected.
How the folder is named:
  * client-name: the client is found from the portal ID (HUBSPOT_PORTAL_ID) in the HUBSPOT_ACCOUNTS list, so it
    is the name picked in the setup window's drop-down, in lower case with every run of spaces and special
    characters turned into ONE hyphen ("Century Supply Chain Solutions" -> century-supply-chain-solutions).
    A portal ID that is typed in ("Other - Type ID") and is not in the list gives portal-<id>; no portal at all
    gives no-client.
  * yyyy-mm-dd-hh-mm-ss: the moment the Run button was clicked in the setup window (without the window: the
    moment the script started), in this computer's time. If that folder already exists, -2, -3 ... is added.
  Example:  unilog/2026-10-29-14-05-32/index.html   and   unilog/2026-10-29-14-05-32/assets/funnel.js

QUICK START
-----------
  1. Install the packages (see the PIP INSTALL GUIDE just below).
  2. Have the HubSpot export ready (a CSV). You pick it in the setup window; if a file named
     all-companies.csv sits next to this script it is pre-selected, and a path given on the
     command line is pre-selected too:  python lcs-graph.py "C:\\path\\to\\export.csv"
  3. One time per client, edit the "USER DEFINED CONSTANTS" block at the top of funnel/settings.py
     (stage buckets, labels, colors ...). The client list and start dates are in funnel/clients.py.
  4. Run it:   python lcs-graph.py        (options: see COMMAND LINE below)
  5. A SETUP WINDOW opens (see THE LAUNCH WINDOW below). Fill it in and press Run.
  6. index.html and the assets folder are written into this run's own folder (<client-name>/<date-time>/ next
     to the script), and index.html opens in your browser. To share it, upload BOTH index.html and the
     assets folder from that folder to the same place on your web host (the page shows a message if the
     folder is missing).

COMMAND LINE
------------
  python lcs-graph.py [CSV] [--no-dialog] [--no-open] [--version] [--help]
      CSV           the HubSpot export (default: all-companies.csv next to this script).
                    A relative path is taken from the folder you run the command in.
      --no-dialog   skip the setup window and use the constants as written (SHOW_DIALOG = False).
      --no-open     do not open the finished page in the browser (handy for scheduled runs).
      --version     print the version and stop.   --help   print this list and stop.
  Exit codes: 0 = the page was written, 1 = a problem (a message says what), 130 = Ctrl+C.

THE LAUNCH WINDOW
-----------------
Every time the script starts (while SHOW_DIALOG = True) a small window asks for:
      Start date               (bold, at the top) calendar picker; default = first day of the
                               PREVIOUS quarter
      Auto-detect start date   tick to start at the oldest company
      Password                 blank = no password (you are asked to confirm)
      Page heading             default "Funnel Tracking"
      HubSpot portal ID        drop-down of the accounts in HUBSPOT_ACCOUNTS, in alphabetical order;
                               nothing selected = company names are not links. The first entry,
                               "Other - Type ID", shows a box where you type any other portal ID
      HubSpot export (CSV)     file picker
      Random Success picks companies created before
                               (italic) calendar picker; only Random success and Random
                               qualified lead use it, plain Random can pick any charted company;
                               default = the first day of the current month
      Pre-bucket name          (at the bottom) the label of the extra box for companies created before
                               the start date; starts as PRE_BUCKET_NAME
Choosing a client in the portal drop-down also fills in other fields. The Start date box is set to the
client's date from ACCOUNT_START_DATES (the table sits under HUBSPOT_ACCOUNTS; the dates are not shown in
the drop-down, you can change the box afterwards, and it is ignored while auto-detect is ticked). Two
more fields are filled only while they are still at their defaults: a heading of "Funnel Tracking" becomes "<Client> Funnel Tracking", and a
blank password becomes the client name in lower case, with every run of spaces and special
characters turned into one hyphen, plus "-funnel" (Century Supply Chain Solutions ->
century-supply-chain-solutions-funnel); the Show box is then ticked so the password can be read. A client
listed in ACCOUNT_PASSWORDS (clients.py) gets that password instead (today only Unilog). A
heading or password you typed yourself is never changed. A password made this way can be guessed
by anyone who knows the client's name, so replace it when the data matters.
What you choose REPLACES the matching constants for that run only (PASSWORD, PAGE_HEADING,
HUBSPOT_PORTAL_ID, AUTODETECT_DATE, START, RANDOM_CREATED_BEFORE, PRE_BUCKET_NAME
and the CSV file). SAVE_PNG and SCALE are no longer in the window: the Export menu on the report saves a picture (Image),
and the Ribbon width menu on the report switches the scale (SCALE only sets which one the page opens with: "log", "ln", "cbrt", "sqrt", "none" or "fit"). The moment you press Run is remembered too: it names the run's output folder (see
WHAT YOU GET). Everything else still comes from the constants block. Press Cancel (or close the
window) to stop without generating anything. Set SHOW_DIALOG = False to skip the window and
use the constants as written. If no window can be opened (no tkinter, or a computer with no
screen) the script says so and uses the constants block instead.

PIP INSTALL GUIDE
-----------------
  Step 1. Check your Python version. You need Python 3.9 or newer (built and tested on
          3.12 and 3.14):
              python --version
  Step 2. (Recommended) upgrade pip itself:
              python -m pip install --upgrade pip
  Step 3. Install the four required packages with ONE command:
              python -m pip install pandas numpy plotly cryptography
  Step 4. OPTIONAL. Only needed if you set SAVE_PNG = True (it draws the PNG):
              python -m pip install kaleido
              plotly_get_chrome        <- one-time download of the browser kaleido uses
  Step 5. OPTIONAL, recommended. Gives the setup window real calendar pop-ups for its date
          fields (without it the dates use simple year / month / day drop-downs):
              python -m pip install tkcalendar
  Step 6. OPTIONAL, recommended. Shrinks the page's code and styles (level 1: comments and
          spacing removed):
              python -m pip install rjsmin rcssmin
  Step 7. OPTIONAL. Level 2 also renames local variable and function names to short letters.
          It needs Node.js (nodejs.org) and then, once:
              npm install -g terser
          The script finds it by itself and never downloads it. Without it, level 1 is used.
  Step 8. Check that everything imports:
              python -c "import pandas, numpy, plotly, cryptography; print('all good')"

  What each package is for:
      pandas        reads the CSV and does all the date handling
      numpy         fast number arrays (the month-by-month stage table)
      plotly        draws the Sankey diagram and supplies the JavaScript chart library
                    that is embedded in index.html
      cryptography  AES-GCM encryption for the password lock
      kaleido       (optional) turns the chart into a PNG file
      tkcalendar    (optional) calendar pop-ups in the setup window
      rjsmin, rcssmin  (optional) level 1 minifying of the page code and styles
      terser        (optional, a Node tool, not a Python package) level 2 minifying
      tkinter       draws the setup window. It is part of Python itself (nothing to pip
                    install). On Windows and macOS it is included with the python.org
                    installer. On Linux install it with:  sudo apt install python3-tk

  Tested with: Python 3.12 / 3.14, pandas 3.0, numpy 2.4, plotly 7.1,
               cryptography 46.0, kaleido 1.5.
               Older releases usually work too (pandas 2.x, plotly 5.x/6.x).

  Equivalent requirements.txt  (then run:  python -m pip install -r requirements.txt):
      pandas
      numpy
      plotly
      cryptography
      kaleido        # optional
      tkcalendar     # optional
      rjsmin         # optional
      rcssmin        # optional

  WINDOWS TIPS
      * Always write "python -m pip" instead of plain "pip". That guarantees the packages
        are installed into the SAME Python that runs the script. If you have several
        Pythons, use the full path, for example:
            "C:\\Users\\you\\AppData\\Local\\Python\\pythoncore-3.14-64\\python.exe" -m pip install pandas numpy plotly cryptography
      * "py -m pip install ..." also works if the Python launcher is installed.
      * In VS Code, the interpreter shown in the bottom-right corner must be the same
        Python. Change it with Ctrl+Shift+P -> "Python: Select Interpreter".
      * If the editor underlines an import in red but the script runs, VS Code is simply
        looking at a different Python than the one you install into.
  OPTIONAL: keep this project's packages separate in a virtual environment:
      python -m venv .venv
      .venv\\Scripts\\activate            (macOS/Linux: source .venv/bin/activate)
      python -m pip install pandas numpy plotly cryptography

INPUT FILE REQUIREMENTS
-----------------------
A HubSpot companies export with these columns (exact HubSpot names):
      Record ID, Company name, Company Domain Name, Create Date, Lifecycle Stage
For the journeys you also need, for every stage the client uses:
      Date entered "<stage> (Lifecycle Stage Pipeline)"        e.g. Date entered "Lead (Lifecycle Stage Pipeline)"
      Date entered current stage                                (optional, shown in the lists)
Without the "Date entered" columns a company can only be drawn in the stage it is in
now (the script prints a WARNING in that case).

HOW TO USE IT FOR ANOTHER CLIENT
--------------------------------
  1. Export that client's companies from HubSpot (include the "Date entered" properties).
  2. Save it as all-companies.csv next to the script.
  3. Edit the "USER DEFINED CONSTANTS" block in funnel/settings.py for the things the setup window does not ask
     about: the six stage buckets, LABELS and the colors (and the heading, portal ID, start date,
     password and PRE_BUCKET_NAME too if you run with SHOW_DIALOG = False).
  4. Run the script and read the printed "Buckets" list and any WARNING lines. If a stage
     is reported as "in no bucket", add its name to one of the buckets and run again.
  5. The result is in <client-name>/<yyyy-mm-dd-hh-mm-ss>/ next to the script (the console prints the
     exact folder). Running again never touches that folder: it makes a new one.

HOW IT WORKS (the seven steps, in the order the code runs)
-----------------------------------------------------------
  [0]   The launch window (optional) collects the settings for this run; the moment Run is
        clicked names this run's output folder (<client-name>/<yyyy-mm-dd-hh-mm-ss>/).
        (At the end, step 7 also writes the assets folder: the page code and styles are
        minified, given a copyright notice, and saved as separate public files.)
  [1/7] Load and check the CSV, build the stage lookup, find the start date and the
        HubSpot "backfill" stamp.
  [2/7] Filter: decide which companies are charted (created after the start date, plus
        older companies that moved to MQL or above after it = the "Pre" bucket).
  [3/7] Build each company's journey: a list of (date, stage level) points.
  [4/7] Take a snapshot of every company's stage at the end of every month.
  [5/7] Build the Sankey boxes ("nodes") and ribbons ("links") and lay them out in
        horizontal bands, one band per stage.
  [6/7] Draw the chart with Plotly (the counts of each month on top, the month names at the
        bottom, month lines; the month names on top are a frozen row the page adds, see
        MOVING AROUND THE CHART).
  [7/7] Build the search data, wrap everything in the HTML page, encrypt it with the
        password and write index.html and the assets folder into this run's own folder.

READING THE BOX LABELS
----------------------
Every stage box shows two numbers, for example:
      Lead  287
      (300)
  287  = companies that are IN the stage at the end of that month.
  (300) = companies that have EVER been in that stage up to and including that month
          (always at least the first number, and it never drops from one month to the next).
The second number is based on each company's journey, so a company that passed through a
stage between two month ends still counts. A company created above the bottom stage is
counted as having started in Subscriber (its line rises from the bottom).
Click a box to open a popup that lists its companies. The switch at the top of the popup
chooses the group:
  * "In the stage at month end" (the first number),
  * "Ever been in the stage" (the bracketed number, which also lists companies that have since moved on),
  * "Only in stage for this month": companies that ENTERED the stage during the month shown and LEFT it on
    or before the last day of the NEXT month (for June: entered on or after 1 June, left on or before
    31 July). Each line also shows the day it left. A company that is still in the stage has not left, so it
    is not listed. (A company created above the bottom stage counts as passing through Subscriber on its
    first day, so it appears in that stage's list.)
The Pre box has no such groups, so the switch is hidden there.
Under the filter box, the "Show only" check boxes (Now Opp, Now Cust, Now SQL, Now MQL, Now Lead, Now Sub,
Now Other) limit the list to companies whose CURRENT stage is ticked; tick several to see any of them.
"Now Other" means a current stage that is in no bucket. Select All and Select None tick or untick every box.
Every popup starts with all boxes ticked; they stay as they are while you switch between the three groups.
The popup can be sorted: "Sort by" Lexical (A to Z by name), Created (create date) or Entered Stage (date
entered the stage), and Ascd or Desc (the Pre box has no date entered, so that button is off there). A
company that entered the stage during the month shown gets a red asterisk after its name; the date it
entered the stage is shown on its line.

WHEN YOU SELECT A COMPANY
-------------------------
The panel under the search box shows, from left to right and top to bottom:
  * the company LOGO (if the export has a "Logo URL" column; see LOGO_URL_COLUMN). It links to
    the company's website (its domain) and opens in a new window. UNDER it sits the agency
    logo (AGENCY_LOGO_URL), which links to AGENCY_SITE_URL, also in a new window. When a company
    has no logo (or its logo does not load) a blank 64 pixel place is kept for it, so the agency logo
    never moves. The logos float at the left: the first lines of text run along their right side, and
    below them the text continues all the way to the left margin,
  * the name (a link to its HubSpot record), domain, Record ID, created date and current stage,
  * the month-end path, with the stages it only passed through inside a month marked "passed through"
    (or the reason the company is not on the chart),
  * extra DETAIL lines: the HubSpot columns listed in DETAIL_LINES in the constants block
    (company owner, industry, type, associated contacts and deals, conversions, last activity
    dates, traffic sources, session counts, deal amounts ...). A value of ZERO counts as blank,
    for every number property, and is never shown or stored in the page.
    Only values that are not blank are shown. A column the export does not have is skipped (the
    script prints which ones). ALL the details are in ONE <dl> (a little smaller than the rest of
    the panel); every label (<dt>) and value (<dd>) pair sits in its own <div>. The groups of
    DETAIL_LINES only set the ORDER (all the "First ..." fields together, all the "Last ..." fields
    together) and never start a new line: a line breaks only BETWEEN whole pairs, when the next pair
    no longer fits, and the pairs otherwise run along to the margin; a single pair that is longer
    than a whole line wraps inside itself.
    Two more kinds of field are added after the groups. "Marketing Sourced" and "Marketing Influenced" are in DETAIL_LINES.
    Every column whose name matches a pattern in DETAIL_PATTERNS (funnel/settings.py) is added too, on companies AND deals:
    "Roll up", "Rollup", "Roll-up" or "Roll_up" anywhere in the name (for example "Rollup of Deal Amount"), and the
    Marketing Sourced / Marketing Influenced names on a deals export. Add a pattern there to pick up another family of fields.
The company logo is loaded from its web address when you look at the page, so the viewer needs
internet for it. If the address does not load, the logo's place simply stays blank. The agency logo is
different: the script downloads it ONCE when it runs and builds it into the page, so it always
shows (if that download fails the page loads it from the web instead and the saved picture
leaves it out).

THE TOOLBAR MENUS AND THE JOURNEY HIGHLIGHT
-------------------------------------------
Four menus on the toolbar share one design: click the button to open the menu, click an item to choose it,
press Esc or click anywhere else to close it. They also work from the keyboard (Down arrow opens, Up and Down
move, Home and End jump, Enter chooses). A menu with something switched on has a light blue button.

THE RANDOM MENU: a split button. The button picks a company of the kind shown on it (click again for another
one); the arrow next to it opens the list of kinds, and choosing a kind picks one at once and keeps that kind on
the button. "None" in the list removes the selected company, like Clear. The kinds:
"Random" selects any charted company. "Random success" selects a company that
  * is NOW an Opportunity, a Customer or in a deal pipeline stage (any stage except Closed Lost, in the latest month),
  * was not always one: it STARTED below MQL (as a Subscriber or Lead, not created at MQL or SQL),
  * PASSED THROUGH AT LEAST ONE of MQL or SQL (one is enough, and a visit to Other and back is fine),
  * and was created before the date asked for in the setup window (RANDOM_CREATED_BEFORE).
"Random qualified lead" selects a company that is NOW in MQL or SQL and was a Subscriber or Lead before, with the
same created-before date.

THE DATES MENU chooses which months the chart shows (default "All"). The choices follow HubSpot's date picker:
Last 7, 14, 30, 60, 90 and 180 days, This month, Last month, This quarter, Last quarter, This year, Last year, and
a Custom range (From and To). They are worked out from the date on the computer that opens the page. A month
STAYS when any day of it falls inside the range (Last 14 days on 5 December keeps November and December), the
columns left are spread evenly across the chart, and the Pre column (companies created before the chart starts)
stays only while the first month does. A choice with no month of the chart inside it is greyed out. Only the
columns change: the boxes keep the same numbers, the popups stay the same, Export (Funnel) has its own period list (see below), and the
chart is as wide as the width rule needs for the columns left (MIN_COL_PX each), so a short range fills the
window. The saved picture shows only the months on screen.

THE SHOW/HIDE MENU hides kinds of ribbon (tick as many as you like; the menu stays open while you tick):
  * "Hide downward movement": the dark grey ribbons (companies that moved back down the funnel).
  * "Hide lateral movement": the light grey ribbons (companies that stayed in the same stage).
  * "Hide skipped stages": only the ribbons that go from the first stage (Subscriber, Prospect or Target) or Lead
    straight to Opp or Customer (Sub > Opp, Sub > Cust, Lead > Opp, Lead > Cust). No other ribbon is touched.
  * "Show everything" brings them all back.
Only the drawing changes: the numbers, popups and company lists stay the same, a hidden ribbon cannot be hovered or
clicked, the line under the chart title stops naming a kind of ribbon that is hidden, and the saved picture shows
what is on screen.

THE RIBBON WIDTH MENU switches between Log, Natural log, Cube root, Square root, True size and Fit without
rebuilding the page (every layout is built in advance). Log is log10 of the count and Natural log is ln(1 + count);
they differ in the base and in the +1, which gives a single company a visible width. Cube root (the old "Fit") is
count ** (1/3): it squeezes big and small groups more than Square root and less than the logs. Fit uses the natural
log widths and chooses the largest prebuilt layout whose height fits the chart area you can see (the page re-fits
when the window is resized). SCALE in settings.py sets which one the page opens with ("log", "ln", "cbrt", "sqrt",
"none" or "fit"); FIT_BASE_SCALE ("ln") sets the widths Fit uses.

THE EXPORT BUTTON (it was called Copy) is a split button like Random. It has two choices, a format and a content.
Formats: Copy to Clipboard (text), CSV, TXT (the clipboard text saved as a .txt file), MD (the CSV content as a Markdown
table) and Image (a PNG picture of the page, the old camera button; the content choice is greyed out for Image).
Content: Funnel (the old Copy funnel text), Detailed Success, Detailed Qualified Leads, or Detailed Success + QL.
The Detailed choices list one company per line, newest first (by the date the company entered its current stage,
or its created date when that is missing), grouped Customer first, then the deal pipeline stages (highest stage first),
then Opportunity, then SQL and MQL for the qualified leads. Every Detail and meta field is included: CSV and MD use one
column per field (blank when a company has no value), TXT and the clipboard use a text block per company.
Each deal pipeline has a check box; untick one to leave out the companies whose current deal stage is in that pipeline.
For Funnel, the button copies the funnel text for the period shown on it;
by default that is only the newest month on the chart ("Current month"). The arrow lists Current month, All months,
the same presets as the Dates menu (Last 7 days ... Last year, each with its month count, a month counts when any
part of it overlaps the period) and a Custom range. Choosing one copies at once and keeps the choice on the button.
It is separate from the Dates menu and follows the Show/Hide company flags.
Every choice in the Export menu (format, content, pipelines, months, even a changed custom month) takes effect at once and the
button shows it. The Export button (and Image) ends with a TOAST at the bottom of the window: green when it worked (what was
copied or saved and the file name), red when it failed or there was nothing to export. A click on a toast closes it. Chrome and
Edge open the Save window in the Downloads folder for Image; files from CSV, TXT and MD go to the browser's download folder
(Downloads unless you changed it). Firefox has no Save window, so it uses its own download setting.

THE HELP / INFO WINDOW has one collapsible heading per function (all closed when it opens), with Open all and
Close all buttons. It is plain HTML <details> elements in funnel/web/page.html.

THE ZOOM CONTROL [-][fit][100%][+] sits after the Ribbon width menu. It scales the chart (a CSS transform); fit sets
the zoom so the whole width is visible, and the percentage button goes back to 100%. The "N excluded | By ..." line shares the title line, right-aligned, to save vertical space.

THE SHOW/HIDE MENU opens with Hide downward movement ticked. Hide Other, Hide Pre-LeadCoverage (by the stage's
position, so a renamed PRE_BUCKET_NAME still works) and Hide excluded companies (ticked by default) change which
companies are charted, so the build prepares one finished page per combination of those flags (funnel/variants.py)
and switching swaps pages, keeping the company, zoom, dates, scale and hides. Only the flags that matter for the data
are built. The page is therefore larger and the build takes
longer (see "HOW THE PAGE IS KEPT SMALL"). Show everything also shows the excluded companies.

SHOW ONLY SUCCESSES and SHOW ONLY QUALIFIED LEADS (Show/Hide menu) use exactly the rule of the Random success and Random
qualified lead buttons (random_kind in funnel/journeys.py, which the page's Random buttons use too; the
RANDOM_CREATED_BEFORE cut-off applies, so companies created after it are not kept). They are extra variants (key letter
m: n, s or q), mutually exclusive, and Hide Other is not combined with them (these companies are never in Other).
Each adds up to four more versions of the page (Pre and Excluded still combine), so the file and the build time grow
(see "HOW THE PAGE IS KEPT SMALL" for measured sizes and times).

THE TOOLBAR BUTTONS each carry a small line icon (inline SVG drawn in the button's text colour: the drop-down icons are
in the ICONS table in funnel.js, the others sit in page.html). The Help button reads "Help" (its tooltip says Help / Info),
the Ribbon width button reads "Width: ..." and the zoom Fit button is an icon only, to keep the toolbar on one line.

THE HEADING LOGO at the right end of the title line is AGENCY_LOGO_URL linked to AGENCY_SITE_URL (settings.py). The lock page needs a modern browser
(Chrome, Edge, Firefox or Safari from the last few years).

THE RANDOM BUTTON starts on "Random success" (or plain "Random" if no company qualifies); the arrow changes the kind.

THE DARK MODE BUTTON (last on the toolbar) switches the page and the chart between the light and the dark look and
then reads "Light mode". The choice is kept in the browser (localStorage, key "funnelTheme"); with no saved choice the
page opens light. All page colors are CSS variables at the top of funnel.css (:root for light, html.dark for dark), so
the palette is changed in one place; the chart's dark colors are DARK_LOOK in funnel.js. In the dark look the grey
ribbons are drawn lighter and the colored ones more solid. A picture saved with Export > Image is ALWAYS drawn in the
light look. The buttons and menus are soft blue, Clear is rose, and a menu with something switched on is solid blue.
The password screen (lock.html) is not themed.

THE EXCLUDED NOTE under the title ("1,057 excluded") is a link. It opens the same
window as a stage box for the companies that are not on the chart, with the filter, the sort buttons and the
"Show only" boxes (all ticked), and shows the reason each one is left out. Clicking a name shows its details and
the reason; there is no journey line because it has none.

The pink highlight follows the selected company's journey box by box. The boxes show where a company is at the
END of each month, so a company that moves through several stages inside one month would look as if it jumped.
The highlight therefore also outlines the stages it only passed THROUGH during a month: a company that was a Lead
at the end of May and went MQL, SQL and Opp in June gets all of them outlined (Lead in May, then MQL, SQL and Opp in
June, joined by a straight line inside June's column). The "Month-end path" text lists them too, for example
"MQL (Jun 2026, passed through)". Stages stamped by HubSpot at the same minute are one step, so a company that
really jumped still shows a jump.

MOVING AROUND THE CHART
-----------------------
The page is exactly as tall as the browser window: the title and the search bar stay at the top and the chart
sits in its own box below them, which takes the rest of the window. That box ALWAYS shows both scroll bars
(sideways along the bottom, up and down along the right edge), even when the whole chart would fit. The chart
starts scrolled as far UP and as far RIGHT as it can go, so the newest months are in view first.
Four round compass arrows float over the bottom right corner of the box. Each one jumps to an edge:
top-most (N, up), left-most (W), bottom-most (S, down) and right-most (E). An arrow only changes its own
direction (N and S move up and down, W and E move sideways) and fades out while you are already at that edge.
The scroll bars are drawn by the page in Chrome, Edge and Safari. Firefox follows the system setting, so on a Mac
that hides scroll bars automatically they may only appear while you scroll.
The month names (and the Pre bucket name) are frozen: they sit in one row just above the counts at the top of
the chart and stay at the top of the chart box while you scroll up and down (they scroll sideways with the
chart). The counts under them (+new, carried-over, total) scroll away as usual. The last month is the month so
far; it is not marked "(to date)".

THE IMAGE EXPORT (the old camera button)
-----------------
The Export menu's Image choice (works with or without a selected company) saves ONE PNG picture of
the page: the heading, one line with the note and the credit line, the selected company's panel
(logos, details, path and the extra detail lines) and the chart with the pink highlight. The credit line in the
picture reads "By <PICTURE_CREATED_BY> on <date and time>" (the page keeps the person's
name). The picture is about as many pixels wide as the chart is on the screen (PICTURE_SCALE = 1;
use 2 for a sharper but 4 times bigger file). The search box and buttons
are not part of the picture. In Chrome and Edge a "Save as" window opens so you choose the
folder and file name; other browsers download the file in the normal way. If the logo's server
does not allow it (HubSpot's logo server does not), the logo is shown on the page but cannot be
put into the picture; the text then simply starts at the left edge.
FIREFOX PRIVACY NOTE: Firefox's fingerprinting protection ("resist fingerprinting", also used by
some privacy add-ons) scrambles any picture made through a canvas into a square of NOISE. The page
tests for this before saving. If the protection is on, it saves an SVG picture instead of a PNG
(a vector drawing built from text and the chart's own drawing, no logo; open it in any browser).
To get a PNG anyway: when Firefox asks about "canvas data" choose Allow and use Export > Image
again (press Export), switch the protection off for this page, or use Chrome or Edge.

HOW THE PAGE IS KEPT SMALL AND THE BUILD FAST
---------------------------------------------
* The company data that is the same in every version (name, domain, Record ID, created date, details, logo, the shared text
  list) is stored ONCE in index.html, encrypted with the same password, and every version only adds its own columns (month-end
  path, why a company is not charted, success flags and so on). The password screen unpacks the shared part the first time a
  version opens and keeps it as text, so every page gets its own copy (anonymize changes that copy only, and Show real data
  brings the real values back). Python: static part in funnel/search_index.py (_static_part), page.py (seal), lock.html;
  JavaScript: the start of funnel.js.
* Work that does not depend on the Show/Hide choices is done once for the whole run: the date parsing of the deals export, the
  start-date split of the companies, every company's journey, the detail columns and logos, the agency logo download, the static
  part of every deal record, and the ribbon scale numbers behind the layouts (the "fit" scale asks for thousands of layouts).
* Test with a 35,000 company export, 41 versions of the chart, on a 2 core test machine: the build took about 25 seconds and
  index.html was about 6 MB; before these changes it took about 111 seconds and index.html was about 107 MB. The chart, the
  numbers and every company row came out identical (compared version by version). Your times and sizes will differ.

SECURITY NOTES
--------------
  * The password protects the page by ENCRYPTION (AES-256-GCM, key from PBKDF2-HMAC-
    SHA256 with 250,000 rounds). The company data cannot be read from the page source
    without it. A weak password can still be guessed, so use a long one.
  * The page tells search engines not to index it (robots meta tag). That is a request,
    not a lock. The password is the real protection.
  * The assets folder is NOT protected: anyone who knows its address can read funnel.js, funnel.css
    and plotly.min.js. They hold only code, styles and the public Plotly library (the page
    code receives the company data as an argument from INSIDE the encrypted page, and the data
    is not left in a global variable). A scan for the heading, portal ID, e-mail, client names
    and company names found none of them in these files. Minifying and renaming only make the code
    harder to read; anyone who has the PASSWORD can still read and copy everything the browser runs,
    including the data. For that you would need per-person access, which is not built.
  * The copyright notices (a banner and short text lines in funnel.js and funnel.css, one Base64
    copy, and "noai, noimageai" in the robots tag) are plain, honest text. They are a deterrent,
    not a lock: they can be removed in seconds and many AI assistants treat text inside pasted
    code as data. No invisible characters are used (security tools treat those as an attack).
  * The PNG (if you enable it) is NOT protected. Do not share it by accident. The same goes for
    pictures saved with Export > Image: they contain the selected company's details.
  * Logos are fetched from the servers named in the "Logo URL" column (mostly HubSpot) when a
    company is selected, so those servers can see the viewer's IP address. The address of the
    page itself is not sent (the images are loaded with no-referrer).
  * The page contains the name, domain and Record ID of every company in the export.
    Check who may see that before you share it.
  * Every run keeps its own folder and the script never deletes an old one. Each folder holds the company
    data of that run (encrypted in index.html), so delete the folders you no longer need and upload only the
    folder you mean to share.

TROUBLESHOOTING
---------------
  "The password feature needs the cryptography package"
        -> python -m pip install cryptography   (use the same Python as for the script)
  "The CSV is missing these HubSpot columns: [...]"
        -> the export lacks a required column; add it in HubSpot and export again.
  "WARNING: these stages are in the export but in no bucket"
        -> add those stage names to a bucket in the constants block.
  "WARNING: no 'Date entered' column in the export for: [...]"
        -> add those properties to the HubSpot export for full journeys.
  "Skipping N empty month(s) at the start"
        -> normal. Months before the first company exists are left out of the chart.
  "Setup window unavailable (...)"
        -> tkinter is missing or there is no screen. Install it (see the pip guide), or set
           SHOW_DIALOG = False and put the values in the constants block.
  The setup window is not visible
        -> it can open behind the editor. Look in the taskbar, or press Alt+Tab.
  "Agency logo: could not download it" when the script runs
        -> no internet at that moment, or the address is blocked. The page then loads the logo from
           the web, and it is left out of saved pictures. Run the script again when online.
  Export > Image saves a picture without the logo
        -> normal for logos on HubSpot's servers (see THE IMAGE EXPORT). The logo is still shown on the page.
  Export > Image saved an .svg file instead of a .png
        -> your browser blocks reading canvas pixels (see FIREFOX PRIVACY NOTE). The SVG is a normal
           picture: open it in a browser. Allow canvas data for the page (or use Chrome/Edge) for a PNG.
  Export > Image does not offer a "Save as" window
        -> only Chrome and Edge can. Other browsers download the picture (check their download setting).
  After the password the page says "The page files could not be loaded"
        -> the assets folder is not next to index.html on the web host. Upload the whole folder.
  The page opens but shows only the password box
        -> enter the password. It must be opened over https:// or as a local file.
  Where is my output?
        -> in <client-name>/<yyyy-mm-dd-hh-mm-ss>/ next to the script (the console prints the exact folder).
           A client that is not in HUBSPOT_ACCOUNTS gives portal-<id>, and no portal gives no-client.

HOW THE CODE IS ORGANIZED
-------------------------
  lcs-graph.py          The launcher: checks Python and the packages, then runs the program. Keep it next to the
                        funnel folder.
  funnel/settings.py    USER DEFINED CONSTANTS (the block you edit) and RunSettings, the values of ONE run.
  funnel/clients.py     The HubSpot accounts shown in the setup window, each client's start date, and the names
                        made from a client's name (folder, heading, password).
  funnel/dialog.py      The setup window.
  funnel/errorlog.py    Collects warnings and errors and writes the errors/ log.
  funnel/clipboard.py   Copies the password to the clipboard.
  funnel/progress.py    The progress window (two bars and a small terminal).
  funnel/loader.py      Step 0 and 1: checks the bucket settings, reads the CSV (only the columns it needs).
  funnel/journeys.py    Step 2 to 4: which companies are charted, each company's journey, month-end snapshots.
  funnel/sankey.py      Step 5 and 6: boxes, ribbons and the Plotly figure.
  funnel/search_index.py  Step 7, first part: one data row per company for the search box and the popups.
  funnel/assets.py      Step 7, second part: the page's code, styles and Plotly library in the assets folder.
  funnel/page.py        Step 7, last part: the final page, encrypted with the password.
  funnel/cli.py         The command line and the order in which the steps run.
  funnel/deals.py       Reads the deals CSV and matches each deal to a company.
  funnel/dealflow.py    Deal stages, pipelines, the pink and teal lines and the open deal pipeline chart.
  funnel/context.py     The values the steps hand to each other.
  funnel/web/           The page itself as real files: funnel.js, funnel.css, page.html and lock.html. Edit them
                        like any web file; the program reads them every run.
Importing any of these files does no work: nothing opens, reads a file or exits until main() runs. The settings
of a run live in one RunSettings object that is passed along, so nothing global is overwritten.

RUNNING IT, FOLDERS AND THE PROGRESS WINDOW
-------------------------------------------
  Double-click run-funnel.bat (Windows) to start it without opening an editor. It runs lcs-graph.py with the Python
  launcher and keeps the window open if something goes wrong. Any option you add after the file name is passed on.
  input/    Put the HubSpot exports here. The file chooser in the setup window opens in this folder, and the default
            export is input/all-companies.csv. The folder is created when it is missing.
  output/   Every run writes a new folder output/<client-name>/<yyyy-mm-dd-hh-mm-ss>/ with index.html and assets/.
  errors/   Only when a run had a warning or an error: errors/<client-name>/<same name as the output folder>.log lists every
            warning and error of that run (a stopped run includes the traceback). A clean run writes nothing here.
  When you press Run in the setup window the page password is copied to the clipboard (it is never printed), so you can
  paste it straight into the page. A progress window then opens with two bars (overall and current stage) and a small
  terminal with the program's messages. It closes by itself when the page is ready and stays open if there is an error.
  The overall bar counts every part of the work (loading, each chart version, the assets folder, index.html, opening the
  browser) and shows two decimals; it stays just under 100% until the page has been written AND opened in the browser.
  The stage bar shows its own percentage as a number, like the overall bar.
  Use --no-progress (or SHOW_PROGRESS = False in funnel/settings.py) to run without it. Runs with --no-dialog never open it.

THE FUNNEL EXPORT FORMAT AND "SHOW NEW"
---------------------------------------
Export > Funnel writes one block per month, every stage a bullet, with the deal pipelines between Opp and Customer, one level in:
  * Opp: 74 (~)
  * Sales Pipeline
     * Prospect: Companies 15 (~), Deals 17 (~)
     * Closed:
        * Won: Companies 24 (~), Deals 30 (~)
        * Lost: Companies 9 (+1), Deals 14 (+3)
  * Customer: 726 (~)
"∼" (the tilde operator, which looks like ~ but never starts strike-through in Markdown) means no change since the month before. In
"Closed:" the leading word "Closed" is dropped from the stage name. CSV and MD use the same order (Section = the pipeline, Stage =
"Closed > Won").
"Show New" (Export menu, off at first) only works for the Current month. Under each stage that had new arrivals it writes the line
"New in this stage this month:" and then ONE bullet, "Companies: A, B, C" (the companies that FIRST reached the stage that month, the
same companies as the (+n) number). In the deal stages a second bullet, "Deals: ...", lists the deals that first reached the stage
(each deal with its company in brackets), the same as the Deals (+n) number. The newest arrivals come first (by the day they entered
the stage) and only the newest 25 are written, followed by "(+x more)". CSV and MD get "New company names" and "New deal names"
columns with every name, also newest first. Names are Markdown links to HubSpot; a "~" in a name is escaped. A pipeline whose only
closed stage is called "Closed" is written as one "Closed: ..." line, not "Closed:" over "Closed:".

When no deal matches a company (for example the deals file belongs to another account), the versions "Only companies with deals" and
"Only companies with closed-won deals" would be empty. They are not built, and the two menu choices are greyed out with "No company
matches yet". A chart that has companies but no ribbons (every company is new in the last month) also builds without an error.

COPYRIGHT AND BUILD ID. Every .py file starts with a plain copyright line naming Phil Mann as the authorized editor. The page
(a meta tag and a comment) and the banner of the separate funnel.js and funnel.css carry the same line and a 12 character BUILD ID
(a hash of the account, the run time and the version), so a copy of a page or of the code can be traced to the run that made it.
The ID changes with every run and does not change what the page does.

THE POPUP: COPY, HUBSPOT LINKS AND BACK
---------------------------------------
* The copy icon next to a popup's title copies the list as Markdown, exactly as the popup is set now: the group (In the stage at
  month end, Ever been in the stage, New this month, Only in stage for this month), Company or Deal list, the sort, the filter text,
  the Now boxes. It copies every company that matches, not only the first 500 shown. A toast says it worked.
* In the popup and in the copy, each company name is a link to its HubSpot record (the same link as in the details panel). A click on
  the rest of the row still opens the company's journey. Pages made without a portal ID, and anonymized pages, have no links.
* After a row is clicked, a Back button appears after the zoom buttons. It returns to the same popup with the same group, sort,
  filter, ticked boxes and scroll, even when choosing the company switched the page to the open or closed deal pipeline version.
  It goes away when the selection is cleared or another company is chosen another way.

THE "//" BREAK ON A JOURNEY LINE
--------------------------------
When a selected company's pink line (or a teal deal line) jumps over a stage, for example from Lead straight to SQL, a small gap
with two slanted bars is drawn in the middle of that stretch. The bars take the colour of the stage that was skipped (MQL
purple in that example; the first one when several were skipped). Only the lifecycle stages count; deal pipeline stages do not.

DEALS (optional)
----------------
Give the script a HubSpot deals export and the deals are blended into the chart between Opportunity and Customer.
  python lcs-graph.py companies.csv --deals deals.csv      (or use the Deals CSV box in the setup window)
Without a deals file nothing about deals appears on the page.

How a deal finds its company, in this order:
  1. The deal has an associated company in the export (the Associated Company IDs column): that company is used.
  2. No association, and the Company Name on the deal matches a company name exactly: attached to that company.
  3. Otherwise the deal name becomes a temporary company (marked "Temporary company" in its details).
A deals export that includes Associated Company IDs matches far more deals than names do. In HubSpot, add that column
when you export deals. Temporary companies enter Opportunity, so they add to the lifecycle counts.

Stages and pipelines: stage order inside a pipeline is inferred from the stage names and the closing dates, and the
pre-sales pipeline is drawn below the sales pipeline. If the order is wrong for an account, set DEAL_PIPELINE_ORDER
and DEAL_STAGE_ORDER in funnel/settings.py. The chart shows every pipeline, each on its own shaded background, and
each pipeline can be collapsed.

The deal pipeline starts closed: one "Deal Pipeline" box per month between Opportunity and Customer, and the ribbons of companies with deals run through it. The "Open deal pipeline" button in the toolbar (beside Show/Hide) opens it, and the same button then reads "Close deal pipeline". Open, every deal pipeline is one summary box per month (all pipelines start collapsed); click a pipeline name or its Show/Hide item to open it into its stages. Ribbons run through the boxes in every state. A deal that moved between pipelines (for example pre-sales to sales) gets a ribbon between them, using the stage dates HubSpot keeps for the earlier pipeline. Selecting a company that has deals opens only the pipelines it passed through, a company without deals closes the deal pipeline, and Clear closes it again. Export > Image works with or without a selected company. Opportunity and Customer come only from the lifecycle stage:
a deal never makes a company an Opportunity and a closed-won deal never makes it a Customer. "Deals without connected companies" in Show/Hide (off at first)
draws the temporary companies made from deals that match no company. The first deal is the pink line, other
deals are teal. The Help section in the page ("Deal Pipeline") has the full list of rules and menu items.

Size: every version also has an "open deal pipeline" twin for the usual combinations. A full build with deals is larger
and slower than one without (see "HOW THE PAGE IS KEPT SMALL"). Choosing Hide Pre-LeadCoverage or Show excluded while the deal pipeline is open closes the deal
flow, because those combinations have no open version.

CODE CHECKS (for anyone who changes the script)
-----------------------------------------------
  python -m pip install pytest ruff pyright           (once)
  python -m pytest                                    runs test_lcs_graph.py (fast, needs no internet)
  python -m ruff check lcs-graph.py funnel test_lcs_graph.py
  pyright
The settings for all three are in pyproject.toml. requirements.txt lists what the script itself needs.
```


## Exports without some "Date entered" columns

If the export has no "Date entered <stage>" column for a stage (for example SQL, Opportunity, Customer), companies currently in that stage are drawn there using "Date entered current stage". Companies that passed through the stage earlier cannot be known without the column, so re-export with all the lifecycle "Date entered" properties for the full history. The deal pipeline strip sits at the top when a chart has no Customer box.

## Deals and companies

When the deals export has HubSpot's own links ("Associated Company IDs (Primary)" and "Associated Company IDs"), each deal goes to its primary company, then to any other associated company. Deals with no association are not guessed by name, domain or date; they become deal-only companies (Show/Hide: "Show deal-only companies", off at first). A deal-only company is drawn only in the deal stages of the open deal pipeline, never as Opportunity or Customer, and turning the option on opens the deal pipeline. Export both files with all properties and all associations.

## Automatic file choice

When the script starts without a file on the command line, it scans the input folder and fills in both file boxes. It looks at `.csv` files with "compan" (company, companies) or "deal" in the name, checks that each has the columns of a real companies or deals export, and takes the newest of each by file creation date. The deals file must be for the same account: its associated company IDs (or company names) must be found in the companies file. If the newest deals file is for another account, older ones are tried; if none fits, the deals box stays empty. The companies file always has priority. What was chosen, and what was skipped, is shown in the setup window and printed in the terminal. You can still change either box.

## Anonymize all data

The Clear menu (the arrow) ends with "Anonymize all data". It redacts company, client and deal names, deal stage and pipeline names, owners, sources, domains, Record IDs and amounts (capitals X, lower case x, numbers #, punctuation -), removes logos and every link, calls the credit line "Created by an external agency" (no e-mail), and renames Pre-LeadCoverage to Pre-Engagement and HubSpot to CRM. Dates and stage movement stay. It is temporary: it lives in the open page only, survives view switches and Clear, and "Show real data" undoes it. Count-like values (such as Number of Associated Deals) stay as they are.
