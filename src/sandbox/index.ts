// src/sandbox/index.ts
// QuickJS-based sandbox - true isolation for code execution
//
// Why QuickJS?
// - Isolated: Separate JS engine, no access to host Node/Bun APIs
// - Memory limited: Can cap memory usage
// - Time limited: Can interrupt long-running code
// - Predictable: Same input = same output
//
// This is what production systems use for running untrusted code safely.

import { newQuickJSAsyncWASMModuleFromVariant } from "quickjs-emscripten-core";
import variant from "@jitl/quickjs-wasmfile-release-asyncify";

export interface ExecutionResult {
  logs: string[];
  error?: string;
}

export interface SandboxOptions {
  /** Max execution time in milliseconds */
  timeout?: number;
  /** Max memory in bytes (default: 128MB) */
  memoryLimit?: number;
}

const DEFAULT_OPTIONS: Required<SandboxOptions> = {
  timeout: 5000,
  memoryLimit: 128 * 1024 * 1024,
};

// Lazy-load the QuickJS module (it's a WASM file)
let modulePromise: ReturnType<typeof newQuickJSAsyncWASMModuleFromVariant> | null =
  null;

async function getQuickJS() {
  if (!modulePromise) {
    modulePromise = newQuickJSAsyncWASMModuleFromVariant(variant);
  }
  return modulePromise;
}

/**
 * Execute code in a QuickJS sandbox.
 *
 * @param code - JavaScript code to execute
 * @param toolImplementations - Server -> Tool -> Implementation mapping
 * @param options - Execution limits
 *
 * @example
 * ```ts
 * const result = await executeCode(
 *   `const items = await todo.list({});
 *    console.log(items.todos.length);`,
 *   { todo: { list: async (input) => ({ todos: [] }) } }
 * );
 * ```
 */
export async function executeCode(
  code: string,
  toolImplementations: Record<
    string,
    Record<string, (input: unknown) => Promise<unknown>>
  >,
  options: SandboxOptions = {}
): Promise<ExecutionResult> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const logs: string[] = [];

  const QuickJS = await getQuickJS();
  const runtime = QuickJS.newRuntime();

  // Set memory limit
  runtime.setMemoryLimit(opts.memoryLimit);

  // Interrupt handler for timeout
  const startTime = Date.now();
  runtime.setInterruptHandler(() => Date.now() - startTime > opts.timeout);

  const context = runtime.newContext();

  try {
    // === Expose console ===
    const consoleHandle = context.newObject();

    const logFn = context.newFunction("log", (...args) => {
      const parts = args.map((handle) => {
        const val = context.dump(handle);
        return typeof val === "object" ? JSON.stringify(val, null, 2) : String(val);
      });
      logs.push(parts.join(" "));
    });
    context.setProp(consoleHandle, "log", logFn);
    context.setProp(consoleHandle, "info", logFn);
    logFn.dispose();

    const errorFn = context.newFunction("error", (...args) => {
      const parts = args.map((handle) => {
        const val = context.dump(handle);
        return typeof val === "object" ? JSON.stringify(val, null, 2) : String(val);
      });
      logs.push(`[ERROR] ${parts.join(" ")}`);
    });
    context.setProp(consoleHandle, "error", errorFn);

    const warnFn = context.newFunction("warn", (...args) => {
      const parts = args.map((handle) => {
        const val = context.dump(handle);
        return typeof val === "object" ? JSON.stringify(val, null, 2) : String(val);
      });
      logs.push(`[WARN] ${parts.join(" ")}`);
    });
    context.setProp(consoleHandle, "warn", warnFn);
    warnFn.dispose();
    errorFn.dispose();

    context.setProp(context.global, "console", consoleHandle);
    consoleHandle.dispose();

    // === Expose tool implementations as async host functions ===
    // Pattern: __call_<server>_<tool>(jsonInput) -> jsonOutput
    for (const [serverName, tools] of Object.entries(toolImplementations)) {
      for (const [toolName, fn] of Object.entries(tools)) {
        const hostFnName = `__call_${serverName}_${toolName}`;

        const hostFn = context.newAsyncifiedFunction(hostFnName, async (inputHandle) => {
          const input = inputHandle ? context.dump(inputHandle) : {};
          const result = await fn(input);
          return context.newString(JSON.stringify(result));
        });

        context.setProp(context.global, hostFnName, hostFn);
        hostFn.dispose();
      }
    }

    // === Build guest code with nice API wrappers ===
    const guestCode = buildGuestCode(code, toolImplementations);

    // === Execute ===
    const result = await context.evalCodeAsync(guestCode);

    if (result.error) {
      const errorObj = context.dump(result.error);
      result.error.dispose();

      const message =
        typeof errorObj === "object" && errorObj !== null && "message" in errorObj
          ? String((errorObj as Record<string, unknown>).message)
          : String(errorObj);

      return { logs, error: message };
    }

    result.value.dispose();
    return { logs };
  } finally {
    context.dispose();
    runtime.dispose();
  }
}

/**
 * Wrap user code with:
 * 1. Tool API objects (e.g., `todo.list()`, `todo.create()`)
 * 2. Async IIFE wrapper
 */
function buildGuestCode(
  code: string,
  toolImplementations: Record<string, Record<string, unknown>>
): string {
  const apiDefs: string[] = [];

  for (const [serverName, tools] of Object.entries(toolImplementations)) {
    const methods = Object.keys(tools).map((toolName) => {
      const hostFn = `__call_${serverName}_${toolName}`;
      return `    async ${toolName}(input) {
      const json = await ${hostFn}(input);
      return JSON.parse(json);
    }`;
    });

    apiDefs.push(`const ${serverName} = {\n${methods.join(",\n")}\n  };`);
  }

  return `
(async () => {
  ${apiDefs.join("\n  ")}

  ${code}
})();
`;
}
