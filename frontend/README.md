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

## Backend

The frontend only talks to the API. Start the backend first (`npm start` in the project root, port 3001), then `npm run dev` here.

| Variable | Default | Meaning |
|---|---|---|
| `VITE_API_URL` | `http://localhost:3001` in dev | Base URL of the Express backend. To change it, put it in `frontend/.env.local` (see `.env.example`). |

## How it works

The full frontend ↔ API flow, with every request and response model, is in [`docs/api-flow.md`](../docs/api-flow.md).

- **One API client:** `src/api/client.js` (`samples`, `compile`, `run`, `pipeline`, `comparePipeline`). Every function returns the `ok: true` body or throws an `ApiError { code, message, details }`.
- **One store:** `src/store/simStore.js` (Zustand). The server returns every snapshot and step at once. **Play, Pause, Back, Step cycle, Step instruction, Reset and Speed are client-side**: they only move `currentCycle` (pipeline mode) or `currentStep` (trace mode). Derived values such as the current snapshot live in `src/store/selectors.js`.
- **Changing any config value clears the results.**
- **Golden rule:** every number, color and highlight comes from API data. When a value is missing the UI shows "—" or an empty state.

Keyboard shortcuts: `Space` play/pause · `←` back · `→` step · `Shift+→` step instruction · `Ctrl/⌘+Enter` run.

## Structure

```
src/
├── api/        client.js, errors.js
├── store/      simStore.js, selectors.js, toastStore.js, uiStore.js
├── lib/        format.js, mips.js, predictors.js, chartTheme.js, useFitZoom.js
├── components/ Panel, FitPage, Badge, StageCell, Legend, EmptyState, Toast, HexValue, Button, Tooltip, Segmented, PageHeader, ProgramListing
├── layout/     AppShell, Toolbar, Sidebar, StatusBar, ConfigDrawer, RightPanel (Registers, Memory)
└── pages/      Editor, Dashboard, Execution, Predictor, Pipeline, Datapath, Signals, Compare (+ page sub-folders)
```

## Design tokens

All colors are CSS variables defined once in [`src/index.css`](src/index.css): the dark theme in `@theme static`, the light theme under `:root[data-theme='light']`. The theme toggle in the toolbar saves the choice in localStorage (`cv.theme`). Charts read the resolved colors through `useChartTheme()`.

| Palette | `night` #0B132B · `deep` #1C2541 · `pine` #2B3B56 · `moss` #3A506B · `sage` #5BC0DE · `mint` #F4D6B0 |
|---|---|
| Correct prediction | `correct` green |
| Mispredict / flush / error | `wrong` red |
| Stall | `stall` amber |
| Forwarding | `fwd` violet (dashed in SVG) |
| Taken / Not taken | `taken` orange #D97706 / `nottaken` blue |
| Changed value | `changed` cyan (800 ms glow) |
| Current cycle / selection | `highlight` outline |

Predictor identity colors are in `src/lib/predictors.js`, with a deeper light-mode set that reaches at least 3:1 on white (`usePredictorColors()`). They were checked for color-vision-deficiency separation and contrast against the panel surface. Below 150 ms per cycle the app root gets `.no-anim`, which turns animations off.
