import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import test from "node:test";
import {
  calculateApiVsSelfHost,
  calculateLlmGpu,
  calculateRagCost,
  listRegistry,
} from "../src/calc.mjs";

test("calculateLlmGpu accounts for KV-cache under high concurrency", () => {
  const low = calculateLlmGpu({
    modelId: "qwen-3-32b",
    quantId: "q4_k_m",
    contextTokens: 4096,
    concurrentUsers: 1,
  });
  const high = calculateLlmGpu({
    modelId: "qwen-3-32b",
    quantId: "q4_k_m",
    contextTokens: 32768,
    concurrentUsers: 16,
  });
  assert.ok(high.vramBreakdownGb.kvCacheGb > low.vramBreakdownGb.kvCacheGb * 10);
  assert.ok(high.vramBreakdownGb.totalVramGb > 24);
  assert.match(low.servingEngine, /Ollama/);
  assert.match(high.servingEngine, /vLLM/);
});

test("calculateApiVsSelfHost models prompt caching and break-even volume", () => {
  const noCache = calculateApiVsSelfHost({
    modelId: "claude-sonnet-4-5",
    requestsPerDay: 10000,
    inputTokens: 3000,
    outputTokens: 400,
    cacheHitRate: 0,
  });
  const withCache = calculateApiVsSelfHost({
    modelId: "claude-sonnet-4-5",
    requestsPerDay: 10000,
    inputTokens: 3000,
    outputTokens: 400,
    cacheHitRate: 80,
  });
  assert.ok(withCache.monthlyCloudApiUsd < noCache.monthlyCloudApiUsd);
  assert.equal(noCache.isSelfHostingCheaper, true);
  assert.ok(noCache.breakEvenRequestsPerDay > 0);
});

test("calculateRagCost sizes HNSW RAM and compares pgvector vs managed", () => {
  const res = calculateRagCost({
    docCount: 10000,
    pagesPerDoc: 10,
    dimensions: 1536,
    monthlyQueries: 500000,
  });
  assert.equal(res.corpus.totalChunks, 200000);
  assert.ok(res.footprintGb.hnswRamGb > res.footprintGb.rawVectorGb);
  assert.ok(res.monthlyHostingUsd.postgresqlPgvector >= 25);
});

test("listRegistry includes all presets", () => {
  const reg = listRegistry();
  assert.equal(reg.apiModels.length, 8);
  assert.equal(reg.openWeightModels.length, 8);
  assert.equal(reg.gpuTiers.length, 11);
  assert.ok(reg.gpuTiers.some((g) => g.name.includes("H200 (141 GB)")));
  assert.ok(reg.gpuTiers.some((g) => g.name.includes("B200 (192 GB)")));
});

test("MCP stdio server serves initialize, tools/list, and all 4 calculation tools", async () => {
  const child = spawn(
    process.execPath,
    [path.resolve(process.cwd(), "bin/llm-infra-calc-mcp.mjs")],
    { stdio: ["pipe", "pipe", "pipe"] }
  );

  const responses = [];
  let buf = "";
  child.stdout.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || "";
    for (const line of lines) {
      if (line.trim()) responses.push(JSON.parse(line));
    }
  });

  const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize" });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "size_llm_gpu", arguments: { modelId: "qwen-3-32b", concurrentUsers: 8 } },
  });
  send({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "compare_api_vs_self_hosted", arguments: { modelId: "gpt-5", requestsPerDay: 5000 } },
  });
  send({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "estimate_rag_pgvector", arguments: { docCount: 5000, dimensions: 1536 } },
  });
  send({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: { name: "list_llm_registry", arguments: {} },
  });

  const deadline = Date.now() + 5000;
  while (responses.length < 6 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 30));
  }
  child.kill();

  assert.equal(responses.length, 6);
  assert.equal(responses[1].result.tools.length, 4);
  const vram = JSON.parse(responses[2].result.content[0].text);
  assert.equal(vram.model.id, "qwen-3-32b");
  const api = JSON.parse(responses[3].result.content[0].text);
  assert.equal(api.model.id, "gpt-5");
  const rag = JSON.parse(responses[4].result.content[0].text);
  assert.equal(rag.corpus.docCount, 5000);
  const reg = JSON.parse(responses[5].result.content[0].text);
  assert.equal(reg.apiModels.length, 8);
});
