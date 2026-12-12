import express from "express";
import cors from "cors";
import * as h from "./handlers.js";

// Never let a stray exception take the process down; log it and keep serving.
process.on("uncaughtException", (err) => console.error("uncaughtException:", err));
process.on("unhandledRejection", (reason) => console.error("unhandledRejection:", reason));

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

const send = (handler) => (req, res) => {
  const { status, body } = handler(req.body);
  res.status(status).json(body);
};

app.get("/api/health", (req, res) => res.json({ ok: true }));
app.get("/api/samples", send(h.samples));
app.post("/api/compile", send(h.compile));
app.post("/api/run", send(h.run));
app.post("/api/pipeline", send(h.pipeline));
app.post("/api/pipeline/compare", send(h.pipelineCompare));

// 404 for unknown routes, same error shape as everything else.
app.use((req, res) => {
  res.status(404).json({ ok: false, error: { code: "NOT_FOUND", message: `Cannot ${req.method} ${req.path}` } });
});

// Error handling: malformed JSON bodies -> 400 INVALID_JSON; anything else -> JSON, server stays up.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const message = err?.message ?? String(err);
  if (err?.type === "entity.parse.failed" || (err instanceof SyntaxError && err?.status === 400)) {
    return res.status(400).json({ ok: false, error: { code: "INVALID_JSON", message: `Malformed JSON body: ${message}` } });
  }
  const status = Number.isInteger(err?.status) && err.status >= 400 ? err.status : 500;
  return res.status(status).json({ ok: false, error: { code: "INTERNAL_ERROR", message } });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`API on http://localhost:${PORT}`));
