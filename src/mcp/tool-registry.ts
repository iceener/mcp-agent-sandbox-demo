// src/mcp/tool-registry.ts
// Progressive disclosure: Agent discovers tools on-demand, not upfront

import { callMCPTool } from "./client.js";
import type {
  CreateTodoInput,
  GetTodoInput,
  ListTodosInput,
  UpdateTodoInput,
  DeleteTodoInput,
  TodoResponse,
  TodoListResponse,
  DeleteResponse,
} from "./schemas.js";

// Tool metadata (lightweight - just name + description)
interface ToolMeta {
  name: string;
  description: string;
}

// Full tool definition (loaded on-demand)
interface ToolDefinition {
  name: string;
  description: string;
  typescript: string; // Full TypeScript signature
  implementation: (input: unknown) => Promise<unknown>;
}

// Server metadata
interface ServerMeta {
  name: string;
  description: string;
  tools: ToolMeta[];
}

// Registry of all available servers and tools
const registry: Record<string, ServerMeta> = {
  todo: {
    name: "todo",
    description: "Manage a todo list - create, read, update, delete items",
    tools: [
      { name: "create", description: "Create a new todo item" },
      { name: "get", description: "Get a todo by ID" },
      { name: "list", description: "List todos, optionally filtered" },
      { name: "update", description: "Update a todo's title or status" },
      { name: "delete", description: "Delete a todo by ID" },
    ],
  },
};

// Full definitions loaded only when requested
const toolDefinitions: Record<string, Record<string, ToolDefinition>> = {
  todo: {
    create: {
      name: "create",
      description: "Create a new todo item",
      typescript: `
interface CreateInput {
  title: string;
}

interface Todo {
  id: string;
  title: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

interface TodoResponse {
  todo: Todo;
}

/** Create a new todo item */
function create(input: CreateInput): Promise<TodoResponse>;
`.trim(),
      implementation: (input: unknown) =>
        callMCPTool<TodoResponse>("todo__create", input as CreateTodoInput),
    },

    get: {
      name: "get",
      description: "Get a todo by ID",
      typescript: `
interface GetInput {
  id: string;
}

interface Todo {
  id: string;
  title: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

interface TodoResponse {
  todo: Todo;
}

/** Get a todo by ID */
function get(input: GetInput): Promise<TodoResponse>;
`.trim(),
      implementation: (input: unknown) =>
        callMCPTool<TodoResponse>("todo__get", input as GetTodoInput),
    },

    list: {
      name: "list",
      description: "List todos, optionally filtered by completion status",
      typescript: `
interface ListInput {
  completed?: boolean;  // Filter by completion status
}

interface Todo {
  id: string;
  title: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

interface TodoListResponse {
  todos: Todo[];
}

/** List todos, optionally filtered by completion status */
function list(input?: ListInput): Promise<TodoListResponse>;
`.trim(),
      implementation: (input: unknown) =>
        callMCPTool<TodoListResponse>(
          "todo__list",
          (input ?? {}) as ListTodosInput
        ),
    },

    update: {
      name: "update",
      description: "Update a todo's title or completion status",
      typescript: `
interface UpdateInput {
  id: string;
  title?: string;
  completed?: boolean;
}

interface Todo {
  id: string;
  title: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

interface TodoResponse {
  todo: Todo;
}

/** Update a todo's title or completion status */
function update(input: UpdateInput): Promise<TodoResponse>;
`.trim(),
      implementation: (input: unknown) =>
        callMCPTool<TodoResponse>("todo__update", input as UpdateTodoInput),
    },

    delete: {
      name: "delete",
      description: "Delete a todo by ID",
      typescript: `
interface DeleteInput {
  id: string;
}

interface DeleteResponse {
  success: boolean;
}

/** Delete a todo by ID */
function deleteTodo(input: DeleteInput): Promise<DeleteResponse>;
`.trim(),
      implementation: (input: unknown) =>
        callMCPTool<DeleteResponse>("todo__delete", input as DeleteTodoInput),
    },
  },
};

// Track which tools have been loaded in current session
const loadedTools: Map<string, ToolDefinition> = new Map();

/**
 * List available servers (minimal info)
 */
export function listServers(): Array<{ name: string; description: string }> {
  return Object.values(registry).map(({ name, description }) => ({
    name,
    description,
  }));
}

/**
 * List tools in a server (name + short description only)
 */
export function listTools(serverName: string): ToolMeta[] | null {
  const server = registry[serverName];
  if (!server) return null;
  return server.tools;
}

/**
 * Get full tool definition (TypeScript signature)
 * This is where progressive loading happens
 */
export function getToolSchema(
  serverName: string,
  toolName: string
): { typescript: string } | null {
  const server = toolDefinitions[serverName];
  if (!server) return null;

  const tool = server[toolName];
  if (!tool) return null;

  // Mark as loaded
  const key = `${serverName}.${toolName}`;
  loadedTools.set(key, tool);

  return { typescript: tool.typescript };
}

/**
 * Get all currently loaded tool implementations for sandbox
 */
export function getLoadedImplementations(): Record<
  string,
  Record<string, (input: unknown) => Promise<unknown>>
> {
  const result: Record<
    string,
    Record<string, (input: unknown) => Promise<unknown>>
  > = {};

  for (const [key, tool] of loadedTools) {
    const [serverName, toolName] = key.split(".");
    if (!result[serverName]) {
      result[serverName] = {};
    }
    result[serverName][toolName] = tool.implementation;
  }

  return result;
}

/**
 * Build TypeScript declaration for all loaded tools
 */
export function getLoadedTypeScript(): string {
  if (loadedTools.size === 0) {
    return "// No tools loaded yet. Use list_servers, list_tools, and get_tool_schema to discover and load tools.";
  }

  const serverGroups: Record<string, string[]> = {};

  for (const [key, tool] of loadedTools) {
    const [serverName] = key.split(".");
    if (!serverGroups[serverName]) {
      serverGroups[serverName] = [];
    }
    serverGroups[serverName].push(tool.typescript);
  }

  let result = "";
  for (const [serverName, definitions] of Object.entries(serverGroups)) {
    result += `// ${serverName} API\n`;
    result += `declare const ${serverName}: {\n`;
    for (const def of definitions) {
      // Extract just the function signature line
      const lines = def.split("\n");
      const funcLine = lines.find((l) => l.startsWith("function "));
      if (funcLine) {
        result += `  ${funcLine.replace("function ", "")}\n`;
      }
    }
    result += `};\n\n`;
  }

  return result;
}

/**
 * Reset loaded tools (for new conversation)
 */
export function resetLoadedTools(): void {
  loadedTools.clear();
}
