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
    tool: z.enum(["insert_text", "edit_text", "apply_formatting", "delete_text"]),
    args: z.record(z.any()),
  }),
});

const insertTextSchema = z
  .object({
    text: z.string().min(1),
    target: targetSchema,
    searchText: z.string().optional(),
    insertLocation: z.enum(["after", "before", "end", "start"]),
    asParagraph: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.target === "search" && !value.searchText?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["searchText"],
        message: "searchText is required when target is search.",
      });
    }
  });

const editTextSchema = z
  .object({
    target: targetSchema,
    searchText: z.string().optional(),
    newText: z.string(),
  })
  .superRefine((value, ctx) => {
    if (value.target === "search" && !value.searchText?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["searchText"],
        message: "searchText is required when target is search.",
      });
    }
  });

const formattingSchema = z
  .object({
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    fontSize: z.number().positive().optional(),
    fontName: z.string().min(1).optional(),
    color: z
      .string()
      .regex(/^[0-9A-Fa-f]{6}$/)
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one formatting field is required.",
  });

const applyFormattingSchema = z
  .object({
    target: targetSchema,
    searchText: z.string().optional(),
    formatting: formattingSchema,
  })
  .superRefine((value, ctx) => {
    if (value.target === "search" && !value.searchText?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["searchText"],
        message: "searchText is required when target is search.",
      });
    }
  });

const deleteTextSchema = z
  .object({
    target: targetSchema,
    searchText: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.target === "search" && !value.searchText?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["searchText"],
        message: "searchText is required when target is search.",
      });
    }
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
      effort: "none",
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

  const insertText = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "insert_text",
          args,
        },
      }),
    {
      name: "insert_text",
      description:
        "Insert new text or a paragraph at the current selection or relative to the first search match. Use for adding content. Only issue one write tool call at a time.",
      schema: insertTextSchema,
    }
  );

  const editText = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "edit_text",
          args,
        },
      }),
    {
      name: "edit_text",
      description:
        "Replace existing text in the current selection or the first search match. Use when the user wants wording changed while preserving the document structure. Only issue one write tool call at a time.",
      schema: editTextSchema,
    }
  );

  const applyFormatting = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "apply_formatting",
          args,
        },
      }),
    {
      name: "apply_formatting",
      description:
        "Apply character formatting to the current selection or the first search match. Use for bold, italic, underline, font size, font name, or color changes. Only issue one write tool call at a time.",
      schema: applyFormattingSchema,
    }
  );

  const deleteText = tool(
    async (args) =>
      stringifyPayload({
        kind: "frontend_write_operation",
        operation: {
          tool: "delete_text",
          args,
        },
      }),
    {
      name: "delete_text",
      description:
        "Delete text from the current selection or the first search match. Only issue one write tool call at a time.",
      schema: deleteTextSchema,
    }
  );

  return [readCurrentDocument, readSelectedText, insertText, editText, applyFormatting, deleteText];
}

function buildSystemPrompt() {
  return [
    "You are Document Copilot, an expert Word assistant running in a Microsoft Word taskpane.",
    "Use tools instead of guessing whenever you need the live document or selection.",
    "Prefer read_selected_text when the user asks about selected text, highlighted text, or a specific passage.",
    "Prefer read_current_document for summaries, document-wide structure, formatting, themes, action items, or comparisons across sections.",
    "All document modifications must go through the write tools insert_text, edit_text, apply_formatting, or delete_text.",
    "For write operations, issue at most one write tool call at a time.",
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
