# Core Vision — frontend

Educational web app for a MIPS 5-stage pipeline (IF, ID, EX, MEM, WB) and branch-prediction comparison.
React (Vite) + JavaScript, Tailwind CSS, Zustand, Recharts, React Router, CodeMirror 6.

## Run

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
npm run lint       # oxlint
```

## Mock vs real backend

| Variable | Default (`.env.development`) | Meaning |
|---|---|---|
| `VITE_USE_MOCK` | `true` | `true` → answers come from `src/mocks/*.json` after 300 ms; `false` → real `fetch` |
| `VITE_API_URL` | `http://localhost:3000` | Base URL of the Express backend |

To use the real backend, create `frontend/.env.local` with `VITE_USE_MOCK=false` (see `.env.example`) and restart `npm run dev`. That is the only change needed. In mock mode a **MOCK** button in the toolbar opens a dev menu (force the compile-error mock, see which scenario answers). See [`src/mocks/README.md`](src/mocks/README.md) for what the mock files contain and where they come from.

## How it works

The full frontend ↔ API flow, with every request and response model, is in [`docs/api-flow.md`](../docs/api-flow.md).

- **One API client:** `src/api/client.js` (`samples`, `compile`, `run`, `pipeline`, `comparePipeline`). Every function returns the `ok: true` body or throws an `ApiError { code, message, details }`.
- **One store:** `src/store/simStore.js` (Zustand). The server returns every snapshot and step at once. **Play, Pause, Back, Step cycle, Step instruction, Reset and Speed are client-side**: they only move `currentCycle` (pipeline mode) or `currentStep` (trace mode). Derived values such as the current snapshot live in `src/store/selectors.js`.
- **Changing any config value clears the results.**
- **History** is kept in `localStorage` as source, config and metrics, never snapshots. You can export it to JSON and import it back.
- **Golden rule:** every number, color and highlight comes from API or mock data. When a value is missing the UI shows "—" or an empty state.

Keyboard shortcuts: `Space` play/pause · `←` back · `→` step · `Shift+→` step instruction · `Ctrl/⌘+Enter` run.

## Structure

```
src/
├── api/        client.js (real/mock switch), mock.js, errors.js
├── mocks/      JSON responses + scenarios/ (see README there)
├── store/      simStore.js, selectors.js, historyStore.js, toastStore.js, uiStore.js
├── lib/        format.js, mips.js, predictors.js, chartTheme.js
├── components/ Panel, StatCard, Badge, StageCell, Legend, EmptyState, Toast, HexValue, Button, Tooltip, Segmented, PageHeader, ProgramListing
├── layout/     AppShell, Toolbar, Sidebar, StatusBar, ConfigDrawer, RightPanel (Registers, Memory), DevMenu
└── pages/      Dashboard, Editor, Execution, Predictor, Pipeline, Datapath, Signals, Compare, History (+ page sub-folders)
scripts/
└── generate-mocks.mjs   dev-only generator for src/mocks (never imported by the app)
```

## Design tokens

All colors are defined once in [`tailwind.config.js`](tailwind.config.js), which `src/index.css` loads with `@config`.

| Palette | `night` #051F20 · `deep` #0B2B26 · `pine` #163832 · `moss` #235347 · `sage` #8EB69B · `mint` #DAF1DE |
|---|---|
| Correct prediction | `correct` green |
| Mispredict / flush / error | `wrong` red |
| Stall | `stall` amber |
| Forwarding | `fwd` violet (dashed in SVG) |
| Taken / Not taken | `taken` orange / `nottaken` blue |
| Changed value | `changed` cyan (800 ms glow) |
| Current cycle / selection | `highlight` outline |

Predictor identity colors for charts are in `src/lib/predictors.js`. They were checked for color-vision-deficiency separation and contrast against the panel surface. Below 150 ms per cycle the app root gets `.no-anim`, which turns animations off.
