#!/usr/bin/env node
import {
  calculateApiVsSelfHost,
  calculateLlmGpu,
  calculateRagCost,
  listRegistry,
} from "../src/calc.mjs";
import { startMcpServer } from "../src/mcp.mjs";

const args = process.argv.slice(2);

if (args.includes("--mcp")) {
  startMcpServer();
} else if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(`llm-infra-calc v1.1.0 — LLM GPU/VRAM, API Break-Even, and pgvector RAM CLI & MCP

Commands:
  vram       --model <id> --quant <fp16|fp8|q6_k|q4_k_m> --context <tokens> --concurrency <n>
  api-cost   --model <id> --reqs <perDay> --in <tokens> --out <tokens> --cache <pct>
  rag        --docs <n> --pages <n> --dims <768|1024|1536|3072> --queries <monthly>
  list       Show all open-weight models, API presets, and GPU tiers
  --mcp      Start zero-dependency stdio MCP server
  --json     Print raw JSON output`);
} else {
  const cmd = args[0];
  const getFlag = (name) => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : undefined;
  };
  const asJson = args.includes("--json");

  try {
    let result;
    if (cmd === "vram") {
      result = calculateLlmGpu({
        modelId: getFlag("--model"),
        quantId: getFlag("--quant"),
        contextTokens: getFlag("--context"),
        concurrentUsers: getFlag("--concurrency"),
      });
    } else if (cmd === "api-cost") {
      result = calculateApiVsSelfHost({
        modelId: getFlag("--model"),
        requestsPerDay: getFlag("--reqs"),
        inputTokens: getFlag("--in"),
        outputTokens: getFlag("--out"),
        cacheHitRate: getFlag("--cache"),
      });
    } else if (cmd === "rag") {
      result = calculateRagCost({
        docCount: getFlag("--docs"),
        pagesPerDoc: getFlag("--pages"),
        dimensions: getFlag("--dims"),
        monthlyQueries: getFlag("--queries"),
      });
    } else if (cmd === "list") {
      result = listRegistry();
    } else {
      throw new Error(`Unknown command '${cmd}'. Run with --help.`);
    }

    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
  } catch (err) {
    console.error(`llm-infra-calc error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
