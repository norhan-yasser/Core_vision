import express from "express";
import cors from "cors";
import * as h from "./handlers.js";

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

const send = (handler) => (req, res) => {
  const { status, body } = handler(req.body);
  res.status(status).json(body);
};

app.get("/api/samples", send(h.samples));
app.post("/api/compile", send(h.compile));
app.post("/api/run", send(h.run));
app.post("/api/pipeline", send(h.pipeline));
app.post("/api/pipeline/compare", send(h.pipelineCompare));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`API on http://localhost:${PORT}`));
