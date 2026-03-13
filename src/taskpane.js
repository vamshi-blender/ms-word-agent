const statusElement = document.getElementById("status");
const outputElement = document.getElementById("document-text");
const formattingElement = document.getElementById("formatting-details");
const readDocumentButton = document.getElementById("read-document");
const readSelectionButton = document.getElementById("read-selection");

function setStatus(message) {
  statusElement.textContent = message;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function truncateText(value, maxLength = 180) {
  if (!value) {
    return "Empty paragraph";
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

function formatUnderline(value) {
  if (!value || value === "None" || value === "none") {
    return "No underline";
  }

  return value;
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
      underline: getAttributeByLocalName(underlineNode, "val") || (underlineNode ? "single" : "none")
    });
  }

  return {
    text: runs.map((run) => run.text).join(""),
    style: getAttributeByLocalName(styleNode, "val") || "",
    alignment: getAttributeByLocalName(alignmentNode, "val") || "",
    isListItem: Boolean(numberingNode),
    listLevel: getAttributeByLocalName(levelNode, "val") || "",
    runs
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

function buildChip(label, value) {
  return `<span class="chip">${escapeHtml(label)}: ${escapeHtml(value)}</span>`;
}

function setButtonsDisabled(isDisabled) {
  readDocumentButton.disabled = isDisabled;
  readSelectionButton.disabled = isDisabled;
}

function findDocumentParagraphIndex(paragraphRange, documentParagraphPositions, fromIndex = 0) {
  for (let index = fromIndex; index < documentParagraphPositions.length; index += 1) {
    const candidate = documentParagraphPositions[index];

    if (candidate.start === paragraphRange.start && candidate.end === paragraphRange.end) {
      return index;
    }

    const overlaps =
      paragraphRange.start <= candidate.end &&
      paragraphRange.end >= candidate.start &&
      !(paragraphRange.end < candidate.start || paragraphRange.start > candidate.end);

    if (overlaps) {
      return index;
    }
  }

  return -1;
}

function buildDocumentParagraphPositions(paragraphs, paragraphRanges) {
  return paragraphs.items.map((paragraph, index) => ({
    index,
    text: paragraph.text || "",
    start: paragraphRanges[index]?.start ?? 0,
    end: paragraphRanges[index]?.end ?? 0
  }));
}

function renderFormattingDetails(paragraphDetails, mode) {
  if (!paragraphDetails.length) {
    formattingElement.innerHTML = '<p class="empty-state">No paragraph formatting details were found in this document.</p>';
    return;
  }

  const isSelectionMode = mode === "selection";

  formattingElement.innerHTML = paragraphDetails
    .map((paragraph, index) => {
      const chips = [
        buildChip("Document Paragraph", paragraph.documentParagraphNumber),
        buildChip("Doc Chars", `${paragraph.documentRange.start}-${paragraph.documentRange.end}`),
        buildChip("Style", paragraph.style || "Normal"),
        buildChip("Alignment", paragraph.alignment || "Left"),
        buildChip("Font", `${paragraph.font.name || "Default"}, ${paragraph.font.size || "Auto"}pt`),
        buildChip("Color", normalizeColor(paragraph.font.color)),
        buildChip("Bold", paragraph.font.bold ? "Yes" : "No"),
        buildChip("Italic", paragraph.font.italic ? "Yes" : "No"),
        buildChip("Underline", formatUnderline(paragraph.font.underline))
      ];

      if (paragraph.isListItem) {
        chips.push(buildChip("List", paragraph.listLevel ? `Level ${paragraph.listLevel}` : "Yes"));
      }

      if (isSelectionMode && paragraph.selectedRange) {
        chips.push(buildChip("Selection Chars", `${paragraph.selectedRange.start}-${paragraph.selectedRange.end}`));
        chips.push(
          buildChip(
            "Selection In Paragraph",
            `${paragraph.selectedOffsets.start}-${paragraph.selectedOffsets.end}`
          )
        );
      }

      const runMarkup = paragraph.runs.length
        ? paragraph.runs
            .slice(0, 8)
            .map((run) => {
              const runChips = [
                buildChip("Font", `${run.fontName || "Inherited"}, ${run.fontSize || "Auto"}pt`),
                buildChip("Color", normalizeColor(run.color)),
                buildChip("Bold", run.bold ? "Yes" : "No"),
                buildChip("Italic", run.italic ? "Yes" : "No"),
                buildChip("Underline", formatUnderline(run.underline))
              ].join("");

              return `
                <div class="run-item">
                  <p class="run-text">${escapeHtml(run.text)}</p>
                  <div class="run-meta">${runChips}</div>
                </div>
              `;
            })
            .join("")
        : '<p class="field-value">No inline run formatting detected.</p>';

      return `
        <article class="format-card">
          <div class="format-card-header">
            <h3>${isSelectionMode ? `Selection Item ${index + 1}` : `Paragraph ${index + 1}`}</h3>
            <span class="badge">${paragraph.isListItem ? "List Item" : "Paragraph"}</span>
          </div>
          <div class="format-card-body">
            <div class="field-row">
              <span class="field-label">Text Preview</span>
              <p class="field-value">${escapeHtml(truncateText(paragraph.text))}</p>
            </div>
            <div class="meta-grid">
              <div class="field-row">
                <span class="field-label">Paragraph Properties</span>
                <div class="chip-list">${chips.join("")}</div>
              </div>
            </div>
            <div class="field-row">
              <span class="field-label">Inline Formatting</span>
              <div class="runs-list">${runMarkup}</div>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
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
        color: paragraph.font.color || "000000"
      },
      isListItem: Boolean(xmlParagraph.isListItem),
      listLevel: xmlParagraph.listLevel || "",
      runs: xmlParagraph.runs || []
    };
  });
}

function enrichParagraphDetailsWithPositions(
  paragraphDetails,
  sourceParagraphRanges,
  documentParagraphPositions,
  sourceRange,
  isSelectionMode
) {
  let lastMatchedIndex = 0;

  return paragraphDetails.map((paragraph, index) => {
    const paragraphRange = sourceParagraphRanges[index];
    const matchedIndex = findDocumentParagraphIndex(paragraphRange, documentParagraphPositions, lastMatchedIndex);
    const documentParagraph = matchedIndex >= 0
      ? documentParagraphPositions[matchedIndex]
      : {
          index,
          start: paragraphRange?.start ?? 0,
          end: paragraphRange?.end ?? 0
        };

    lastMatchedIndex = matchedIndex >= 0 ? matchedIndex : lastMatchedIndex;

    const selectedStart = isSelectionMode
      ? Math.max(sourceRange.start, documentParagraph.start)
      : documentParagraph.start;
    const selectedEnd = isSelectionMode
      ? Math.min(sourceRange.end, documentParagraph.end)
      : documentParagraph.end;

    return {
      ...paragraph,
      documentParagraphNumber: documentParagraph.index + 1,
      documentRange: {
        start: documentParagraph.start,
        end: documentParagraph.end
      },
      selectedRange: isSelectionMode
        ? {
            start: selectedStart,
            end: selectedEnd
          }
        : null,
      selectedOffsets: isSelectionMode
        ? {
            start: Math.max(0, selectedStart - documentParagraph.start),
            end: Math.max(0, selectedEnd - documentParagraph.start)
          }
        : null
    };
  });
}

async function readContent(mode) {
  const isSelectionMode = mode === "selection";
  setButtonsDisabled(true);
  setStatus(
    isSelectionMode
      ? "Reading the selected text and its formatting details..."
      : "Reading the current document and formatting details..."
  );

  try {
    await Word.run(async (context) => {
      const documentBody = context.document.body;
      const documentParagraphs = documentBody.paragraphs;
      const source = isSelectionMode ? context.document.getSelection() : documentBody;
      const paragraphs = source.paragraphs;
      const ooxml = source.getOoxml();
      const sourceRange = source.getRange();

      source.load("text");
      sourceRange.load("start,end");
      paragraphs.load(
        "items/text,items/style,items/alignment,items/font/bold,items/font/italic,items/font/underline,items/font/name,items/font/size,items/font/color"
      );
      if (isSelectionMode) {
        documentParagraphs.load("items/text");
      }
      await context.sync();

      const sourceText = source.text || "";

      if (isSelectionMode && !sourceText.trim()) {
        formattingElement.innerHTML =
          '<p class="empty-state">Select some text in Word, then click Read Selected Text.</p>';
        setStatus("No text is currently selected.");
        return;
      }

      const sourceParagraphRanges = paragraphs.items.map((paragraph) => {
        const paragraphRange = paragraph.getRange();
        paragraphRange.load("start,end");
        return paragraphRange;
      });

      const documentParagraphRanges = (isSelectionMode ? documentParagraphs.items : paragraphs.items).map((paragraph) => {
        const paragraphRange = paragraph.getRange();
        paragraphRange.load("start,end");
        return paragraphRange;
      });

      await context.sync();

      const paragraphXmlDetails = parseDocumentOoxml(ooxml.value);
      const paragraphDetails = buildParagraphDetails(paragraphs, paragraphXmlDetails);
      const documentParagraphPositions = buildDocumentParagraphPositions(
        isSelectionMode ? documentParagraphs : paragraphs,
        documentParagraphRanges
      );
      const positionedParagraphDetails = enrichParagraphDetailsWithPositions(
        paragraphDetails,
        sourceParagraphRanges,
        documentParagraphPositions,
        sourceRange,
        isSelectionMode
      );

      outputElement.value = sourceText;
      renderFormattingDetails(positionedParagraphDetails, mode);
      setStatus(
        sourceText
          ? isSelectionMode
            ? "Selected text, formatting, and document position loaded."
            : "Document text and formatting loaded."
          : "The document is empty."
      );
    });
  } catch (error) {
    console.error(error);
    formattingElement.innerHTML =
      '<p class="empty-state">Could not load formatting details for this document.</p>';
    setStatus(`Could not read the document: ${error.message || error}`);
  } finally {
    setButtonsDisabled(false);
  }
}

Office.onReady((info) => {
  if (info.host !== Office.HostType.Word) {
    setStatus("This add-in only runs in Microsoft Word.");
    setButtonsDisabled(true);
    return;
  }

  readDocumentButton.addEventListener("click", () => readContent("document"));
  readSelectionButton.addEventListener("click", () => readContent("selection"));
  setStatus("Ready. Open a Word document, then click Read Current Document or Read Selected Text.");
});
