const statusElement = document.getElementById("status");
const messagesElement = document.getElementById("messages");
const toolActivityElement = document.getElementById("tool-activity");
const composerElement = document.getElementById("composer");
const chatInputElement = document.getElementById("chat-input");
const sendButtonElement = document.getElementById("send-message");
const clearChatButtonElement = document.getElementById("clear-chat");
const toggleToolDetailsButtonElement = document.getElementById("toggle-tool-details");

let chatHistory = [];
let isBusy = false;
let showToolDetails = false;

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

  const insertionIndex = chatHistory.findIndex(
    (messageEntry) => messageEntry.role === "assistant" && !String(messageEntry.content || "").trim().length
  );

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

function updateToolToggleButton() {
  const hasToolCalls = chatHistory.some((message) => message.role === "tool_call");
  toggleToolDetailsButtonElement.hidden = !hasToolCalls;
  toggleToolDetailsButtonElement.classList.toggle("is-active", showToolDetails);
  toggleToolDetailsButtonElement.setAttribute("aria-pressed", showToolDetails ? "true" : "false");
  toggleToolDetailsButtonElement.title = showToolDetails ? "Collapse tool details" : "Expand tool details";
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

function renderMessages(options = {}) {
  messagesElement.innerHTML = getRenderableMessages()
    .map((message) => {
      if (message.role === "tool_call") {
        return renderToolMessage(message);
      }

      return `
        <article class="message message-${escapeHtml(message.role)}">
          <span class="message-role">${escapeHtml(message.role === "assistant" ? "Copilot" : "You")}</span>
          <p class="message-body">${escapeHtml(message.content)}</p>
        </article>
      `;
    })
    .join("");

  updateToolToggleButton();
  if (options.autoScroll !== false) {
    scrollMessagesToBottom();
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

function createAssistantPlaceholder() {
  const placeholder = {
    role: "assistant",
    content: "",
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

async function resolveTargetRange(context, target, searchText, options = {}) {
  const allowEmptySelection = Boolean(options.allowEmptySelection);

  if (target === "selection") {
    const range = context.document.getSelection();
    range.load("text");
    await context.sync();

    if (!allowEmptySelection && !range.text.trim()) {
      throw new Error("No text is currently selected in Word.");
    }

    return {
      range,
      matchedText: range.text || "",
    };
  }

  const searchResults = context.document.body.search(searchText, {
    matchCase: false,
    matchWholeWord: false,
  });
  searchResults.load("items/text");
  await context.sync();

  if (!searchResults.items.length) {
    throw new Error(`Could not find "${searchText}" in the document.`);
  }

  return {
    range: searchResults.items[0],
    matchedText: searchResults.items[0].text || "",
  };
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

function getParagraphInsertLocation(insertLocation) {
  if (insertLocation === "before" || insertLocation === "start") {
    return Word.InsertLocation.before;
  }

  return Word.InsertLocation.after;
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

async function executeInsertText(operationArgs) {
  return withTrackedChanges(async (context) => {
    const { range, matchedText } = await resolveTargetRange(
      context,
      operationArgs.target,
      operationArgs.searchText,
      { allowEmptySelection: true }
    );

    if (operationArgs.asParagraph) {
      range.insertParagraph(operationArgs.text, getParagraphInsertLocation(operationArgs.insertLocation));
    } else {
      range.insertText(operationArgs.text, getTextInsertLocation(operationArgs.insertLocation));
    }

    await context.sync();

    return {
      success: true,
      action: "insert_text",
      target: operationArgs.target,
      matchedText,
      insertedText: operationArgs.text,
    };
  });
}

async function executeEditText(operationArgs) {
  return withTrackedChanges(async (context) => {
    const { range, matchedText } = await resolveTargetRange(context, operationArgs.target, operationArgs.searchText);
    range.insertText(operationArgs.newText, Word.InsertLocation.replace);
    await context.sync();

    return {
      success: true,
      action: "edit_text",
      target: operationArgs.target,
      matchedText,
      newText: operationArgs.newText,
    };
  });
}

async function executeApplyFormatting(operationArgs) {
  return withTrackedChanges(async (context) => {
    const { range, matchedText } = await resolveTargetRange(context, operationArgs.target, operationArgs.searchText);
    const { formatting } = operationArgs;

    if (typeof formatting.bold === "boolean") {
      range.font.bold = formatting.bold;
    }

    if (typeof formatting.italic === "boolean") {
      range.font.italic = formatting.italic;
    }

    if (typeof formatting.underline === "boolean") {
      range.font.underline = formatting.underline ? "Single" : "None";
    }

    if (typeof formatting.fontSize === "number") {
      range.font.size = formatting.fontSize;
    }

    if (typeof formatting.fontName === "string") {
      range.font.name = formatting.fontName;
    }

    if (typeof formatting.color === "string") {
      range.font.color = formatting.color.replace("#", "").toUpperCase();
    }

    await context.sync();

    return {
      success: true,
      action: "apply_formatting",
      target: operationArgs.target,
      matchedText,
      formatting,
      warning:
        "Formatting-only changes may not appear as tracked changes in all Word versions. This is a Word API limitation.",
    };
  });
}

async function executeDeleteText(operationArgs) {
  return withTrackedChanges(async (context) => {
    const { range, matchedText } = await resolveTargetRange(context, operationArgs.target, operationArgs.searchText);
    range.insertText("", Word.InsertLocation.replace);
    await context.sync();

    return {
      success: true,
      action: "delete_text",
      target: operationArgs.target,
      matchedText,
    };
  });
}

async function executeWriteToolRequest(request) {
  const { operation } = request;

  switch (operation.tool) {
    case "insert_text":
      return executeInsertText(operation.args);
    case "edit_text":
      return executeEditText(operation.args);
    case "apply_formatting":
      return executeApplyFormatting(operation.args);
    case "delete_text":
      return executeDeleteText(operation.args);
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
        renderMessages();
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
  renderMessages();
  renderToolActivity([]);
  chatInputElement.value = "";
  setBusy(true);
  setStatus("Collecting live Word context for the agent...");

  try {
    const context = await collectWordContext();
    const requestMessages = [...chatHistory];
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

  clearChatButtonElement.addEventListener("click", () => {
    resetConversation();
    chatInputElement.focus();
  });

  toggleToolDetailsButtonElement.addEventListener("click", () => {
    showToolDetails = !showToolDetails;
    renderMessages({ autoScroll: false });
  });

  resetConversation();
});
