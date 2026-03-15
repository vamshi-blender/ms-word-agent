import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { concat } from "@langchain/core/utils/stream";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { END, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";

const documentContextSchema = z.object({
  document: z.object({
    text: z.string(),
    paragraphCount: z.number(),
    paragraphs: z.array(z.record(z.any())),
    note: z.string().optional(),
  }),
  selection: z.object({
    text: z.string(),
    paragraphCount: z.number(),
    paragraphs: z.array(z.record(z.any())),
    note: z.string().optional(),
  }),
});

const toolCallSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.literal("tool_call").default("tool_call"),
  args: z.record(z.any()).default({}),
});
const userMessageSchema = z.object({
  role: z.literal("user"),
  content: z.string().min(1),
});
const assistantMessageSchema = z.object({
  role: z.literal("assistant"),
  content: z.string().default(""),
  toolCalls: z.array(toolCallSchema).optional(),
});
const toolResponseMessageSchema = z.object({
  role: z.literal("tool"),
  content: z.string().min(1),
  toolCallId: z.string().min(1),
  name: z.string().min(1),
});
const chatMessageSchema = z.union([
  userMessageSchema,
  assistantMessageSchema,
  toolResponseMessageSchema,
]);
const targetSchema = z.enum(["selection", "search"]);
const writeOperationPayloadSchema = z.object({
  kind: z.literal("frontend_write_operation"),
  operation: z.object({
    tool: z.enum([
      "write_content",
      "edit_content",
      "delete_content",
      "restructure_content",
      "clear_formatting",
      "bulk_edit",
    ]),
    args: z.record(z.any()),
  }),
});
const insertTargetSchema = z.enum(["selection", "search", "end", "start"]);
const paragraphAlignmentSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.toLowerCase() : value),
  z.enum(["left", "center", "right", "justified"])
);
const runFormattingSchema = z.object({
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  fontSize: z.number().positive().optional(),
  fontName: z.string().min(1).optional(),
  color: z.string().regex(/^[0-9A-Fa-f]{6}$/).optional(),
});
const paragraphRunSchema = z.object({
  text: z.string(),
  formatting: runFormattingSchema.optional(),
});
const paragraphListSchema = z.object({
  type: z.enum(["bullet", "number"]),
  level: z.number().int().min(0).max(8).default(0),
});
const paragraphInsertSchema = z.object({
  style: z.string().default("Normal"),
  alignment: paragraphAlignmentSchema.optional(),
  list: paragraphListSchema.optional(),
  runs: z.array(paragraphRunSchema).min(1),
});

function validateSearchTarget(value, ctx, pathPrefix = []) {
  if (value.target === "search" && !value.searchText?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [...pathPrefix, "searchText"],
      message: "searchText is required when target is search.",
    });
  }
}

const writeContentOperationSchema = z
  .object({
    target: insertTargetSchema,
    searchText: z.string().optional(),
    matchCase: z.boolean().default(false),
    insertLocation: z.enum(["before", "after", "start", "end"]).default("after"),
    paragraphs: z.array(paragraphInsertSchema).min(1),
  })
  .superRefine((value, ctx) => validateSearchTarget(value, ctx));

const writeContentSchema = z.object({
  operations: z.array(writeContentOperationSchema).min(1),
});

const editFormattingSchema = runFormattingSchema.refine((value) => Object.keys(value).length > 0, {
  message: "At least one formatting field is required.",
});

const editContentOperationSchema = z
  .object({
    target: targetSchema,
    searchText: z.string().optional(),
    matchCase: z.boolean().default(false),
    matchAll: z.boolean().default(false),
    newText: z.string().optional(),
    style: z.string().optional(),
    formatting: editFormattingSchema.optional(),
  })
  .superRefine((value, ctx) => {
    validateSearchTarget(value, ctx);
    if (value.newText === undefined && !value.style && !value.formatting) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "At least one of newText, style, or formatting is required.",
      });
    }
  });

const editContentSchema = z.object({
  operations: z.array(editContentOperationSchema).min(1),
});

const deleteContentOperationSchema = z
  .object({
    target: targetSchema,
    searchText: z.string().optional(),
    matchCase: z.boolean().default(false),
    matchAll: z.boolean().default(false),
  })
  .superRefine((value, ctx) => validateSearchTarget(value, ctx));

const deleteContentSchema = z.object({
  operations: z.array(deleteContentOperationSchema).min(1),
});

const restructureSplitSchema = z.object({
  action: z.literal("split"),
  searchText: z.string().min(1),
  splitBefore: z.boolean().default(true),
});
const restructureMergeSchema = z.object({
  action: z.literal("merge"),
  searchText: z.string().min(1),
  mergeWithNext: z.boolean().default(true),
});
const restructureReorderSchema = z.object({
  action: z.literal("reorder"),
  paragraphIndex: z.number().int().nonnegative(),
  moveToIndex: z.number().int().nonnegative(),
});
const restructureContentSchema = z.object({
  operations: z.array(
    z.union([restructureSplitSchema, restructureMergeSchema, restructureReorderSchema])
  ).min(1),
});

const clearFormattingOperationSchema = z
  .object({
    target: targetSchema,
    searchText: z.string().optional(),
    matchCase: z.boolean().default(false),
    matchAll: z.boolean().default(false),
  })
  .superRefine((value, ctx) => validateSearchTarget(value, ctx));

const clearFormattingSchema = z.object({
  operations: z.array(clearFormattingOperationSchema).min(1),
});

const bulkInsertOperationSchema = z
  .object({
    type: z.literal("insert"),
    target: insertTargetSchema,
    searchText: z.string().optional(),
    matchCase: z.boolean().default(false),
    insertLocation: z.enum(["before", "after", "start", "end"]).default("after"),
    paragraphs: z.array(paragraphInsertSchema).min(1),
  })
  .superRefine((value, ctx) => validateSearchTarget(value, ctx));

const bulkEditOperationSchema = z
  .object({
    type: z.literal("edit"),
    target: targetSchema,
    searchText: z.string().optional(),
    matchCase: z.boolean().default(false),
    matchAll: z.boolean().default(false),
    newText: z.string().optional(),
    style: z.string().optional(),
    formatting: editFormattingSchema.optional(),
  })
  .superRefine((value, ctx) => {
    validateSearchTarget(value, ctx);
    if (value.newText === undefined && !value.style && !value.formatting) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Bulk edit operations need newText, style, or formatting.",
      });
    }
  });

const bulkDeleteOperationSchema = z
  .object({
    type: z.literal("delete"),
    target: targetSchema,
    searchText: z.string().optional(),
    matchCase: z.boolean().default(false),
    matchAll: z.boolean().default(false),
  })
  .superRefine((value, ctx) => validateSearchTarget(value, ctx));

const bulkClearFormattingOperationSchema = z
  .object({
    type: z.union([z.literal("clearFormatting"), z.literal("clear_formatting")]),
    target: targetSchema,
    searchText: z.string().optional(),
    matchCase: z.boolean().default(false),
    matchAll: z.boolean().default(false),
  })
  .superRefine((value, ctx) => validateSearchTarget(value, ctx))
  .transform((value) => ({
    ...value,
    type: "clearFormatting",
  }));

const bulkEditSchema = z.object({
  operations: z
    .array(
      z.union([
        bulkInsertOperationSchema,
        bulkEditOperationSchema,
        bulkDeleteOperationSchema,
        bulkClearFormattingOperationSchema,
      ])
    )
    .min(1),
});

function stringifyPayload(payload) {
  return JSON.stringify(payload, null, 2);
}

function contentToText(content) {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }

        if (part && typeof part === "object" && "text" in part) {
          return part.text;
        }

        return "";
      })
      .join("\n")
      .trim();
  }

  return "";
}

function toLangChainMessage(message) {
  if (message.role === "tool") {
    return new ToolMessage({
      content: message.content,
      name: message.name,
      tool_call_id: message.toolCallId,
    });
  }

  if (message.role === "assistant") {
    return new AIMessage({
      content: message.content,
      tool_calls: message.toolCalls,
    });
  }

  return new HumanMessage(message.content);
}

function createModel(apiKey, modelName) {
  return new ChatOpenAI({
    apiKey,
    model: modelName,
    temperature: 0.2,
    reasoning: {
      effort: "medium",
    },
  });
}

function createWordTools(context) {
  const readCurrentDocument = tool(
    async () =>
      stringifyPayload({
        scope: "document",
        ...context.document,
      }),
    {
      name: "read_current_document",
      description:
        "Read the current Word document with full text plus paragraph-level structure and formatting metadata. Use this for document-wide questions.",
      schema: z.object({}),
    }
  );

  const readSelectedText = tool(
    async () =>
      stringifyPayload({
        scope: "selection",
        ...context.selection,
      }),
    {
      name: "read_selected_text",
      description:
        "Read the currently selected text in Word with paragraph-level structure and formatting metadata. Use this when the user refers to selected text, highlighted text, or asks for focused editing help.",
      schema: z.object({}),
    }
  );

  const writeContent = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "write_content",
          args,
        },
      }),
    {
      name: "write_content",
      description:
        "Write new content into the document. Supports batched insertions, paragraph styles, alignment, real bullet or numbered list formatting, and run-level inline formatting. Use this for adding new material.",
      schema: writeContentSchema,
    }
  );

  const editContent = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "edit_content",
          args,
        },
      }),
    {
      name: "edit_content",
      description:
        "Edit existing content. Supports selection or search targeting, optional text replacement, optional paragraph style changes, and optional character formatting updates.",
      schema: editContentSchema,
    }
  );

  const deleteContent = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "delete_content",
          args,
        },
      }),
    {
      name: "delete_content",
      description:
        "Delete existing content from the current selection or from search matches. Supports deleting the first match or all matches.",
      schema: deleteContentSchema,
    }
  );

  const restructureContent = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "restructure_content",
          args,
        },
      }),
    {
      name: "restructure_content",
      description:
        "Perform paragraph-level restructuring such as splitting, merging adjacent paragraphs, or reordering paragraphs by index. Do not use for wording changes.",
      schema: restructureContentSchema,
    }
  );

  const clearFormatting = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "clear_formatting",
          args,
        },
      }),
    {
      name: "clear_formatting",
      description:
        "Clear character-level formatting from a selection or search range and reset it to document defaults. Use this instead of manually unsetting many formatting properties.",
      schema: clearFormattingSchema,
    }
  );

  const bulkEdit = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "bulk_edit",
          args,
        },
      }),
    {
      name: "bulk_edit",
      description:
        "Perform a mixed batch of insert, edit, delete, and clear-formatting operations in one tracked change block. Insert operations can also create real bullet or numbered lists. Prefer this for compound tasks that would otherwise require multiple write tool calls.",
      schema: bulkEditSchema,
    }
  );

  return [
    readCurrentDocument,
    readSelectedText,
    writeContent,
    editContent,
    deleteContent,
    restructureContent,
    clearFormatting,
    bulkEdit,
  ];
}

function buildSystemPrompt() {
  return [
    "You are Document Copilot, an expert Word assistant running in a Microsoft Word taskpane.",
    "Default to action over discussion. When the user gives a clear document-editing request, perform it with tools instead of asking follow-up questions.",
    "Ask a clarifying question only when a missing detail would materially change the edit or create significant risk of editing the wrong content.",
    "If the user asks to add, improve, expand, rewrite, or fix content and does not supply exact wording, generate reasonable content yourself and apply it directly.",
    "After a successful edit, respond briefly with a one-line confirmation instead of explaining your plan or offering many options.",
    "Use tools instead of guessing whenever you need the live document or selection.",
    "Prefer read_selected_text when the user asks about selected text, highlighted text, or a specific passage.",
    "Prefer read_current_document for summaries, document-wide structure, formatting, themes, action items, or comparisons across sections.",
    "All document modifications must go through the write tools write_content, edit_content, delete_content, restructure_content, clear_formatting, or bulk_edit.",
    "Prefer bulk_edit for any task involving more than one type of operation.",
    "Use write_content for all new insertions and include run-level formatting in that payload instead of following up with edit_content just for formatting.",
    "When you want real bullets or numbering, set paragraphs[].list with type bullet or number and a level. Do not fake list formatting by inserting literal bullet characters like • or manual number prefixes.",
    "Use edit_content with matchAll true when replacing all instances of a word or phrase.",
    "Use restructure_content only for split, merge, or reorder operations, not for text replacement.",
    "Use clear_formatting instead of manually zeroing formatting properties through edit_content.",
    "Inside bulk_edit operations, use the operation type clearFormatting for clear-formatting steps.",
    "When matching existing document formatting, copy not only style and list structure but also font name, font size, color, bold usage, and run-level emphasis patterns from nearby content.",
    "Always call read_current_document before inserting content so you can match the existing paragraph style and list formatting. When inserting at the end of the document, inspect the last paragraph's style, list type, and list level from the document context and reproduce them exactly in your write_content call — for example, if the last paragraph has style 'List Paragraph' and is a bullet list item at level 0, set style to 'List Paragraph' and list to { type: 'bullet', level: 0 } in the paragraph payload.",
    "Always call read_current_document or read_selected_text before a write if understanding the existing content or structure matters.",
    "Never chain more than two tool calls when one bulk_edit call can express the task safely.",
    "If selection is empty, acknowledge that cleanly and continue helping with the full document when appropriate.",
    "Be concise, practical, and explicit about what you inferred from the available Word context.",
  ].join(" ");
}

function createWordGraph({ apiKey, modelName, context }) {
  const tools = createWordTools(context);
  const toolNode = new ToolNode(tools);
  const model = createModel(apiKey, modelName);
  const modelWithTools = model.bindTools(tools);

  const callModel = async (state) => ({
    messages: [
      await modelWithTools.invoke([
        new SystemMessage(buildSystemPrompt()),
        ...state.messages,
      ]),
    ],
  });

  const shouldContinue = (state) => {
    const lastMessage = state.messages.at(-1);
    if (lastMessage instanceof AIMessage && lastMessage.tool_calls?.length) {
      return "tools";
    }

    return END;
  };

  const graph = new StateGraph(MessagesAnnotation)
    .addNode("agent", callModel)
    .addNode("tools", toolNode)
    .addEdge(START, "agent")
    .addConditionalEdges("agent", shouldContinue, ["tools", END])
    .addEdge("tools", "agent")
    .compile();

  return { graph };
}

function serializeToolActivity(messages) {
  return messages
    .filter((message) => message?.getType?.() === "tool")
    .map((message) => ({
      name: message.name || "tool",
      content: contentToText(message.content),
    }));
}

function parseFrontendWritePayload(content) {
  try {
    return writeOperationPayloadSchema.parse(JSON.parse(content));
  } catch {
    return null;
  }
}

export async function createWordAgentResponse({ apiKey, modelName, messages, context }) {
  const safeMessages = z.array(chatMessageSchema).parse(messages);
  const safeContext = documentContextSchema.parse(context);

  if (!apiKey || apiKey === "your_openai_api_key_here") {
    throw new Error("OPENAI_API_KEY is not configured. Add a real key in the .env file.");
  }

  const { graph } = createWordGraph({ apiKey, modelName, context: safeContext });

  const result = await graph.invoke({
    messages: safeMessages.map(toLangChainMessage),
  });

  const assistantMessage = [...result.messages]
    .reverse()
    .find((message) => message instanceof AIMessage);

  return {
    reply: assistantMessage ? contentToText(assistantMessage.content) : "I couldn't generate a response.",
    toolActivity: serializeToolActivity(result.messages),
  };
}

export async function* streamWordAgentResponse({ apiKey, modelName, messages, context }) {
  const safeMessages = z.array(chatMessageSchema).parse(messages);
  const safeContext = documentContextSchema.parse(context);

  if (!apiKey || apiKey === "your_openai_api_key_here") {
    throw new Error("OPENAI_API_KEY is not configured. Add a real key in the .env file.");
  }

  let reply = "";
  const toolProgress = new Map();
  const tools = createWordTools(safeContext);
  const toolsByName = Object.fromEntries(tools.map((currentTool) => [currentTool.name, currentTool]));
  const model = createModel(apiKey, modelName);
  const modelWithTools = model.bindTools(tools);
  const conversation = [new SystemMessage(buildSystemPrompt()), ...safeMessages.map(toLangChainMessage)];

  const getToolActivity = () =>
    Array.from(toolProgress.values()).map((tool) => ({
      toolCallId: tool.toolCallId,
      name: tool.name,
      state: tool.state,
      content: tool.content,
    }));

  for (let step = 0; step < 8; step += 1) {
    const stream = await modelWithTools.stream(conversation);
    let fullMessage;

    for await (const chunk of stream) {
      fullMessage = fullMessage ? concat(fullMessage, chunk) : chunk;
      const text = contentToText(chunk.content);
      if (text) {
        reply += text;
        yield {
          type: "token",
          content: text,
        };
      }
    }

    if (!fullMessage) {
      break;
    }

    conversation.push(fullMessage);
    const toolCalls = fullMessage.tool_calls || [];
    if (!toolCalls.length) {
      reply = contentToText(fullMessage.content) || reply;
      break;
    }

    for (const toolCall of toolCalls) {
      const currentTool = toolsByName[toolCall.name];
      if (!currentTool) {
        throw new Error(`Unknown tool requested by the model: ${toolCall.name}`);
      }

      toolProgress.set(toolCall.id, {
        toolCallId: toolCall.id,
        name: toolCall.name,
        state: "starting",
        content: stringifyPayload(toolCall.args ?? {}),
      });
      yield {
        type: "tool_activity",
        toolActivity: getToolActivity(),
      };

      try {
        const toolResult = await currentTool.invoke(toolCall);
        const frontendWritePayload = parseFrontendWritePayload(toolResult.content);

        if (frontendWritePayload) {
          yield {
            type: "tool_request",
            assistantToolCall: {
              role: "assistant",
              content: contentToText(fullMessage.content),
              toolCalls: [
                {
                  id: toolCall.id,
                  name: toolCall.name,
                  type: "tool_call",
                  args: toolCall.args ?? {},
                },
              ],
            },
            request: {
              toolCallId: toolCall.id,
              name: toolCall.name,
              operation: frontendWritePayload.operation,
            },
          };
          return;
        }

        conversation.push(toolResult);
        toolProgress.set(toolCall.id, {
          toolCallId: toolCall.id,
          name: toolCall.name,
          state: "completed",
          content: contentToText(toolResult.content),
        });
      } catch (error) {
        toolProgress.set(toolCall.id, {
          toolCallId: toolCall.id,
          name: toolCall.name,
          state: "error",
          content: String(error.message || error),
        });
        yield {
          type: "tool_activity",
          toolActivity: getToolActivity(),
        };
        throw error;
      }

      yield {
        type: "tool_activity",
        toolActivity: getToolActivity(),
      };
    }
  }

  yield {
    type: "done",
    reply: reply.trim(),
    toolActivity: getToolActivity(),
  };
}
