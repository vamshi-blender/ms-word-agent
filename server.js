const fs = require("fs");
const https = require("https");
const path = require("path");
const express = require("express");
const devCerts = require("office-addin-dev-certs");

const port = Number(process.env.PORT) || 3000;

async function start() {
  const app = express();
  const httpsOptions = await devCerts.getHttpsServerOptions();

  app.use((_, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    next();
  });

  app.use(express.static(path.join(__dirname, "src")));
  app.get("/manifest.xml", (_, res) => {
    res.type("application/xml");
    res.send(fs.readFileSync(path.join(__dirname, "manifest.xml"), "utf8"));
  });

  https.createServer(httpsOptions, app).listen(port, () => {
    console.log(`Word add-in server running at https://localhost:${port}`);
  });
}

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
