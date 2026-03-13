const path = require("path");
const { pathToFileURL } = require("url");
require("dotenv").config();

async function run() {
  const moduleUrl = pathToFileURL(path.join(__dirname, "word-agent.mjs")).href;
  const { createWordAgentResponse } = await import(moduleUrl);

  if (!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY === "your_openai_api_key_here") {
    console.log("Smoke check skipped live model call because OPENAI_API_KEY is still a placeholder.");
    return;
  }

  const result = await createWordAgentResponse({
    apiKey: process.env.OPENAI_API_KEY,
    modelName: process.env.OPENAI_MODEL || "gpt-5.4-2026-03-05",
    messages: [{ role: "user", content: "Summarize the current document." }],
    context: {
      document: {
        text: "Quarterly planning notes. Revenue increased by 12%. Hiring remains paused.",
        paragraphCount: 2,
        paragraphs: [
          { text: "Quarterly planning notes.", style: "Heading 1" },
          { text: "Revenue increased by 12%. Hiring remains paused.", style: "Normal" },
        ],
      },
      selection: {
        text: "",
        paragraphCount: 0,
        paragraphs: [],
        note: "No text is selected in Word.",
      },
    },
  });

  console.log("Smoke check succeeded.");
  console.log(result.reply);
}

module.exports = { run };
