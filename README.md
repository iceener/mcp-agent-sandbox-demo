# MCP Agent with QuickJS Sandbox

An AI agent that discovers and uses MCP tools through code execution in an isolated sandbox.

## Structure

```
├── src/
│   ├── agent/          # AI agent with progressive tool discovery
│   │   └── index.ts
│   ├── mcp/            # MCP client and tool registry
│   │   ├── client.ts   # Connect to MCP servers
│   │   ├── schemas.ts  # Zod schemas for validation
│   │   └── tool-registry.ts
│   └── sandbox/        # QuickJS code execution
│       └── index.ts
└── servers/
    └── todo.ts         # Example MCP server
```

## Key Concepts

### Progressive Disclosure
Agent discovers tools on-demand rather than loading all schemas upfront:
1. `list_servers` → See available capabilities
2. `list_tools(server)` → See tool names and descriptions
3. `get_tool_schema(server, tool)` → Load full TypeScript definition
4. `execute_code` → Run code using loaded tools

### QuickJS Sandbox
Code executes in an isolated QuickJS runtime (WebAssembly):
- **No host access** - Can't reach Node/Bun APIs, filesystem, or network
- **Memory limited** - Configurable cap (default 128MB)
- **Time limited** - Interrupt handler prevents infinite loops
- **Output capture** - Only `console.log` returns to agent

## Usage

```bash
# Run the agent with a task
bun run agent "Create todos for milk, bread, eggs"

# Or run directly
bun src/agent/index.ts "Your task here"
```

## Dependencies

- `quickjs-emscripten-core` + `@jitl/quickjs-wasmfile-release-asyncify` - Sandboxed JS execution
- `@modelcontextprotocol/sdk` - MCP protocol
- `openai` - LLM client
- `zod` - Schema validation
