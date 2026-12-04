# دليل الـ Backend: ابدأ النهارده من غير ما تستنى حد

## الفكرة
إنت بتربط شغل الفريق ببعض في 5 endpoints. شغل الـ Parser والـ Exec Engine والـ Prediction **لسه ما خلصش**، فعملتلك **نسخ وهمية شغالة** منهم في `src/fakes/`، بنفس شكل الدوال اللي هيسلّموها بالظبط. الـ Pipeline **حقيقي** وجاهز.

كده تقدر تبني وتختبر الـ 5 endpoints كاملين **من النهارده**، ولما الزمايل يخلصوا **تغيّر سطر import واحد**.

```
src/
├── fakes/            ← وهمي مؤقت (Parser + Exec Engine + Prediction + البرامج الجاهزة)
├── pipeline/         ← حقيقي (أحمد)
└── server/
    ├── handlers.js   ← منطق الـ 5 endpoints (جاهز ومتختبر)
    └── app.js        ← Express: بيوصّل كل route بالـ handler بتاعه
tests/server.handlers.test.js   ← 10 اختبارات للـ endpoints
```

---

## التشغيل (مرة واحدة)

```bash
git checkout main
git pull
npm install express cors
npm test
npm start
```
- `npm test` لازم يطلع كله ✔.
- `npm start` بيشغّل السيرفر على `http://localhost:3001`.
- جرّب بـ **Thunder Client** في VS Code أو Postman.

---

## الـ 5 endpoints

الشكل الكامل للطلب والرد في `docs/frontend-prompt.md` (القسم 9). الـ handlers بترجّع نفس الشكل ده بالظبط.

| Endpoint | Body تجرّب بيه | بيرجّع |
|---|---|---|
| `GET /api/samples` | — | `[{ id, name, description, source }]` |
| `POST /api/compile` | `{ "source": "<source من samples>" }` | `{ ok, instructions, symbols, data, stats }` |
| `POST /api/run` | `{ "source": "…", "predictors": ["alwaysTaken","twoBit","gshare"] }` | `{ ok, program, execution, trace, results, ranking, winner }` |
| `POST /api/pipeline` | `{ "source": "…", "predictor": "twoBit", "config": { "forwarding": true } }` | `{ ok, program, snapshots, metrics, final, check }` |
| `POST /api/pipeline/compare` | `{ "source": "…", "predictors": ["alwaysTaken","alwaysNotTaken","twoBit"] }` | `{ ok, results: [{ predictor, metrics }], winner }` |

**أسهل طريقة تجرّب:** اعمل `GET /api/samples`، وانسخ `source` بتاع أي برنامج، وابعته في باقي الطلبات.

### الأرقام المتوقعة (عشان تتأكد إن كله شغال)
برنامج **Nested loops**:
- `/api/run`: 26 تعليمة، و10 branches، والدقة: alwaysTaken = 70، وtwoBit = 50، وalwaysNotTaken = 30.
- `/api/pipeline` بـ twoBit: 38 snapshot، وCPI = 1.46، و`check.matchesReference = true`.

برنامج **Load-use hazard**:
- `/api/pipeline`: 10 دورات بالـ forwarding، و**17** لو `"forwarding": false`.

### الأخطاء
كل الأخطاء بنفس الشكل:
```json
{ "ok": false, "error": { "code": "COMPILE_ERROR", "message": "…", "details": [ { "line": 3, "message": "…" } ] } }
```

| code | إمتى | HTTP |
|---|---|---|
| `EMPTY_SOURCE` | الكود فاضي | 400 |
| `COMPILE_ERROR` | فيه غلط في الكود (`details` فيها السطور) | 400 |
| `UNKNOWN_PREDICTOR` | اسم predictor مش موجود | 400 |
| `INVALID_CONFIG` | `tableSize` مش 8/16/32/64، أو `historyBits` مش من 1 لـ 8، أو `forwarding` مش true/false | 400 |
| `STEP_LIMIT` / `CYCLE_LIMIT` | البرنامج ما خلصش (loop مش بتخلص) | 400 |
| `RUNTIME_ERROR` | مثلاً `lw` من عنوان مش مضاعف 4 | 400 |
| `PIPELINE_MISMATCH` | نتيجة الـ pipeline مختلفة عن التنفيذ العادي (bug) | 500 |
| `INTERNAL_ERROR` | أي حاجة تانية | 500 |

---

## البيانات الوهمية: بتعمل إيه وحدودها

| الملف | بيقلّد شغل مين | بيعمل إيه | حدوده |
|---|---|---|---|
| `fakes/samples.js` | — | 3 برامج جاهزة: Nested loops، وSimple loop، وLoad-use | الـ 7 الحقيقيين هييجوا بعدين |
| `fakes/fakeParser.js` | Parser | `assemble(source)` بيرجّع التعليمات الجاهزة للبرنامج المطابق | **ما بيقراش كود حقيقي:** أي كود غير الـ 3 برامج بيرجّع Nested loops. ولو الكود فيه كلمة `ERROR` بيرجّع خطأ وهمي في السطر 3 (عشان تجرّب حالة الخطأ) |
| `fakes/fakeExecEngine.js` | Exec Engine | `execute(program)` بينفّذ فعلاً وبيطلّع الـ steps والـ trace والـ registers النهائية | شغال بجد للتعليمات المدعومة |
| `fakes/fakePredictors.js` | Prediction | `createPredictor(name, config)` و`runOnTrace(predictor, trace)` | 6 predictors: alwaysTaken، وalwaysNotTaken، وbtfnt، وoneBit، وtwoBit، وgshare. **مفيش tournament لسه** |

---

## لما الزمايل يخلصوا: التبديل

في أول سطر في `src/server/handlers.js`:
```js
import { assemble, execute, createPredictor, runOnTrace, PREDICTOR_NAMES, SAMPLES } from "../fakes/index.js";
```
هيتبدّل باستيراد من ملفاتهم الحقيقية، **وباقي الكود ما يتغيرش**، بشرط إنهم يلتزموا بنفس الأشكال:

| مين | لازم يصدّر | الشكل |
|---|---|---|
| Parser | `assemble(source)` | `{ instructions, data, symbols, errors }`، والتعليمات زي `docs/pipeline-contracts.md` القسم 1 |
| Exec Engine | `execute(program, maxSteps)` | `{ instructionsExecuted, steps, trace, finalRegisters, finalMemory }` |
| Prediction | `createPredictor(name, config)` و`runOnTrace(p, trace)` و`PREDICTOR_NAMES` | زي `fakes/fakePredictors.js` |
| (أي حد) | `SAMPLES` | `[{ id, name, description, source }]` للـ 7 برامج |

**بعد التبديل:** شغّل `npm test`. لو كله ✔ يبقى التجميع تمام. ولو حاجة فشلت، الاختبار هيقولك أنهي endpoint وأنهي رقم.

---

## قواعد مهمة
- **مفيش قاعدة بيانات.** الـ History في المتصفح عند الـ Frontend.
- **مفيش endpoints لـ Step أو Pause أو Reset.** الواجهة بتعملهم على الـ snapshots.
- **كل طلب = predictor جديد** (`createPredictor` كل مرة)، عشان النتايج ما تتأثرش ببعض.
- **السيرفر ما يقعش أبداً.** كل handler ملفوف بـ `safe(...)`، وأي exception بترجع رد JSON.
- **الـ Frontend** بيكلّمك على `http://localhost:3001`. اتفق معاه إنه يحط ده في `VITE_API_URL`.
