const statusElement = document.getElementById("status");
const outputElement = document.getElementById("document-text");
const formattingElement = document.getElementById("formatting-details");
const readButton = document.getElementById("read-document");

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

function renderFormattingDetails(paragraphDetails) {
  if (!paragraphDetails.length) {
    formattingElement.innerHTML = '<p class="empty-state">No paragraph formatting details were found in this document.</p>';
    return;
  }

  formattingElement.innerHTML = paragraphDetails
    .map((paragraph, index) => {
      const chips = [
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
            <h3>Paragraph ${index + 1}</h3>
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

async function readDocument() {
  readButton.disabled = true;
  setStatus("Reading the current document and formatting details...");

  try {
    await Word.run(async (context) => {
      const body = context.document.body;
      const paragraphs = body.paragraphs;
      const ooxml = body.getOoxml();

      body.load("text");
      paragraphs.load(
        "items/text,items/style,items/alignment,items/font/bold,items/font/italic,items/font/underline,items/font/name,items/font/size,items/font/color"
      );
      await context.sync();

      const paragraphXmlDetails = parseDocumentOoxml(ooxml.value);
      const paragraphDetails = paragraphs.items.map((paragraph, index) => {
        const xmlParagraph = paragraphXmlDetails[index] ?? {};

        return {
          text: paragraph.text || "",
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

      outputElement.value = body.text || "";
      renderFormattingDetails(paragraphDetails);
      setStatus(body.text ? "Document text and formatting loaded." : "The document is empty.");
    });
  } catch (error) {
    console.error(error);
    formattingElement.innerHTML =
      '<p class="empty-state">Could not load formatting details for this document.</p>';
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
