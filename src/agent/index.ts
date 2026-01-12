// src/agent/index.ts
// Code Execution with Progressive Disclosure
// Agent discovers tools on-demand, writes code, data stays in sandbox

import OpenAI from "openai";
import type { ResponseFunctionToolCall } from "openai/resources/responses/responses";
import { connectServer, disconnectAll } from "../mcp/client.js";
import { executeCode } from "../sandbox/index.js";
import {
  listServers,
  listTools,
  getToolSchema,
  getLoadedTypeScript,
  getLoadedImplementations,
  resetLoadedTools,
} from "../mcp/tool-registry.js";

const client = new OpenAI();

// Progressive disclosure tools - agent loads schemas on demand
const tools: OpenAI.Responses.Tool[] = [
  {
    type: "function",
    name: "list_servers",
    description:
      "List available MCP servers. Returns server names and descriptions. " +
      "Start here to discover what capabilities are available.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "list_tools",
    description:
      "List tools available in a server. Returns tool names and short descriptions. " +
      "Use this to explore a server's capabilities before loading full schemas.",
    parameters: {
      type: "object",
      properties: {
        server: {
          type: "string",
          description: "Server name from list_servers",
        },
      },
      required: ["server"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "get_tool_schema",
    description:
      "Load the full TypeScript definition for a specific tool. " +
      "Only load schemas for tools you actually need - this is how you gain access to use them in execute_code.",
    parameters: {
      type: "object",
      properties: {
        server: {
          type: "string",
          description: "Server name",
        },
        tool: {
          type: "string",
          description: "Tool name from list_tools",
        },
      },
      required: ["server", "tool"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "execute_code",
    description:
      "Execute JavaScript code in a QuickJS sandbox (isolated, memory-limited, no host access). " +
      "You can only use tools whose schemas you've loaded via get_tool_schema. " +
      "Use console.log() to output results - only logged output will be returned. " +
      "Data stays in the sandbox - perfect for processing large results without bloating context.",
    parameters: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description:
            "JavaScript code to execute. Has access to loaded tool APIs and console.log.",
        },
      },
      required: ["code"],
      additionalProperties: false,
    },
    strict: true,
  },
];

// Minimal system prompt - no tool schemas loaded upfront!
const systemPrompt = `You are a helpful assistant that accomplishes tasks by discovering and using tools.

WORKFLOW:
1. Use list_servers to see available capabilities
2. Use list_tools to explore a server's tools
3. Use get_tool_schema to load the TypeScript definition for tools you need
4. Use execute_code to write and run code using the loaded tools

IMPORTANT:
- Only load schemas for tools you actually need (saves context)
- Code runs in a QuickJS sandbox - isolated from the host system
- Only console.log output returns to you
- Be efficient: batch operations in code, filter results before logging
- You can use async/await, loops, conditionals in your code

Example workflow:
1. list_servers → see "todo" server available
2. list_tools("todo") → see create, list, update tools
3. get_tool_schema("todo", "create") → load create's TypeScript definition
4. get_tool_schema("todo", "list") → load list's definition
5. execute_code with code that uses todo.create() and todo.list()
`;

async function runAgent(userMessage: string): Promise<string> {
  // Reset loaded tools for fresh session
  resetLoadedTools();

  const input: OpenAI.Responses.ResponseInputItem[] = [
    { role: "user", content: userMessage },
  ];

  let iterations = 0;
  const maxIterations = 15;

  while (iterations < maxIterations) {
    iterations++;
    console.log(`\n--- Iteration ${iterations} ---`);

    const response = await client.responses.create({
      model: "gpt-4.1",
      instructions: systemPrompt,
      tools,
      input,
    });

    input.push(...response.output);

    const functionCalls = response.output.filter(
      (item): item is ResponseFunctionToolCall => item.type === "function_call"
    );

    if (functionCalls.length === 0) {
      console.log("Agent finished.");
      return response.output_text;
    }

    for (const call of functionCalls) {
      const args = JSON.parse(call.arguments);
      let output: string;

      console.log(`🔧 ${call.name}(${call.arguments})`);

      switch (call.name) {
        case "list_servers": {
          const servers = listServers();
          output = JSON.stringify(servers, null, 2);
          console.log(`   → Found ${servers.length} server(s)`);
          break;
        }

        case "list_tools": {
          const toolList = listTools(args.server);
          if (toolList) {
            output = JSON.stringify(toolList, null, 2);
            console.log(`   → Found ${toolList.length} tool(s) in ${args.server}`);
          } else {
            output = `Error: Server "${args.server}" not found`;
            console.log(`   → ${output}`);
          }
          break;
        }

        case "get_tool_schema": {
          const schema = getToolSchema(args.server, args.tool);
          if (schema) {
            output = `TypeScript definition loaded:\n\n${schema.typescript}\n\nYou can now use ${args.server}.${args.tool}() in execute_code.`;
            console.log(`   → Loaded ${args.server}.${args.tool} schema`);
          } else {
            output = `Error: Tool "${args.tool}" not found in server "${args.server}"`;
            console.log(`   → ${output}`);
          }
          break;
        }

        case "execute_code": {
          console.log("\n📝 Generated code:");
          console.log("─".repeat(50));
          console.log(args.code);
          console.log("─".repeat(50));

          // Show what APIs are available
          const loadedTS = getLoadedTypeScript();
          console.log("\n📚 Available APIs:");
          console.log(loadedTS);

          // Get loaded tool implementations for sandbox
          const implementations = getLoadedImplementations();

          // Execute in QuickJS sandbox
          const result = await executeCode(args.code, implementations);

          console.log("\n📤 Execution output:");
          if (result.logs.length > 0) {
            result.logs.forEach((log) => console.log(`   ${log}`));
          } else {
            console.log("   (no output)");
          }

          if (result.error) {
            console.log(`\n❌ Error: ${result.error}`);
            output = `Error: ${result.error}\n\nLogs:\n${result.logs.join("\n")}`;
          } else {
            output = result.logs.join("\n") || "(executed successfully, no output)";
          }
          break;
        }

        default:
          output = `Unknown tool: ${call.name}`;
      }

      input.push({
        type: "function_call_output",
        call_id: call.call_id,
        output,
      });
    }
  }

  throw new Error("Max iterations reached");
}

async function main() {
  console.log("🚀 Code Execution with Progressive Disclosure");
  console.log("   Sandbox: QuickJS (isolated, memory-limited)");
  console.log("=".repeat(50));
  console.log("\nConnecting to todo MCP server...");
  await connectServer("todo", "bun", ["servers/todo.ts"]);
  console.log("Connected.\n");

  const task =
    Bun.argv.slice(2).join(" ") ||
    "Create a shopping list with: milk, bread, eggs. Then mark milk as completed and show me what's left to buy.";

  console.log(`📋 Task: ${task}`);

  try {
    const result = await runAgent(task);
    console.log("\n" + "=".repeat(50));
    console.log("✅ Final Response:");
    console.log("=".repeat(50));
    console.log(result);
  } finally {
    await disconnectAll();
  }
}

main().catch(console.error);
