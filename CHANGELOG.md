# Changelog

All notable changes to Crystal are documented here. Versions before 3.0.0 were tagged `v1.x`–`v2.x`.

## [Unreleased]

## [3.3.0] - 2026-12-27

A major release introducing a ground-up native mobile UX redesign, Dashboard 3.0 with Dynamic Island widgets and inspectors, Planning 3.0, Accounts & Transactions 3.0, Investments & Reports 3.0, a streamlined navigation architecture, and a comprehensive security and persistence hardening pass.

### Added

#### Native Mobile UX Redesign (<768px)
- **iOS-first app shell & navigation.** New 5-tab floating glass bottom bar (`Home | Accounts | Activity | Plan | Browse`), full-screen `Browse` hub replacing the old overflow drawer, single-row flattened mobile sub-navigation (no double tab bars), and a continuous scroll-linked glass top bar (`--mobile-nav-progress`) with large-title collapse.
- **Native gestures & haptics.** Capacitor-ready haptics layer (`utils/haptics.ts`), interactive left-edge swipe-to-go-back with live drag offset and shadow, sheet background scaling (`scale(0.95)`) with scroll-coupled pull-to-dismiss, and in-sheet push navigation so pickers never stack nested sheets.
- **One-hand usability.** Mobile swipe actions (`SwipeableRow`) across Tasks, Accounts, Subscriptions, and Schedule; touch-scrubbable charts (`pan-y` scroll-safe scrubbing with haptic ticks); an auto-retracting `+` quick-add FAB (`52px ↔ 44px` on scroll); a native 7-column iOS month-grid `MobileDatePicker`; and a `visualViewport`-anchored `Clear | Amount | Done` numeric keyboard accessory bar.
- **Per-tab state & true back stack.** Each mobile bottom tab preserves its last sub-page and exact scroll offset; re-tapping an active tab pops to hub root or smoothly scrolls to top; detail views track their real origin (`< Home`, `< Accounts`, `< Browse`).
- **PWA polish.** Improved standalone experience on iOS, iPadOS, and macOS (safe areas, touch feedback, standalone dock clearance, overscroll handling).

#### Dashboard 3.0 & Dynamic Island Widgets
- **Redesigned Home experience.** New customizable layout engine, dashboard templates, `WelcomePriorityCenter`, hideable `QuickActionsBar`, and an inline `AskCrystalWidget`.
- **Dynamic Island widget suite & inspector panels.** Rebuilt Overview, Coming Up, Spending, and Wealth cards (`NetWorthHorizonCard`, `SafeToSpendCard`, `AccountsVaultCard`, `CardsStageCard`, `RecentActivityCard`, `TodayAgendaCard`, `SpendingCalendarCard`, `MoneyFlowEqualizerCard`, `PeriodFlowVesselsCard`, `AssetAllocationOrbitalCard`, `FinancialHealthBentoCard`, `InvestmentSnapshotTreemapCard`, `WealthVelocityAltitudeCard`, `KeyRatiosVitalsCard`, `GoalsArcsCard`, `NetWorthBridgeCard`), each with interactive drill-down inspectors and both dark obsidian and L2 light studio surfaces.
- **Clean backdrop setting** in Preferences to switch between the ambient mesh canvas and a crisp neutral studio backdrop.
- **Smart Insights, Opportunities Engine, and Watchlists** on Dashboard with lazy widget loading.

#### Planning 3.0 (Forecast, Calendar, Budgets, Goals, Subscriptions, Debt & Tasks)
- **Unified Forecast & Calendar engine.** Calendar now reads directly from the Forecast projection with persistent forecast overrides, a ledger layer, source filters, week view, cash-flow chart, and a searchable dated commitments register (including undated payables exposure and invoice installments).
- **Shared event detail sheet & impact preview.** Forecast, Calendar, Subscriptions, and account Coming Up rows open a shared event sheet with live move-impact previews, edit-scope previews, override remap review, and configurable business closures per series.
- **Reconciliation & matching.** Multiple payments can settle one bill; manual bill and recurring payment matching/unlinking; bank-sync match evidence previews, ambiguous-match flags, bulk approval previews, and one-click undo after approving matches.
- **Private calendar feed.** Publish a token-protected private calendar feed of upcoming financial dates.
- **Forecasting UX.** Daily transaction tooltip, slim waterfall breakdown, liquidity & joint transfer handling, payday awareness, same-day cash shortfall warnings, and missing FX disclosures.
- **Budgeting 3.0.** Strict budget-to-forecast isolation, seasonal monthly limits, an Annual Planner (tappable list on mobile, 5-column table on desktop), fixed-vs-variable month-end pacing, historical spending intelligence, advisory weekly suggestions, and coverage/collision previews.
- **Goals 3.0.** Goal lifecycle management, project goals, milestone deduplication, funding optimizer, canonical goal occurrence editing, and booked contribution reconciliation.
- **Subscriptions 3.0.** Improved service identity, lifecycle states, and actionable insights.
- **Debt Payoff 3.0.** Contract-aware payoff strategies integrated directly with Forecast.
- **Financial Action Center.** Prioritized action queue inside Tasks with recurring planning workflows, snooze/dismiss, and direct reconciliation links.

#### Accounts & Transactions 3.0
- **Financial core & account lifecycle.** Account scoping (`netWorth`, `reports`, `forecast`), safe deletion with impact previews, effective close dates, archiving closed accounts while keeping closed accounts with remaining balances counted, dated interest rates, notice periods / money-not-available-today tracking, and cash set aside for goals.
- **Cards, Loans, and Assets.** Deepened credit card, loan, and asset layouts, explicit trip payments, invoice installment schedules, receiving accounts on issued invoices, and ledger/queue deep-links from accounts.
- **Sync, import, ledger & review queue.** Upgraded bank sync, CSV import and recovery flows, ledger inspector, rules & merchants workspace upgrades, and automated Data Checks.

#### Investments & Reports 3.0
- **Investments 3.0.** Upgraded portfolio allocation & exposure breakdowns (type, currency, broker, owner, sector, geography), holdings workspace with CSV export and stale/locked price indicators, merged holding activity/lots, warrant workspace & tax payment account/currency support, and unified performance panels.
- **Reports 3.0.** Unified all line and area charts onto `Bklit LineChart` with consistent theming, tooltips, and benchmark chart layouts.

### Changed
- **Streamlined navigation & hub layout.** Consolidated sidebar/hub structure, folded related sub-pages (`Calendar | Subscriptions`, `Weekly recap | Wrapped`, `Invoices | Tax pack`, `Preferences | Categories | Tags`), and trimmed Home widgets to reduce clutter.
- **Unified mobile summary strips.** Standardized `PageHeader` stats on mobile into a compact single-row summary bar matching Overview and Forecast, and adapted secondary screens (`Budgeting` Annual view, `Weekly Recap` daily rhythm, `Merchants` detail, `Invoices` search) for mobile.
- **Accessibility.** Added polite mobile route-change `aria-live` announcements, in-sheet push/pop VoiceOver focus management, valid calendar ARIA groups, `tabIndex={-1}` on hidden swipe trays, Dynamic Type `min-h`/`rem` sizing, and `prefers-contrast: more` / `forced-colors: active` / `prefers-reduced-motion: reduce` guards.

### Removed
- Removed the **Challenges**, **FIRE**, and **Help** pages to streamline navigation and keep focus on core money management and forecasting.
- Removed experimental/unwanted Planning views (forecast modes, Scenario Studio, forecast snapshots, explicit spending allowances, sinking-fund virtual reserves, and subscription what-if planner).

### Fixed
- **Financial engine accuracy.** Stabilized loan, credit card, warrant tax, and balance engines; hardened partial-installment reconciliation, warrant remediation, backend parity, analytics reconciliation across accounts/investments/reports, rounded full investment sales, and lowercase ticker lookups.
- **Persistence & restore.** Hardened HTTP `409` conflict recovery, monotonic revisions, deterministic merges, schema bounds, duplicate-row deduplication across backup restore retries, and foreground refresh for clean clients.
- **Planning & alerts.** Fixed weekend due dates, unpaid bill remainders, invoice/debt reservation ordering in low-balance alerts, recurring receipt explanations (deleted, reduced, reversed), and FX coverage checks in affordability/liquidity guidance.
- **Investments & review.** Prevented holding detail modal double-mounts, restored cross-account transfer matching, added manual ledger pairing, opened the editor from synced detail views, and improved web price scanning.
- **Docker builds.** Included shared `server/src` planning, slice registry, and warrant matcher modules in the frontend Docker build context.

### Performance
- **68.7% smaller initial JS entry bundle** (`2.67 MB → 837 kB`, `803 kB → 266 kB` gzip) by lazy-loading `CommandCenter`, `AskCrystalPanel`, `KeyboardShortcutsModal`, `SyncedTransactionsDrawer`, `LockScreen`, `StandaloneBankCallback`, and decoupling `VectorBasemap` (`1.23 MB`), `AddTransactionModal`, and `TransactionDetailModal` from initial load.
- Added vendor chunk splitting (`vendorReact`, `charts`, `validation`), mobile-first idle preloading of all 5 bottom tabs, `content-visibility: auto` on mobile ledger groups/rows, and suppressed background `/api/assistant` `401` calls in Demo mode.

### Security
- Completed the Phase 02 security audit & regression suite.
- Hardened SSRF guards and smart-fetch URL validation, MCP tool/schema caps, auth lockout, CSRF protection, server-issued single-use Enable Banking OAuth state nonces (`SEC-006`), and fail-closed encryption key handling.
- Hardened Docker Compose (`no-new-privileges:true`, `cap_drop: [ALL]` on backend, frontend healthcheck) and `nginx.conf` limits.
- Patched high/critical dependency advisories (`cross-spawn`, `es-toolkit`).

### Configuration & Database
- **`.env.example` security defaults updated:** `ENCRYPTION_SECRET` should be set independently from `JWT_SECRET`; `BCRYPT_ROUNDS` default raised to `12`; `SESSION_DURATION_MS` shortened to `172800000` (48 hours); added `TRUST_PROXY_HOPS=1` and `AUTH_COOKIE_SECURE=true`.
- **Database migrations (automatic on startup):** Added `planning_calendar_feeds` and `enable_banking_auth_states` tables, plus `financial_data.last_request_id`.

## [3.2.0] - 2026-11-16

Ask Crystal, a Tax pack, FIRE and debt planning, a review drawer for synced transactions, and a hardening and performance pass over the whole app.

### Added

#### Ask Crystal and connections
- **Ask Crystal.** Ask about your money in plain words ("What did I spend eating out last month?", "Can I afford 2,000 in March?"). Open it with Ctrl or ⌘ and `/`, or from search. The numbers are looked up in your browser with the same calculations the rest of Crystal uses, so they match what you see; the model only chooses what to look up and words the answer. "How I found this" lists every lookup, and any figure in an answer that no lookup contained is flagged. It can also suggest tidy-ups, which you approve before anything changes.
- **Choose how it thinks** (Settings, Connections, Ask Crystal). Download a model to the built-in engine from inside the app, with live progress, or connect a model server you already run (Ollama, LM Studio, llama.cpp, vLLM, or a hosted service). The key is stored encrypted on the server and never sent back to the browser. Ask Crystal also gets a server-side agent loop and read-only outside MCP servers, and more tools to look things up with.
- **Built-in engine** (optional). `docker compose --profile ai up -d` starts an Ollama container next to Crystal. It is off unless asked for.
- **Scoped API tokens** and a read-only **MCP server** at `/api/mcp`, so other tools and assistants can read your data without a full login.
- **Alert rules** and the API token screen were reworked in Settings, Connections.
- **Newly synced transactions** open in a review drawer, with an unread marker on the notification centre, so a bank sync never lands unseen.

#### Planning and wealth
- **FIRE** rebuilt around the odds your money lasts, with saved settings and planned costs, Coast, Lean and Fat FIRE milestones, a pension offset and natural curves.
- **Debt payoff** planner (Planning): minimums, snowball and avalanche, a lump-sum windfall, leaving a debt out, and a trajectory chart to the horizon.
- **Life events** on the net-worth chart and in Wrapped, and a **Net worth bridge** widget (Wealth tab) showing what moved your net worth over the period, with valuation changes shown apart from market moves, the top movers and a comparison with the period before.
- **Investment performance** (XIRR, money put in against growth, concentration) and **Against an index** (your trades replayed into index funds, via Twelve Data).
- **Accounts**: a mortgage amortization chart, a pension growth simulator and spare-change milestones.
- **Trips**, found from the country on your transactions or from where you paid, with budgets, a category breakdown and an interactive route map.

#### Reports and look
- **Tax pack** (Reports): a year summary with amounts converted to your main currency, a per-country checklist and deductible rules (country from your city in Settings), encrypted documents on the server's disk, and a zip download.
- **Weekly recap** (Reports) with drill-downs, an optional Monday alert, and a year-over-year story in **Wrapped**.
- **Accent colours.** Five presets (Forest, Ocean, Plum, Copper, Graphite) in Preferences.
- **Charts** share one look across bars, heatmaps, gauges, pies, rings and sparklines, with new trend lines and ring grids, and tooltips that show the year when a chart spans several.
- **Help and README** now include a step-by-step setup guide (Twelve Data, Brandfetch, Enable Banking, alerts, API tokens and MCP, Ask Crystal, tax documents).

### Changed
- **Reports** are organised into groups with date presets. Summary is now an executive view with trajectory charts, a category donut and a 50/30/20 balance; the other reports show variance and pacing. Account, category and merchant filters match the Add Transaction dialog.
- **Logos and icons** appear on categories, merchants, tags and accounts across reports and screens, with a monogram when there is no logo.
- **Challenges and Wrapped** are more playful and use a compact layout.
- **Planning**: Tasks are an interactive kanban, Goals are easier to act on, and the forecast and calendar views were rebuilt.
- **Budgeting** shows a quick diff before you apply a change, flags unbudgeted spending and has a month picker.
- **Subscriptions** have a tighter layout, one place for alerts and better matching. **Rules**, the **Review queue**, the wallet's loyalty cards, the Add Bill dialog and the investments tables were polished.
- **Invoices** ask for confirmation when paid and link straight to the ledger entry.

### Fixed
- Bank links are kept when a bank connection is renewed.
- **Forecast**: overdue items look back seven days and the starting balance is anchored to today's actual balance. Overdue items can be marked expired.
- **Currency conversions** and the digest cache were corrected.
- **Bank sync and CSV import** are more resilient with several banks, and editing a CSV cell is safer.
- Saves no longer fire after load for no reason, and stale timers are cleaned up.
- A chunk that fails to load is retried instead of leaving a blank page; the collapsed sidebar menu handles Escape and screen readers.
- The server image builds on arm64 without hanging.

### Performance
- A 50,000-transaction ledger sorts, filters and matches without stalling (date-windowed matching, indexing and delta sync). Heavy dashboard tabs compute only when opened.

### Security
- Production CORS handling was hardened, the server stops at start-up if the database is unreachable rather than running on a stand-in, and payloads are validated.

### Configuration
- `TAX_DOCS_DIR`, `TAX_DOC_MAX_MB` (default 10) and `TAX_DOC_USER_MAX_MB` (default 500). Tax documents default to a folder inside `/app/config`, so that folder must be a volume you back up with the database. The backend image now creates it for the `node` user.
- `OLLAMA_URL` (default `http://ollama:11434`) is where the backend finds the built-in engine.
- `ASSISTANT_ALLOW_PRIVATE_URLS` (default `false`) lets Ask Crystal use a model server on your own network when other people share your server. When you are the only user it is always allowed.
- `ENCRYPTION_SECRET` is now passed through by `docker-compose.yml`. It encrypts bank keys, alert tokens, model keys and tax documents; empty falls back to `JWT_SECRET`. Set it once and never change it.
- New tables `api_tokens`, `assistant_settings`, `assistant_mcp_servers` and `tax_documents` are created on startup. nginx gets a streaming-friendly `/api/assistant/` location and forwards the original `Host`.
- Umbrel: the package now mounts a `backend-config` folder for tax documents.

## [3.1.0] - 2026-11-08

Annual Wrapped, alerts from the server and a subscription audit.

### Added
- **Annual Wrapped** (Reports, Wrapped). A year in review built from your ledger: what you kept, income and spending, net-worth change, best and toughest month, top merchants and categories, biggest purchase, busiest spending day, longest no-spend streak and kilometres driven. Pick any year with data, and copy a short summary.
- **Alerts from the server** (Settings, Connections). The server checks your data every 30 minutes and sends each alert once to ntfy, Gotify or a webhook, so it reaches you with Crystal closed. Alerts cover a checking account about to run low, a monthly budget nearly used or used up, the same payment charged twice, a recurring payment that costs more than expected, and a bank connection about to expire. The access token is stored encrypted on the server and never sent to the browser.
- **Subscription audit** (Subscriptions, Active). Yearly cost and its share of your income, the three biggest costs, and findings you can act on: price creep since a service started, a service with no recent charge, a trial about to end, and overlapping services (for example two streaming plans), with how much could be saved.

### Configuration
- `ALERTS_ENABLED` (default `true`) switches the alert scheduler on or off, and `ALERTS_INTERVAL_MINUTES` (default `30`, minimum `5`) sets how often it runs.
- `ALERTS_ALLOW_PRIVATE_URLS` (default `false`) allows alert destinations on your own network, such as a self-hosted ntfy or Gotify. Leave it off if other people use your server.
- New tables `alert_settings` and `alert_log` are created on startup.

## [3.0.1] - 2026-11-07

Enable Banking fixes and settings.

### Fixed
- **Enable Banking errors are no longer hidden.** When Enable Banking rejected a request, a proxy in front of the server (Cloudflare, nginx) replaced the answer with its own HTML page, so renewing or adding a bank showed a wall of HTML. The server now answers with a status proxies pass through, and the app shows the real message.
- **Callback URL.** A `REDIRECT_URI_NOT_ALLOWED` answer now names the exact URL that was sent and how to fix it. The URL can be set in Connections, Enable Banking (saved on the server) as well as with `ENABLE_BANKING_REDIRECT_URL`, which still wins. The connect dialog shows the URL to register.
- `docker-compose.yml` now passes `ENABLE_BANKING_REDIRECT_URL` to the backend; a value in `.env` was previously ignored.

### Added
- **Enable Banking application settings** on the Connections page: enter or change the application ID and private key (paste it or choose the `.pem` file), verified with Enable Banking before it is saved, with a clear message when a certificate is chosen instead of the private key. Remove them again at any time.

## [3.0.0] - 2026-11-07

Crystal 3.0 is a ground-up visual and structural redesign ("Rapport" look), plus a security hardening pass on the server and a rebuilt Enable Banking integration. It is the first release published as a multi-architecture (`linux/amd64` + `linux/arm64`) image and the first one packaged for the Umbrel App Store.

### Highlights

- **New design system.** A warm light canvas, forest green and amber accents, design tokens instead of raw colours, and a shared UI kit in `components/ui`. Every page was rebuilt on it.
- **New app shell.** Collapsible tree sidebar, top-level tab pills per hub, a bottom tool rail (search, quick add, sync, shortcuts, theme, privacy blur) and an animated theme toggle.
- **Server-enforced PIN lock**, a three-way sync merge and a hardened API (see Security).
- **Any main currency**, not just a fixed set.
- **Multi-arch images** and Umbrel App Store packaging.

### Added

#### Overview
- Overview tabs (Summary, Spending, Wealth, Coming up) with size-responsive widgets and vertical widget resizing with automatic layout switching.
- Net worth hero card with cash / investments / property / debts breakdown, "Needs you" action card, "Safe to spend" widget and a cash-horizon style net-worth chart.
- Gauges, spending calendar, goal rings, money-flow view, timeline agenda, cards widget and Bklit sparklines.
- Written summary sentence ("2 bills are due soon and 3 transactions need review") and KPI chips with period-over-period deltas.

#### Accounts
- Redesigned account pages with per-type layouts (cash, cards, loans, assets), linked accounts, tabs with deep links and a quick switcher.
- New **All Accounts** page with a flexible board layout, wallet-style cards with drag-and-drop ordering, and an "own vs. owe" breakdown.
- Rebuilt Activity tab with in/out charts; leased vehicles, future interest and honest balance curves; card APR and fees.
- Merchant logos on transactions and transfers, with a single, consistent logo-resolution rule across all views.

#### Transactions
- Rebuilt ledger, review queue and add/edit form with merchant suggestions and autofill from merchant rules.
- Hero card combining balance, cash flow and a places map; transaction scatter chart; row context menus, cell filters and improved selection.
- Category search and grouping in the transaction detail modal; icon-led segmented controls.

#### Planning
- **Forecast** rebuilt around a Bklit "cash horizon" chart: lowest-point marker, buffer suggestions, goal markers, a monthly ledger list view, and overdue items no longer stacking on Today.
- Budgets with exclusions and sub-goals; goals with monthly targets by account and by month; recurring-transaction lifecycle fields; insight cards.
- Planning hub, Calendar, Subscriptions and Tasks rebuilt on the new kit.

#### Investments
- Redesigned Portfolio, Holdings and Activity pages with an allocation ring, a portfolio rail and unit-price support.
- Honest valuation: positions without a current price are valued at their last trade and left out of the gain.

#### Banking & data
- **Enable Banking:** credential self-test, webhook ingestion, live rate-limit tracking, consent-expiry handling, sign-in methods and account types, automatic merchant and category detection, and sync that no longer undoes your manual edits.
- A single **Rules** model replaces the previous rule types.
- Rebuilt Settings, Data management, Reports, Invoices and Challenges pages.
- Rebuilt sign-in and onboarding.
- Maps: the MapLibre worker now ships with the build and falls back to raster tiles when vector tiles are unavailable.

#### Packaging & operations
- Docker images are built for `linux/amd64` and `linux/arm64` and published to `ghcr.io/samerberjawi/crystal` as `backend-vX.Y.Z` / `frontend-vX.Y.Z`.
- Umbrel App Store package (`crystal/`) with pinned image digests and derived secrets.
- `reset-password` CLI for administrators (`docker compose exec backend node dist/cli/reset-password.js <email>`).

### Changed
- Navigation: planning home and tab order now lead with Forecast; hubs are a collapsible tree with page tabs as top pills.
- Icon system unified on free-stroke rounded Hugeicons, with documented semantic classes (`docs/ICON_SYSTEM.md`).
- Dark mode: refreshed canvas and mesh colours, consistent checkbox and border styling, extra-large radius on surface cards.
- The abandoned "New UI" work-in-progress was removed; the redesign now lives in the main app.
- Unreachable code and unused chart components were deleted.

### Security
- Server-enforced PIN lock with rate limiting and lock rules.
- Hardened server: stricter validation, auth configuration, URL guard for outbound fetches, credential encryption.
- Dependency audit failures cleared (zod 4, body-parser, qs); CI now fails on high-severity production advisories.
- Three-way merge on save conflicts instead of last-write-wins.

### Fixed
- Focus outlines on overlays, ComboBox lock-up on account selection, date inputs not following the preference date format.
- Hook-order violation when opening the review queue; account tab lost when navigating back from a detail page.
- Cash accounts no longer load external logos; merchant logos are not assumed when none is configured.
- Sparkline spline overshoot, notification-bell alignment, keyboard-shortcuts modal not dismissing, dock backdrop scaling.
- Balances, forecasts and budget edits now add up consistently after account-model hardening.

### Upgrade notes
- The data format is unchanged; existing accounts load as before. Back up (Settings → Data management) before upgrading as usual.
- `JWT_SECRET` and `POSTGRES_PASSWORD` are required by the Docker stack. Pin the image tag to `v3.0.0` rather than `latest` for reproducible deployments.
- `npm run build` no longer rewrites the version once it is a release version (`X.Y.Z`); bump `version.ts` and `package.json` explicitly for releases.

[3.0.0]: https://github.com/SamerBerjawi/Crystal/releases/tag/v3.0.0
