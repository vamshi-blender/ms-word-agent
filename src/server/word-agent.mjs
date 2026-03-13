import { AIMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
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

const roleSchema = z.enum(["user", "assistant"]);

const chatMessageSchema = z.object({
  role: roleSchema,
  content: z.string().min(1),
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
  if (message.role === "assistant") {
    return new AIMessage(message.content);
  }

  return new HumanMessage(message.content);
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

  return [readCurrentDocument, readSelectedText];
}

function buildSystemPrompt() {
  return [
    "You are Document Copilot, an expert Word assistant running in a Microsoft Word taskpane.",
    "Use tools instead of guessing whenever you need the live document or selection.",
    "Prefer read_selected_text when the user asks about selected text, highlighted text, or a specific passage.",
    "Prefer read_current_document for summaries, document-wide structure, formatting, themes, action items, or comparisons across sections.",
    "If selection is empty, acknowledge that cleanly and continue helping with the full document when appropriate.",
    "Be concise, practical, and explicit about what you inferred from the available Word context.",
  ].join(" ");
}

export async function createWordAgentResponse({ apiKey, modelName, messages, context }) {
  const safeMessages = z.array(chatMessageSchema).parse(messages);
  const safeContext = documentContextSchema.parse(context);

  if (!apiKey || apiKey === "your_openai_api_key_here") {
    throw new Error("OPENAI_API_KEY is not configured. Add a real key in the .env file.");
  }

  const tools = createWordTools(safeContext);
  const toolNode = new ToolNode(tools);
  const model = new ChatOpenAI({
    apiKey,
    model: modelName,
    temperature: 0.2,
    reasoning: {
      effort: "none",
    },
  });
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

  const result = await graph.invoke({
    messages: safeMessages.map(toLangChainMessage),
  });

  const assistantMessage = [...result.messages]
    .reverse()
    .find((message) => message instanceof AIMessage);

  const toolMessages = result.messages.filter((message) => message?.getType?.() === "tool");

  return {
    reply: assistantMessage ? contentToText(assistantMessage.content) : "I couldn't generate a response.",
    toolActivity: toolMessages.map((message) => ({
      name: message.name || "tool",
      content: contentToText(message.content),
    })),
  };
}
