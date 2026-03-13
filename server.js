const fs = require("fs");
const https = require("https");
const path = require("path");
const { pathToFileURL } = require("url");
const express = require("express");
const devCerts = require("office-addin-dev-certs");
require("dotenv").config();

const port = Number(process.env.PORT) || 3000;
const agentModuleUrl = pathToFileURL(path.join(__dirname, "src", "server", "word-agent.mjs")).href;

let agentModulePromise;

async function getAgentModule() {
  if (!agentModulePromise) {
    agentModulePromise = import(agentModuleUrl);
  }

  return agentModulePromise;
}

async function start() {
  const app = express();
  const httpsOptions = await devCerts.getHttpsServerOptions();

  app.use((_, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    next();
  });

  app.use(express.json({ limit: "10mb" }));
  app.use(express.static(path.join(__dirname, "src")));

  app.get("/manifest.xml", (_, res) => {
    res.type("application/xml");
    res.send(fs.readFileSync(path.join(__dirname, "manifest.xml"), "utf8"));
  });

  app.post("/api/chat", async (req, res) => {
    try {
      const { createWordAgentResponse } = await getAgentModule();
      const result = await createWordAgentResponse({
        apiKey: process.env.OPENAI_API_KEY,
        modelName: process.env.OPENAI_MODEL || "gpt-5.4-2026-03-05",
        messages: req.body?.messages ?? [],
        context: req.body?.context ?? {},
      });

      res.json(result);
    } catch (error) {
      console.error("Chat request failed.", error);
      res.status(500).json({
        error: error.message || "Unknown server error.",
      });
    }
  });

  app.post("/api/chat/stream", async (req, res) => {
    res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");

    try {
      const { streamWordAgentResponse } = await getAgentModule();

      for await (const event of streamWordAgentResponse({
        apiKey: process.env.OPENAI_API_KEY,
        modelName: process.env.OPENAI_MODEL || "gpt-5.4-2026-03-05",
        messages: req.body?.messages ?? [],
        context: req.body?.context ?? {},
      })) {
        res.write(`${JSON.stringify(event)}\n`);
      }

      res.end();
    } catch (error) {
      console.error("Streaming chat request failed.", error);
      res.write(
        `${JSON.stringify({
          type: "error",
          error: error.message || "Unknown server error.",
        })}\n`
      );
      res.end();
    }
  });

  https.createServer(httpsOptions, app).listen(port, () => {
    console.log(`Word add-in server running at https://localhost:${port}`);
  });
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
