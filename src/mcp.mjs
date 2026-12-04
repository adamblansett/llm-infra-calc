import readline from "node:readline";
import {
  calculateApiVsSelfHost,
  calculateLlmGpu,
  calculateRagCost,
  listRegistry,
} from "./calc.mjs";

const SERVER_INFO = { name: "llm-infra-calc", version: "1.0.0" };
const PROTOCOL_VERSION = "2024-11-05";

const TOOLS = [
  {
    name: "size_llm_gpu",
    description:
      "Calculate required GPU VRAM (model weights + KV-cache under concurrent users + overhead), recommended GPU tier, cloud vs. on-prem payback, and Ollama vs. vLLM recommendation.",
    inputSchema: {
      type: "object",
      properties: {
        modelId: { type: "string", description: "Open-weight model ID (e.g. qwen-3-32b, llama-3-3-70b, deepseek-v3-2-671b)." },
        quantId: { type: "string", enum: ["fp16", "fp8", "q6_k", "q4_k_m"] },
        contextTokens: { type: "number", description: "Active context window size per stream (default 16384)." },
        concurrentUsers: { type: "number", description: "Simultaneous active requests (default 8)." },
      },
    },
  },
  {
    name: "compare_api_vs_self_hosted",
    description:
      "Compare monthly cloud API spend (Claude Sonnet 4.5, GPT-5, Gemini 2.5, DeepSeek V3.2) with prompt caching against dedicated self-hosted GPU cost and calculate daily break-even volume.",
    inputSchema: {
      type: "object",
      properties: {
        modelId: { type: "string", description: "API model preset ID (e.g. claude-sonnet-4-5, gpt-5, gemini-2-5-flash, deepseek-v3-2)." },
        requestsPerDay: { type: "number" },
        inputTokens: { type: "number" },
        outputTokens: { type: "number" },
        cacheHitRate: { type: "number", description: "Prompt caching hit rate 0-95%." },
      },
    },
  },
  {
    name: "estimate_rag_pgvector",
    description:
      "Estimate RAG vector count, raw float32 size, PostgreSQL pgvector HNSW memory residency, ingestion embedding cost, and pgvector vs. managed vector DB monthly cost.",
    inputSchema: {
      type: "object",
      properties: {
        docCount: { type: "number" },
        pagesPerDoc: { type: "number" },
        dimensions: { type: "number", description: "Embedding vector dimensions (768, 1024, 1536, or 3072)." },
        monthlyQueries: { type: "number" },
      },
    },
  },
  {
    name: "list_llm_registry",
    description:
      "List all supported API models, open-weight models, quantization presets, and GPU hardware tiers from the open JSON registry.",
    inputSchema: { type: "object", properties: {} },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function handleRequest(req) {
  const { id, method, params } = req;
  if (method === "notifications/initialized" || method === "$/cancelRequest") return;

  if (method === "initialize") {
    return send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    });
  }

  if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
  if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });

  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments || {};
    try {
      let data;
      if (toolName === "size_llm_gpu") data = calculateLlmGpu(args);
      else if (toolName === "compare_api_vs_self_hosted") data = calculateApiVsSelfHost(args);
      else if (toolName === "estimate_rag_pgvector") data = calculateRagCost(args);
      else if (toolName === "list_llm_registry") data = listRegistry();
      else {
        return send({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        });
      }
      return send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
      });
    } catch (err) {
      return send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
  }

  if (id !== undefined) {
    return send({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

export function startMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      handleRequest(JSON.parse(trimmed));
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: `Parse error: ${err instanceof Error ? err.message : String(err)}` },
      });
    }
  });
}
