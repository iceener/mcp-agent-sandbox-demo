# QuickJS Sandbox

This module provides isolated code execution using [QuickJS](https://bellard.org/quickjs/) compiled to WebAssembly.

## Why QuickJS?

| Property | Description |
|----------|-------------|
| **Isolated** | Separate JS engine - no access to Node/Bun APIs, filesystem, or network |
| **Memory-limited** | Configurable memory cap (default: 128MB) |
| **Time-limited** | Interrupt handler prevents infinite loops |
| **Predictable** | Deterministic execution |

## Usage

```ts
import { executeCode } from "./src/sandbox/index.js";

const result = await executeCode(
  `const items = await todo.list({});
   console.log("Found", items.todos.length, "items");`,
  {
    todo: {
      list: async (input) => ({ todos: [{ id: "1", title: "Test" }] }),
    },
  },
  { timeout: 5000, memoryLimit: 64 * 1024 * 1024 }
);

console.log(result.logs); // ["Found 1 items"]
```

## How It Works

1. Creates an isolated QuickJS runtime (WASM-based)
2. Exposes `console.log` to capture output
3. Registers tool implementations as async host functions
4. Wraps user code with nice API objects (`todo.list()` instead of raw calls)
5. Executes with memory and time limits
6. Returns captured logs and any errors

## Production Considerations

For production deployments, consider:

- **Cloudflare Workers** - V8 isolates with proper resource limits
- **Deno Deploy** - Built-in sandboxing with permissions
- **Docker containers** - Process-level isolation

QuickJS is excellent for development and teaching because it's self-contained.
