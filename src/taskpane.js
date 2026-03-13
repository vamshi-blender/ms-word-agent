const statusElement = document.getElementById("status");
const outputElement = document.getElementById("document-text");
const readButton = document.getElementById("read-document");

function setStatus(message) {
  statusElement.textContent = message;
}

async function readDocument() {
  readButton.disabled = true;
  setStatus("Reading the current document...");

  try {
    await Word.run(async (context) => {
      const body = context.document.body;
      body.load("text");
      await context.sync();

      outputElement.value = body.text || "";
      setStatus(body.text ? "Document text loaded." : "The document is empty.");
    });
  } catch (error) {
    console.error(error);
    setStatus(`Could not read the document: ${error.message || error}`);
  } finally {
    readButton.disabled = false;
  }
}

Office.onReady((info) => {
  if (info.host !== Office.HostType.Word) {
    setStatus("This add-in only runs in Microsoft Word.");
    readButton.disabled = true;
    return;
  }

  readButton.addEventListener("click", readDocument);
  setStatus("Ready. Open a Word document, then click Read Current Document.");
});
