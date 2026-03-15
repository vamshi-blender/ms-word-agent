const statusElement = document.getElementById("status");
const messagesElement = document.getElementById("messages");
const toolActivityElement = document.getElementById("tool-activity");
const composerElement = document.getElementById("composer");
const chatInputElement = document.getElementById("chat-input");
const sendButtonElement = document.getElementById("send-message");
const clearChatButtonElement = document.getElementById("clear-chat");
const toggleToolDetailsButtonElement = document.getElementById("toggle-tool-details");
const copyChatButtonElement = document.getElementById("copy-chat");

let chatHistory = [];
let isBusy = false;
let showToolDetails = false;
let copyFeedbackTimeout = null;

function pruneTransientMessages() {
  chatHistory = chatHistory.filter(
    (message) =>
      !(
        message.role === "assistant" &&
        !Array.isArray(message.toolCalls) &&
        !String(message.content || "").trim().length
      )
  );
}

function getRequestMessages() {
  return chatHistory.filter((message) => {
    if (message.role === "assistant") {
      return String(message.content || "").trim().length > 0 || Array.isArray(message.toolCalls) && message.toolCalls.length > 0;
    }

    if (message.role === "tool") {
      return (
        String(message.content || "").trim().length > 0 &&
        String(message.toolCallId || "").trim().length > 0 &&
        String(message.name || "").trim().length > 0
      );
    }

    return String(message.content || "").trim().length > 0;
  });
}

function getRenderableMessages() {
  return chatHistory.filter(
    (message) =>
      (
        ((message.role === "assistant" || message.role === "user") &&
          String(message.content || "").trim().length > 0) ||
        message.role === "tool_call"
      )
  );
}

function setStatus(message) {
  statusElement.textContent = message;
  statusElement.hidden = !message;
}

function setBusy(nextBusy) {
  isBusy = nextBusy;
  chatInputElement.disabled = nextBusy;
  sendButtonElement.disabled = nextBusy;
  clearChatButtonElement.disabled = nextBusy;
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

function formatJsonBlock(value) {
  if (!value) {
    return "";
  }

  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }

  return JSON.stringify(value, null, 2);
}

function upsertToolCallMessage(tool) {
  const existing = chatHistory.find(
    (message) => message.role === "tool_call" && message.toolCallId === tool.toolCallId
  );

  if (existing) {
    existing.name = tool.name || existing.name;
    existing.state = tool.state || existing.state;

    if (typeof tool.args !== "undefined") {
      existing.args = tool.args;
    }

    if (typeof tool.response !== "undefined") {
      existing.response = tool.response;
    }

    return existing;
  }

  const message = {
    role: "tool_call",
    toolCallId: tool.toolCallId,
    name: tool.name,
    state: tool.state || "",
    args: tool.args,
    response: tool.response,
  };

  let insertionIndex = -1;

  for (let index = chatHistory.length - 1; index >= 0; index -= 1) {
    const messageEntry = chatHistory[index];
    if (messageEntry.role === "assistant" && !String(messageEntry.content || "").trim().length) {
      insertionIndex = index;
      break;
    }
  }

  if (insertionIndex >= 0) {
    chatHistory.splice(insertionIndex, 0, message);
  } else {
    chatHistory.push(message);
  }

  return message;
}

function syncToolMessages(toolActivity) {
  for (const item of toolActivity || []) {
    const toolMessage = {
      toolCallId: item.toolCallId || `${item.name}-${item.state}`,
      name: item.name || "tool",
      state: item.state || "",
    };

    if (item.state === "starting") {
      toolMessage.args = item.content;
    } else {
      toolMessage.response = item.content;
    }

    upsertToolCallMessage(toolMessage);
  }
}

function renderToolMessage(message) {
  const argsMarkup =
    showToolDetails && message.args
      ? `
        <section class="tool-message-section">
          <span class="tool-message-label">Arguments</span>
          <pre class="tool-message-code">${escapeHtml(formatJsonBlock(message.args))}</pre>
        </section>
      `
      : "";

  const responseMarkup =
    showToolDetails && message.response
      ? `
        <section class="tool-message-section">
          <span class="tool-message-label">Response</span>
          <pre class="tool-message-code">${escapeHtml(formatJsonBlock(message.response))}</pre>
        </section>
      `
      : "";

  return `
    <article class="message message-tool">
      <div class="tool-message-header">
        <span class="message-role">Tool</span>
        <span class="tool-message-state">${escapeHtml(message.state || "")}</span>
      </div>
      <p class="tool-message-name">${escapeHtml(message.name || "tool")}</p>
      ${argsMarkup}
      ${responseMarkup}
    </article>
  `;
}

function updateCopyButton() {
  const hasConversation = getRenderableMessages().length > 0;
  copyChatButtonElement.hidden = !hasConversation;
  copyChatButtonElement.disabled = !hasConversation;
}

function updateToolToggleButton() {
  const hasToolCalls = chatHistory.some((message) => message.role === "tool_call");
  toggleToolDetailsButtonElement.hidden = !hasToolCalls;
  toggleToolDetailsButtonElement.classList.toggle("is-active", showToolDetails);
  toggleToolDetailsButtonElement.setAttribute("aria-pressed", showToolDetails ? "true" : "false");
  toggleToolDetailsButtonElement.title = showToolDetails ? "Collapse tool details" : "Expand tool details";
}

function formatCopyableMessage(message) {
  if (message.role === "tool_call") {
    const sections = [`Tool: ${message.name || "tool"}`];

    if (message.state) {
      sections.push(`State: ${message.state}`);
    }

    sections.push(`Arguments:\n${formatJsonBlock(message.args || {})}`);
    sections.push(`Response:\n${formatJsonBlock(message.response || {})}`);
    return sections.join("\n");
  }

  const speaker = message.role === "assistant" ? "Assistant" : "User";
  return `${speaker}:\n${String(message.content || "").trim()}`;
}

function buildConversationTranscript() {
  return getRenderableMessages()
    .map((message) => formatCopyableMessage(message))
    .join("\n\n");
}

async function copyConversationToClipboard() {
  const transcript = buildConversationTranscript();
  if (!transcript) {
    return;
  }

  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(transcript);
  } else {
    const fallback = document.createElement("textarea");
    fallback.value = transcript;
    fallback.setAttribute("readonly", "true");
    fallback.style.position = "fixed";
    fallback.style.opacity = "0";
    document.body.appendChild(fallback);
    fallback.select();
    document.execCommand("copy");
    document.body.removeChild(fallback);
  }

  copyChatButtonElement.textContent = "Copied";
  copyChatButtonElement.title = "Conversation copied";

  if (copyFeedbackTimeout) {
    clearTimeout(copyFeedbackTimeout);
  }

  copyFeedbackTimeout = window.setTimeout(() => {
    copyChatButtonElement.textContent = "Copy";
    copyChatButtonElement.title = "Copy conversation";
    copyFeedbackTimeout = null;
  }, 1600);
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

let userScrolledUp = false;

window.addEventListener("wheel", (e) => {
  if (e.deltaY < 0) {
    userScrolledUp = true;
  }
}, { passive: true });

window.addEventListener("touchstart", (e) => {
  window._touchStartY = e.touches[0].clientY;
}, { passive: true });

window.addEventListener("touchmove", (e) => {
  if (window._touchStartY !== undefined && e.touches[0].clientY > window._touchStartY) {
    userScrolledUp = true;
  }
}, { passive: true });

window.addEventListener("scroll", () => {
  const distanceFromBottom = document.body.scrollHeight - window.scrollY - window.innerHeight;
  if (distanceFromBottom <= 40) {
    userScrolledUp = false;
  }
});

function scrollMessagesToBottom() {
  if (!userScrolledUp) {
    window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" });
  }
}

function renderMessages(options = {}) {
  messagesElement.innerHTML = getRenderableMessages()
    .map((message) => {
      if (message.role === "tool_call") {
        return renderToolMessage(message);
      }

      const id = message._id || "";
      return `
        <article${id ? ` id="${id}"` : ""} class="message message-${escapeHtml(message.role)}">
          <p class="message-body">${escapeHtml(message.content)}</p>
        </article>
      `;
    })
    .join("");

  updateToolToggleButton();
  updateCopyButton();
  if (options.autoScroll !== false) {
    scrollMessagesToBottom();
  }
}

function updateStreamingMessage(message) {
  const el = message._id ? document.getElementById(message._id) : null;
  if (el) {
    el.querySelector(".message-body").textContent = message.content;
    scrollMessagesToBottom();
  } else {
    renderMessages();
  }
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
          ${escapeHtml(item.name)}${item.state ? ` (${escapeHtml(item.state)})` : ""}
        </span>
      `
    )
    .join("");
}

function resetConversation() {
  chatHistory = [];
  renderMessages();
  renderToolActivity([]);
  setStatus("");
}

let _msgIdCounter = 0;

function createAssistantPlaceholder() {
  const placeholder = {
    role: "assistant",
    content: "",
    _id: "msg-" + (++_msgIdCounter),
  };
  chatHistory.push(placeholder);
  renderMessages();
  return placeholder;
}

async function readNdjsonStream(response, handlers) {
  if (!response.body) {
    throw new Error("Streaming is not available in this environment.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }

      await handlers.onEvent(JSON.parse(trimmed));
    }
  }

  const lastLine = buffer.trim();
  if (lastLine) {
    await handlers.onEvent(JSON.parse(lastLine));
  }
}

async function withTrackedChanges(executor) {
  return Word.run(async (context) => {
    context.document.load("changeTrackingMode");
    await context.sync();
    context.document.changeTrackingMode = Word.ChangeTrackingMode.trackAll;
    await context.sync();

    try {
      // Word attributes tracked changes to the signed-in Office identity; we rely on that for AI edits.
      return await executor(context);
    } finally {
      context.document.changeTrackingMode = Word.ChangeTrackingMode.off;
      await context.sync();
    }
  });
}

function getTextInsertLocation(insertLocation) {
  if (insertLocation === "before") {
    return Word.InsertLocation.before;
  }

  if (insertLocation === "after") {
    return Word.InsertLocation.after;
  }

  if (insertLocation === "start") {
    return Word.InsertLocation.start;
  }

  return Word.InsertLocation.end;
}

function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function mapParagraphAlignment(alignment) {
  const mapped = {
    left: "left",
    center: "center",
    right: "right",
    justified: "both",
  };

  return mapped[alignment] || "left";
}

function mapWordAlignment(alignment) {
  const value = String(alignment || "").toLowerCase();

  if (value === "center") {
    return Word.Alignment?.centered || "Centered";
  }

  if (value === "right") {
    return Word.Alignment?.right || "Right";
  }

  if (value === "justified") {
    return Word.Alignment?.justified || "Justified";
  }

  return Word.Alignment?.left || "Left";
}

function buildRunsText(runs) {
  return runs.map((run) => run.text).join("");
}

function stripLeadingListMarker(text) {
  return String(text || "").replace(/^\s*(?:[\u2022\u25E6\u25AA\u25CF*-]+|\d+[\.\)]|[A-Za-z][\.\)])\s+/, "");
}

function normalizeParagraphText(paragraph) {
  const text = buildRunsText(paragraph.runs);
  return paragraph.list ? stripLeadingListMarker(text) : text;
}

function getParagraphInsertLocation(operation, index) {
  if (operation.target === "start") {
    return Word.InsertLocation.start;
  }

  if (operation.target === "end") {
    return Word.InsertLocation.end;
  }

  const requestedLocation = index === 0 ? operation.insertLocation : "after";

  return getTextInsertLocation(requestedLocation);
}

function getWordListLevel(level) {
  return Number.isInteger(level) ? level : 0;
}

function configureListLevel(list, listConfig) {
  const level = getWordListLevel(listConfig?.level);

  if (listConfig?.type === "number") {
    list.setLevelNumbering(level, Word.ListNumbering?.arabic || "Arabic");
    return;
  }

  list.setLevelBullet(level, Word.ListBullet?.solid || "Solid");
}

function buildParagraphOoxml(paragraph) {
  const paragraphProperties = [];
  if (paragraph.style) {
    paragraphProperties.push(`<w:pStyle w:val="${escapeXml(paragraph.style)}"/>`);
  }

  if (paragraph.alignment) {
    paragraphProperties.push(`<w:jc w:val="${mapParagraphAlignment(paragraph.alignment)}"/>`);
  }

  const runsMarkup = paragraph.runs
    .map((run) => {
      const formatting = run.formatting || {};
      const runProperties = [];

      if (formatting.bold) {
        runProperties.push("<w:b/>");
      }

      if (formatting.italic) {
        runProperties.push("<w:i/>");
      }

      if (formatting.underline !== undefined) {
        runProperties.push(`<w:u w:val="${formatting.underline ? "single" : "none"}"/>`);
      }

      if (formatting.fontSize !== undefined) {
        runProperties.push(`<w:sz w:val="${Math.round(formatting.fontSize * 2)}"/>`);
      }

      if (formatting.fontName) {
        runProperties.push(
          `<w:rFonts w:ascii="${escapeXml(formatting.fontName)}" w:hAnsi="${escapeXml(formatting.fontName)}"/>`
        );
      }

      if (formatting.color) {
        runProperties.push(`<w:color w:val="${escapeXml(formatting.color.replace("#", "").toUpperCase())}"/>`);
      }

      const runPropertiesMarkup = runProperties.length ? `<w:rPr>${runProperties.join("")}</w:rPr>` : "";
      return `<w:r>${runPropertiesMarkup}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`;
    })
    .join("");

  const paragraphPropertiesMarkup = paragraphProperties.length ? `<w:pPr>${paragraphProperties.join("")}</w:pPr>` : "";
  return `<w:p>${paragraphPropertiesMarkup}${runsMarkup}</w:p>`;
}

function buildParagraphsOoxml(paragraphs) {
  const paragraphsMarkup = paragraphs.map((paragraph) => buildParagraphOoxml(paragraph)).join("");

  return (
    `<?xml version="1.0" standalone="yes"?>` +
    `<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">` +
    `<pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml">` +
    `<pkg:xmlData>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>` +
    `</pkg:xmlData>` +
    `</pkg:part>` +
    `<pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml">` +
    `<pkg:xmlData>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${paragraphsMarkup}</w:body>` +
    `</w:document>` +
    `</pkg:xmlData>` +
    `</pkg:part>` +
    `</pkg:package>`
  );
}

function applyFormattingToRange(range, formatting) {
  if (formatting.bold !== undefined) {
    range.font.bold = formatting.bold;
  }

  if (formatting.italic !== undefined) {
    range.font.italic = formatting.italic;
  }

  if (formatting.underline !== undefined) {
    range.font.underline = formatting.underline
      ? Word.UnderlineType?.single || "Single"
      : Word.UnderlineType?.none || "None";
  }

  if (formatting.fontSize !== undefined) {
    range.font.size = formatting.fontSize;
  }

  if (formatting.fontName !== undefined) {
    range.font.name = formatting.fontName;
  }

  if (formatting.color !== undefined) {
    range.font.color = formatting.color.replace("#", "").toUpperCase();
  }
}

async function loadSearchResults(context, searchText, matchCase) {
  const results = context.document.body.search(searchText, {
    matchCase: Boolean(matchCase),
    matchWholeWord: false,
  });
  context.load(results, "items/text");
  await context.sync();

  if (!results.items.length) {
    throw new Error(`No match found for: "${searchText}"`);
  }

  return results.items;
}

async function resolveInsertRange(context, operation) {
  if (operation.target === "end") {
    return {
      range: context.document.body.getRange("End"),
      matchedText: "",
    };
  }

  if (operation.target === "start") {
    return {
      range: context.document.body.getRange("Start"),
      matchedText: "",
    };
  }

  if (operation.target === "selection") {
    const range = context.document.getSelection();
    range.load("text");
    await context.sync();

    return {
      range,
      matchedText: range.text || "",
    };
  }

  const results = await loadSearchResults(context, operation.searchText, operation.matchCase);
  return {
    range: results[0],
    matchedText: results[0].text || "",
  };
}

async function resolveTargetRanges(context, operation, options = {}) {
  const allowEmptySelection = Boolean(options.allowEmptySelection);

  if (operation.target === "selection") {
    const range = context.document.getSelection();
    range.load("text");
    await context.sync();

    if (!allowEmptySelection && !range.text.trim()) {
      throw new Error("No text is currently selected in Word.");
    }

    return [range];
  }

  const results = await loadSearchResults(context, operation.searchText, operation.matchCase);
  return operation.matchAll ? [...results].reverse() : [results[0]];
}

async function applyParagraphStyleToRange(context, range, style) {
  const paragraphs = range.paragraphs;
  context.load(paragraphs, "items");
  await context.sync();

  for (const paragraph of paragraphs.items) {
    paragraph.style = style;
  }
}

async function applyRunFormattingToParagraph(context, paragraph, runs) {
  const formattedRuns = runs.filter(
    (run) => run.formatting && Object.keys(run.formatting).length > 0 && String(run.text || "").length > 0
  );

  if (!formattedRuns.length) {
    return;
  }

  // If the paragraph has a single run covering the full text, apply formatting
  // directly to the paragraph range to avoid search failures on newly inserted
  // list paragraphs (Word API throws GeneralException when searching within them).
  if (formattedRuns.length === 1) {
    try {
      const range = paragraph.getRange();
      applyFormattingToRange(range, formattedRuns[0].formatting);
      await context.sync();
      return;
    } catch {
      // Fall through to search-based approach
    }
  }

  const remainingSearches = [];

  for (const run of formattedRuns) {
    const results = paragraph.search(run.text, {
      matchCase: true,
      matchWholeWord: false,
    });

    remainingSearches.push({
      formatting: run.formatting,
      results,
    });

    context.load(results, "items");
  }

  try {
    await context.sync();

    for (const search of remainingSearches) {
      const match = search.results.items[0];

      if (match) {
        applyFormattingToRange(match, search.formatting);
      }
    }

    await context.sync();
  } catch {
    // Run formatting failed (e.g. search within a new list paragraph), but the
    // paragraph itself was inserted successfully — swallow the error so the
    // caller reports success.
  }
}

async function inferLastParagraphFormatting(context) {
  const paragraphs = context.document.body.paragraphs;
  paragraphs.load("items");
  await context.sync();

  if (paragraphs.items.length === 0) return null;

  const last = paragraphs.items[paragraphs.items.length - 1];
  last.load("style,isListItem");
  await context.sync();

  last.load("alignment,font/name,font/size,font/color");
  await context.sync();

  if (!last.isListItem) {
    return {
      style: last.style,
      alignment: String(last.alignment || "").toLowerCase(),
      list: null,
      existingList: null,
      font: {
        fontName: last.font.name || undefined,
        fontSize: typeof last.font.size === "number" ? last.font.size : undefined,
        color: String(last.font.color || "").replace("#", "") || undefined,
      },
    };
  }

  last.listItem.load("level,listString");
  await context.sync();

  // Detect list type by checking if listString looks like a number (e.g. "1.", "2.")
  const listString = last.listItem.listString || "";
  const isNumbered = /^\d+[.)]\s*$/.test(listString.trim());
  return {
    style: last.style,
    alignment: String(last.alignment || "").toLowerCase(),
    list: { type: isNumbered ? "number" : "bullet", level: last.listItem.level },
    existingList: last.listItem.list,
    lastParagraph: last,
    font: {
      fontName: last.font.name || undefined,
      fontSize: typeof last.font.size === "number" ? last.font.size : undefined,
      color: String(last.font.color || "").replace("#", "") || undefined,
    },
  };
}

async function inferAnchorParagraphFormatting(context, range, operation) {
  const paragraphs = range.paragraphs;
  context.load(
    paragraphs,
    "items/style,items/alignment,items/isListItem,items/font/name,items/font/size,items/font/color,items/listItem/level,items/listItem/listString"
  );
  await context.sync();

  const anchorParagraph =
    operation.insertLocation === "before" || operation.insertLocation === "start"
      ? paragraphs.items[0]
      : paragraphs.items[paragraphs.items.length - 1];

  if (!anchorParagraph) {
    return null;
  }

  const listString = anchorParagraph.listItem?.listString || "";
  const isNumbered = /^\d+[.)]\s*$/.test(String(listString).trim());

  return {
    style: anchorParagraph.style || undefined,
    alignment: String(anchorParagraph.alignment || "").toLowerCase() || undefined,
    list: anchorParagraph.isListItem
      ? { type: isNumbered ? "number" : "bullet", level: anchorParagraph.listItem.level }
      : null,
    font: {
      fontName: anchorParagraph.font.name || undefined,
      fontSize: typeof anchorParagraph.font.size === "number" ? anchorParagraph.font.size : undefined,
      color: String(anchorParagraph.font.color || "").replace("#", "") || undefined,
    },
  };
}

function mergeFormattingDefaults(existingFormatting, fallbackFormatting) {
  if (!fallbackFormatting) {
    return existingFormatting;
  }

  return {
    ...fallbackFormatting,
    ...(existingFormatting || {}),
  };
}

function applyParagraphDefaults(paragraph, fallbackFormatting) {
  if (!fallbackFormatting) {
    return paragraph;
  }

  const nextParagraph = {
    ...paragraph,
    style: paragraph.style || fallbackFormatting.style,
    alignment: paragraph.alignment || fallbackFormatting.alignment,
    list: paragraph.list || fallbackFormatting.list || undefined,
    runs: paragraph.runs.map((run) => ({
      ...run,
      formatting: mergeFormattingDefaults(run.formatting, fallbackFormatting.font),
    })),
  };

  return nextParagraph;
}

async function performWriteContentOperation(context, operation) {
  const { range, matchedText } = await resolveInsertRange(context, operation);
  const staticAnchor = range;
  const trackedObjects = new Set();

  const trackObject = (object) => {
    if (!object || trackedObjects.has(object)) {
      return;
    }

    context.trackedObjects.add(object);
    trackedObjects.add(object);
  };

  trackObject(staticAnchor);

  // When inserting at end, always infer formatting from the last paragraph so
  // we can preserve surrounding formatting if the model omitted it.
  let inferredFormatting = null;
  if (operation.target === "end") {
    inferredFormatting = await inferLastParagraphFormatting(context);
  } else if (operation.target === "search" || operation.target === "selection") {
    inferredFormatting = await inferAnchorParagraphFormatting(context, range, operation);
  }

  try {
    const paragraphsToInsert = [...operation.paragraphs];
    const insertAfterAnchor =
      operation.target === "end" ||
      operation.target === "selection" && ["after", "end"].includes(operation.insertLocation) ||
      operation.target === "search" && ["after", "end"].includes(operation.insertLocation);
    const orderedParagraphs =
      operation.target === "start" || insertAfterAnchor ? [...paragraphsToInsert].reverse() : paragraphsToInsert;

    for (const currentParagraph of orderedParagraphs) {
      const paragraph = applyParagraphDefaults(currentParagraph, inferredFormatting);
      // Apply inferred formatting when the paragraph has no explicit style/list
      if (inferredFormatting && !paragraph.list && (!paragraph.style || paragraph.style === "Normal")) {
        if (inferredFormatting.style) paragraph.style = inferredFormatting.style;
        if (inferredFormatting.list) paragraph.list = inferredFormatting.list;
      }

      const fullText = normalizeParagraphText(paragraph);
      const location = getParagraphInsertLocation(operation, 0);
      let insertedParagraph;

      if (operation.target === "start" || operation.target === "end") {
        insertedParagraph = context.document.body.insertParagraph(fullText, location);
      } else {
        insertedParagraph = staticAnchor.insertParagraph(fullText, location);
      }

      trackObject(insertedParagraph);

      let createdList = null;
      if (paragraph.list) {
        await context.sync();
        createdList = insertedParagraph.startNewList();
        trackObject(createdList);
        configureListLevel(createdList, paragraph.list);
        insertedParagraph.listItem.level = getWordListLevel(paragraph.list.level);
      }

      try {
        if (paragraph.style) {
          insertedParagraph.style = paragraph.style;
        }

        if (paragraph.alignment) {
          insertedParagraph.alignment = mapWordAlignment(paragraph.alignment);
        }

        await context.sync();
      } catch (error) {
        console.warn("Could not apply paragraph-level formatting after insertion.", error);
      }

      await applyRunFormattingToParagraph(context, insertedParagraph, paragraph.runs);
    }

    return {
      target: operation.target,
      matchedText,
      paragraphsInserted: operation.paragraphs.length,
      insertedText: paragraphsToInsert.map((paragraph) => normalizeParagraphText(paragraph)).join("\n"),
    };
  } finally {
    if (trackedObjects.size) {
      for (const trackedObject of trackedObjects) {
        context.trackedObjects.remove(trackedObject);
      }

      try {
        await context.sync();
      } catch (error) {
        console.warn("Could not release tracked Word objects cleanly.", error);
      }
    }
  }
}

async function performEditContentOperation(context, operation) {
  const ranges = await resolveTargetRanges(context, operation);
  const matchedTexts = [];

  for (const range of ranges) {
    range.load("text");
    await context.sync();
    matchedTexts.push(range.text || "");

    if (operation.newText !== undefined) {
      range.insertText(operation.newText, Word.InsertLocation.replace);
    }

    if (operation.style) {
      await applyParagraphStyleToRange(context, range, operation.style);
    }

    if (operation.formatting) {
      applyFormattingToRange(range, operation.formatting);
    }
  }

  await context.sync();

  return {
    target: operation.target,
    matchedTexts,
    replaced: operation.newText !== undefined,
    style: operation.style || null,
    formattingChanged: Boolean(operation.formatting),
  };
}

async function performDeleteContentOperation(context, operation) {
  const ranges = await resolveTargetRanges(context, operation);
  const matchedTexts = [];

  for (const range of ranges) {
    range.load("text");
    await context.sync();
    matchedTexts.push(range.text || "");
    range.delete();
  }

  await context.sync();

  return {
    target: operation.target,
    deletedCount: matchedTexts.length,
    matchedTexts,
  };
}

async function performRestructureOperation(context, operation) {
  if (operation.action === "split") {
    const results = await loadSearchResults(context, operation.searchText, false);
    results[0].insertParagraph("", operation.splitBefore ? Word.InsertLocation.before : Word.InsertLocation.after);
    await context.sync();

    return {
      action: "split",
      searchText: operation.searchText,
      splitBefore: operation.splitBefore,
    };
  }

  const paragraphs = context.document.body.paragraphs;
  context.load(paragraphs, "items/text,items/style,items/alignment");
  await context.sync();

  if (operation.action === "merge") {
    const index = paragraphs.items.findIndex((paragraph) => paragraph.text.includes(operation.searchText));
    if (index === -1) {
      throw new Error(`Paragraph not found for merge: "${operation.searchText}"`);
    }

    const adjacentIndex = operation.mergeWithNext ? index + 1 : index - 1;
    if (!paragraphs.items[adjacentIndex]) {
      throw new Error("No adjacent paragraph to merge with.");
    }

    const firstParagraph = operation.mergeWithNext ? paragraphs.items[index] : paragraphs.items[adjacentIndex];
    const secondParagraph = operation.mergeWithNext ? paragraphs.items[adjacentIndex] : paragraphs.items[index];
    const combinedText = `${firstParagraph.text.trimEnd()} ${secondParagraph.text.trimStart()}`.trim();
    firstParagraph.getRange().insertText(combinedText, Word.InsertLocation.replace);
    secondParagraph.delete();
    await context.sync();

    return {
      action: "merge",
      searchText: operation.searchText,
      mergeWithNext: operation.mergeWithNext,
    };
  }

  if (operation.paragraphIndex >= paragraphs.items.length || operation.moveToIndex >= paragraphs.items.length) {
    throw new Error("Paragraph index out of bounds for reorder.");
  }

  if (operation.paragraphIndex === operation.moveToIndex) {
    return {
      action: "reorder",
      paragraphIndex: operation.paragraphIndex,
      moveToIndex: operation.moveToIndex,
      moved: false,
    };
  }

  const movingParagraph = paragraphs.items[operation.paragraphIndex];
  const anchorParagraph = paragraphs.items[operation.moveToIndex];
  const insertedParagraph = anchorParagraph.insertParagraph(
    movingParagraph.text,
    operation.paragraphIndex < operation.moveToIndex ? Word.InsertLocation.after : Word.InsertLocation.before
  );

  if (movingParagraph.style) {
    insertedParagraph.style = movingParagraph.style;
  }

  if (movingParagraph.alignment) {
    insertedParagraph.alignment = movingParagraph.alignment;
  }

  movingParagraph.delete();
  await context.sync();

  return {
    action: "reorder",
    paragraphIndex: operation.paragraphIndex,
    moveToIndex: operation.moveToIndex,
    moved: true,
  };
}

async function performClearFormattingOperation(context, operation) {
  const ranges = await resolveTargetRanges(context, operation);
  const matchedTexts = [];

  for (const range of ranges) {
    range.load("text");
    await context.sync();
    matchedTexts.push(range.text || "");
    range.font.bold = false;
    range.font.italic = false;
    range.font.underline = Word.UnderlineType?.none || "None";
    range.font.color = "000000";
    range.font.highlightColor = "none";
    range.font.size = 11;
    range.font.name = "Aptos";
  }

  await context.sync();

  return {
    target: operation.target,
    clearedCount: matchedTexts.length,
    matchedTexts,
  };
}

async function executeWriteContent(payload) {
  return withTrackedChanges(async (context) => {
    const results = [];
    for (const operation of payload.operations) {
      results.push(await performWriteContentOperation(context, operation));
    }

    return {
      success: true,
      action: "write_content",
      operations: results,
    };
  });
}

async function executeEditContent(payload) {
  return withTrackedChanges(async (context) => {
    const results = [];
    for (const operation of payload.operations) {
      results.push(await performEditContentOperation(context, operation));
    }

    return {
      success: true,
      action: "edit_content",
      operations: results,
    };
  });
}

async function executeDeleteContent(payload) {
  return withTrackedChanges(async (context) => {
    const results = [];
    for (const operation of payload.operations) {
      results.push(await performDeleteContentOperation(context, operation));
    }

    return {
      success: true,
      action: "delete_content",
      operations: results,
    };
  });
}

async function executeRestructureContent(payload) {
  return withTrackedChanges(async (context) => {
    const results = [];
    for (const operation of payload.operations) {
      results.push(await performRestructureOperation(context, operation));
    }

    return {
      success: true,
      action: "restructure_content",
      operations: results,
    };
  });
}

async function executeClearFormatting(payload) {
  return withTrackedChanges(async (context) => {
    const results = [];
    for (const operation of payload.operations) {
      results.push(await performClearFormattingOperation(context, operation));
    }

    return {
      success: true,
      action: "clear_formatting",
      operations: results,
      warning:
        "Formatting-only changes may not appear as tracked changes in all Word versions. This is a Word API limitation.",
    };
  });
}

async function executeBulkEdit(payload) {
  return withTrackedChanges(async (context) => {
    const results = [];

    for (const operation of payload.operations) {
      if (operation.type === "insert") {
        results.push(await performWriteContentOperation(context, operation));
      } else if (operation.type === "edit") {
        results.push(await performEditContentOperation(context, operation));
      } else if (operation.type === "delete") {
        results.push(await performDeleteContentOperation(context, operation));
      } else if (operation.type === "clearFormatting") {
        results.push(await performClearFormattingOperation(context, operation));
      }
    }

    return {
      success: true,
      action: "bulk_edit",
      operations: results,
      warning:
        "Formatting-only changes may not appear as tracked changes in all Word versions. This is a Word API limitation.",
    };
  });
}

async function executeWriteToolRequest(request) {
  const { operation } = request;

  switch (operation.tool) {
    case "write_content":
      return executeWriteContent(operation.args);
    case "edit_content":
      return executeEditContent(operation.args);
    case "delete_content":
      return executeDeleteContent(operation.args);
    case "restructure_content":
      return executeRestructureContent(operation.args);
    case "clear_formatting":
      return executeClearFormatting(operation.args);
    case "bulk_edit":
      return executeBulkEdit(operation.args);
    default:
      throw new Error(`Unsupported write operation: ${operation.tool}`);
  }
}

async function buildToolResponseMessage(request) {
  try {
    const result = await executeWriteToolRequest(request);
    return {
      role: "tool",
      name: request.name,
      toolCallId: request.toolCallId,
      content: JSON.stringify(result),
    };
  } catch (error) {
    return {
      role: "tool",
      name: request.name,
      toolCallId: request.toolCallId,
      content: JSON.stringify({
        success: false,
        action: request.operation.tool,
        error: error.message || String(error),
      }),
    };
  }
}

async function streamAgentTurn(requestMessages, context, assistantMessage) {
  setStatus("Streaming response from LangGraph orchestration...");

  const response = await fetch("/api/chat/stream", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messages: requestMessages,
      context,
    }),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error || "The chat request failed.");
  }

  let finalReply = "";
  let finalToolActivity = [];
  let pendingToolRequest = null;

  await readNdjsonStream(response, {
    async onEvent(event) {
      if (event.type === "token") {
        assistantMessage.content += event.content || "";
        updateStreamingMessage(assistantMessage);
        return;
      }

      if (event.type === "tool_activity") {
        finalToolActivity = event.toolActivity || [];
        syncToolMessages(finalToolActivity);
        renderMessages();
        renderToolActivity(finalToolActivity);
        return;
      }

      if (event.type === "tool_request") {
        pendingToolRequest = event;
        return;
      }

      if (event.type === "done") {
        finalReply = event.reply || assistantMessage.content || "I couldn't generate a response.";
        assistantMessage.content = finalReply;
        finalToolActivity = event.toolActivity || finalToolActivity;
        renderMessages();
        renderToolActivity(finalToolActivity);
        return;
      }

      if (event.type === "error") {
        throw new Error(event.error || "The streaming chat request failed.");
      }
    },
  });

  if (pendingToolRequest) {
    pruneTransientMessages();
    chatHistory = chatHistory.filter((message) => message !== assistantMessage);
    chatHistory.push(pendingToolRequest.assistantToolCall);

    const toolResponseMessage = await buildToolResponseMessage(pendingToolRequest.request);
    chatHistory.push(toolResponseMessage);
    upsertToolCallMessage({
      toolCallId: pendingToolRequest.request.toolCallId,
      name: pendingToolRequest.request.name,
      state: JSON.parse(toolResponseMessage.content).success ? "completed" : "error",
      args: JSON.stringify(pendingToolRequest.request.operation.args, null, 2),
      response: toolResponseMessage.content,
    });
    renderMessages();
    renderToolActivity([
      {
        name: pendingToolRequest.request.name,
        toolCallId: pendingToolRequest.request.toolCallId,
        state: JSON.parse(toolResponseMessage.content).success ? "completed" : "error",
        content: toolResponseMessage.content,
      },
    ]);

    const refreshedContext = await collectWordContext();
    const nextAssistantMessage = createAssistantPlaceholder();
    await streamAgentTurn(getRequestMessages(), refreshedContext, nextAssistantMessage);
    return;
  }

  if (!assistantMessage.content) {
    assistantMessage.content = finalReply || "I couldn't generate a response.";
    renderMessages();
  }

  setStatus(
    finalToolActivity.length
      ? `Ready. The agent used ${finalToolActivity.length} tool${finalToolActivity.length === 1 ? "" : "s"} in the last turn.`
      : ""
  );
}

async function sendMessage(rawMessage) {
  const message = rawMessage.trim();
  if (!message || isBusy) {
    return;
  }

  pruneTransientMessages();
  chatHistory.push({ role: "user", content: message });
  userScrolledUp = false;
  renderMessages();
  renderToolActivity([]);
  chatInputElement.value = "";
  setBusy(true);
  setStatus("Collecting live Word context for the agent...");

  try {
    const context = await collectWordContext();
    const requestMessages = getRequestMessages();
    const assistantMessage = createAssistantPlaceholder();
    await streamAgentTurn(requestMessages, context, assistantMessage);
  } catch (error) {
    console.error(error);
    pruneTransientMessages();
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

  chatInputElement.addEventListener("keydown", async (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      await sendMessage(chatInputElement.value);
    }
  });

  clearChatButtonElement.addEventListener("click", () => {
    resetConversation();
    chatInputElement.focus();
  });

  toggleToolDetailsButtonElement.addEventListener("click", () => {
    showToolDetails = !showToolDetails;
    renderMessages({ autoScroll: false });
  });

  copyChatButtonElement.addEventListener("click", async () => {
    try {
      await copyConversationToClipboard();
    } catch (error) {
      console.error("Could not copy the conversation.", error);
      setStatus("Could not copy the conversation.");
      window.setTimeout(() => {
        if (statusElement.textContent === "Could not copy the conversation.") {
          setStatus("");
        }
      }, 1800);
    }
  });

  resetConversation();
});
