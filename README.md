# Word AI Task Pane Add-in

This project is now a Word taskpane chatbot backed by LangGraph orchestration and OpenAI.

## What changed

- Replaced the old reader-only taskpane with a chat UI
- Added a backend `/api/chat` endpoint
- Added a LangGraph agent that can choose between Word tools
- Converted the existing document readers into agent tools:
  - `read_current_document`
  - `read_selected_text`
- Moved the OpenAI model and API key into `.env`

## Architecture

- `src/taskpane.js`: Collects live Word context from Office.js and sends chat turns to the backend
- `src/server/word-agent.mjs`: LangGraph orchestration, OpenAI model binding, and tool definitions
- `server.js`: Local HTTPS dev server plus the chat API

The browser never calls OpenAI directly. The taskpane reads the Word document and selection locally, then sends that structured context to the server for the agent to use as tools.

## Environment

Create or update `.env`:

```env
OPENAI_API_KEY=your_openai_api_key_here
OPENAI_MODEL=gpt-5.4-2026-03-05
PORT=3000
```

## Run locally

1. Install dependencies:

```powershell
npm install
```

2. Install the local HTTPS development certificate once:

```powershell
npm run setup-certs
```

3. Start the add-in in desktop Word:

```powershell
npm start
```

4. Optional smoke check for the LangGraph agent:

```powershell
npm run check
```

If `OPENAI_API_KEY` is still a placeholder, the smoke check will skip the live model call.
