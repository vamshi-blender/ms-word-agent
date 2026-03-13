# Word AI Task Pane Add-in

This is a minimal Microsoft Word add-in that reads the active document body and shows the text inside a task pane.

## What it does

- Adds an `Open Reader` button to the Word `Home` tab
- Opens a task pane
- Reads the current document text with `Word.run(...)`
- Displays the text inside the task pane

## Project files

- `manifest.xml`: Office add-in manifest
- `server.js`: Local HTTPS server for Office to load the add-in
- `src/taskpane.html`: Task pane markup
- `src/taskpane.js`: Word API logic to read the document
- `src/taskpane.css`: Task pane styling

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

4. Stop the debugging session when finished:

```powershell
npm run stop
```

## Important note for OpenAI integration

When we add the OpenAI API, do not put your OpenAI API key in `taskpane.js` or any browser-side file. This add-in runs client-side, so the API call should go through your own backend service.
