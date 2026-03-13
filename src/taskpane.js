const statusElement = document.getElementById("status");
const messagesElement = document.getElementById("messages");
const toolActivityElement = document.getElementById("tool-activity");
const composerElement = document.getElementById("composer");
const chatInputElement = document.getElementById("chat-input");
const sendButtonElement = document.getElementById("send-message");
const clearChatButtonElement = document.getElementById("clear-chat");
const promptChipElements = Array.from(document.querySelectorAll(".prompt-chip"));

let chatHistory = [];
let isBusy = false;

function setStatus(message) {
  statusElement.textContent = message;
}

function setBusy(nextBusy) {
  isBusy = nextBusy;
  chatInputElement.disabled = nextBusy;
  sendButtonElement.disabled = nextBusy;
  clearChatButtonElement.disabled = nextBusy;
  promptChipElements.forEach((element) => {
    element.disabled = nextBusy;
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function truncateText(value, maxLength = 280) {
  if (!value) {
    return "";
  }

  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}...` : value;
}

function normalizeColor(color) {
  if (!color) {
    return "#000000";
  }

  const clean = String(color).replace("#", "").trim();
  if (!clean) {
    return "#000000";
  }

  return clean.length === 6 ? `#${clean.toUpperCase()}` : color;
}

function getDirectChildren(node, localName) {
  return Array.from(node?.childNodes ?? []).filter((child) => child.nodeType === 1 && child.localName === localName);
}

function getFirstDirectChild(node, localName) {
  return getDirectChildren(node, localName)[0] ?? null;
}

function getAttributeByLocalName(node, localName) {
  return Array.from(node?.attributes ?? []).find((attribute) => attribute.localName === localName)?.value ?? "";
}

function getRunText(runNode) {
  return Array.from(runNode.childNodes).reduce((text, child) => {
    if (child.nodeType !== 1) {
      return text;
    }

    if (child.localName === "t") {
      return text + child.textContent;
    }

    if (child.localName === "tab") {
      return `${text}\t`;
    }

    if (child.localName === "br" || child.localName === "cr") {
      return `${text}\n`;
    }

    return text;
  }, "");
}

function parseParagraphXml(paragraphNode) {
  const propertiesNode = getFirstDirectChild(paragraphNode, "pPr");
  const styleNode = getFirstDirectChild(propertiesNode, "pStyle");
  const alignmentNode = getFirstDirectChild(propertiesNode, "jc");
  const numberingNode = getFirstDirectChild(propertiesNode, "numPr");
  const levelNode = getFirstDirectChild(numberingNode, "ilvl");
  const runs = [];

  const runNodes = Array.from(paragraphNode.childNodes).flatMap((child) => {
    if (child.nodeType !== 1) {
      return [];
    }

    if (child.localName === "r") {
      return [child];
    }

    if (child.localName === "hyperlink" || child.localName === "smartTag" || child.localName === "sdt") {
      return getDirectChildren(child, "r");
    }

    return [];
  });

  for (const runNode of runNodes) {
    const runPropertiesNode = getFirstDirectChild(runNode, "rPr");
    const fontsNode = getFirstDirectChild(runPropertiesNode, "rFonts");
    const sizeNode = getFirstDirectChild(runPropertiesNode, "sz");
    const colorNode = getFirstDirectChild(runPropertiesNode, "color");
    const underlineNode = getFirstDirectChild(runPropertiesNode, "u");
    const text = getRunText(runNode);

    if (!text) {
      continue;
    }

    runs.push({
      text,
      fontName:
        getAttributeByLocalName(fontsNode, "ascii") ||
        getAttributeByLocalName(fontsNode, "hAnsi") ||
        getAttributeByLocalName(fontsNode, "cs") ||
        "Inherited",
      fontSize: sizeNode ? Number(getAttributeByLocalName(sizeNode, "val")) / 2 : null,
      color: normalizeColor(getAttributeByLocalName(colorNode, "val")),
      bold: Boolean(getFirstDirectChild(runPropertiesNode, "b")),
      italic: Boolean(getFirstDirectChild(runPropertiesNode, "i")),
      underline: getAttributeByLocalName(underlineNode, "val") || (underlineNode ? "single" : "none"),
    });
  }

  return {
    text: runs.map((run) => run.text).join(""),
    style: getAttributeByLocalName(styleNode, "val") || "",
    alignment: getAttributeByLocalName(alignmentNode, "val") || "",
    isListItem: Boolean(numberingNode),
    listLevel: getAttributeByLocalName(levelNode, "val") || "",
    runs,
  };
}

function parseDocumentOoxml(ooxml) {
  if (!ooxml) {
    return [];
  }

  const parser = new DOMParser();
  const xml = parser.parseFromString(ooxml, "application/xml");
  const parserError = xml.querySelector("parsererror");

  if (parserError) {
    console.warn("Could not parse OOXML for formatting details.", parserError.textContent);
    return [];
  }

  return Array.from(xml.getElementsByTagName("*"))
    .filter((node) => node.localName === "p")
    .map((paragraphNode) => parseParagraphXml(paragraphNode));
}

function buildParagraphDetails(paragraphs, paragraphXmlDetails) {
  return paragraphs.items.map((paragraph, index) => {
    const xmlParagraph = paragraphXmlDetails[index] ?? {};

    return {
      text: xmlParagraph.text || paragraph.text || "",
      style: paragraph.style || xmlParagraph.style || "Normal",
      alignment: paragraph.alignment || xmlParagraph.alignment || "Left",
      font: {
        bold: Boolean(paragraph.font.bold),
        italic: Boolean(paragraph.font.italic),
        underline: paragraph.font.underline || "none",
        name: paragraph.font.name || "Default",
        size: paragraph.font.size || "Auto",
        color: paragraph.font.color || "000000",
      },
      isListItem: Boolean(xmlParagraph.isListItem),
      listLevel: xmlParagraph.listLevel || "",
      runs: (xmlParagraph.runs || []).slice(0, 10),
    };
  });
}

function createSnapshot(scope, text, paragraphDetails) {
  const trimmed = text.trim();
  return {
    text,
    paragraphCount: paragraphDetails.length,
    paragraphs: paragraphDetails,
    note: trimmed
      ? `${scope === "selection" ? "Selection" : "Document"} context captured from Word.`
      : scope === "selection"
        ? "No text is selected in Word."
        : "The current document is empty.",
  };
}

function createErrorSnapshot(scope, error) {
  return {
    text: "",
    paragraphCount: 0,
    paragraphs: [],
    note: `${
      scope === "selection" ? "Selection" : "Document"
    } context could not be read from Word. Error: ${error.message || error}`,
  };
}

async function readScopeSnapshot(context, source, scope) {
  const paragraphs = source.paragraphs;
  const ooxml = source.getOoxml();

  source.load("text");
  paragraphs.load(
    "items/text,items/style,items/alignment,items/font/bold,items/font/italic,items/font/underline,items/font/name,items/font/size,items/font/color"
  );
  await context.sync();

  const paragraphXmlDetails = parseDocumentOoxml(ooxml.value);
  const paragraphDetails = buildParagraphDetails(paragraphs, paragraphXmlDetails);

  return createSnapshot(scope, source.text || "", paragraphDetails);
}

async function tryReadScopeSnapshot(context, sourceFactory, scope) {
  try {
    return await readScopeSnapshot(context, sourceFactory(), scope);
  } catch (error) {
    console.warn(`Could not capture ${scope} context from Word.`, error);
    return createErrorSnapshot(scope, error);
  }
}

async function collectScopeSnapshot(scope) {
  return Word.run(async (context) => {
    const sourceFactory =
      scope === "selection"
        ? () => context.document.getSelection()
        : () => context.document.body;

    return tryReadScopeSnapshot(context, sourceFactory, scope);
  });
}

async function collectWordContext() {
  const [document, selection] = await Promise.all([
    collectScopeSnapshot("document"),
    collectScopeSnapshot("selection"),
  ]);

  return { document, selection };
}

function scrollMessagesToBottom() {
  messagesElement.scrollTop = messagesElement.scrollHeight;
}

function renderMessages() {
  messagesElement.innerHTML = chatHistory
    .map(
      (message) => `
        <article class="message message-${escapeHtml(message.role)}">
          <span class="message-role">${escapeHtml(message.role === "assistant" ? "Copilot" : "You")}</span>
          <p class="message-body">${escapeHtml(message.content)}</p>
        </article>
      `
    )
    .join("");

  scrollMessagesToBottom();
}

function renderToolActivity(toolActivity) {
  if (!toolActivity?.length) {
    toolActivityElement.hidden = true;
    toolActivityElement.innerHTML = "";
    return;
  }

  toolActivityElement.hidden = false;
  toolActivityElement.innerHTML = toolActivity
    .map(
      (item) => `
        <span class="tool-badge" title="${escapeHtml(truncateText(item.content, 180))}">
          ${escapeHtml(item.name)}
        </span>
      `
    )
    .join("");
}

function resetConversation() {
  chatHistory = [
    {
      role: "assistant",
      content:
        "I'm ready to help with the active Word document. Ask for a summary, review the selected text, inspect structure, or suggest edits.",
    },
  ];
  renderMessages();
  renderToolActivity([]);
  setStatus("Ready. Ask about the current document or the selected text.");
}

async function sendMessage(rawMessage) {
  const message = rawMessage.trim();
  if (!message || isBusy) {
    return;
  }

  chatHistory.push({ role: "user", content: message });
  renderMessages();
  renderToolActivity([]);
  chatInputElement.value = "";
  setBusy(true);
  setStatus("Collecting live Word context for the agent...");

  try {
    const context = await collectWordContext();
    setStatus("Thinking with LangGraph orchestration...");

    const response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: chatHistory,
        context,
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "The chat request failed.");
    }

    chatHistory.push({
      role: "assistant",
      content: payload.reply || "I couldn't generate a response.",
    });
    renderMessages();
    renderToolActivity(payload.toolActivity || []);
    setStatus(
      payload.toolActivity?.length
        ? `Ready. The agent used ${payload.toolActivity.length} tool${payload.toolActivity.length === 1 ? "" : "s"} in the last turn.`
        : "Ready. The agent answered without needing a tool call this turn."
    );
  } catch (error) {
    console.error(error);
    chatHistory.push({
      role: "assistant",
      content: `I hit a problem while processing that request: ${error.message || error}`,
    });
    renderMessages();
    renderToolActivity([]);
    setStatus("Could not complete the chat request.");
  } finally {
    setBusy(false);
  }
}

Office.onReady((info) => {
  if (info.host !== Office.HostType.Word) {
    setStatus("This add-in only runs in Microsoft Word.");
    setBusy(true);
    return;
  }

  composerElement.addEventListener("submit", async (event) => {
    event.preventDefault();
    await sendMessage(chatInputElement.value);
  });

  clearChatButtonElement.addEventListener("click", () => {
    resetConversation();
    chatInputElement.focus();
  });

  promptChipElements.forEach((element) => {
    element.addEventListener("click", async () => {
      await sendMessage(element.dataset.prompt || "");
    });
  });

  resetConversation();
});
