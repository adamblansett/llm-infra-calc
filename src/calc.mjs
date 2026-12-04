import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data");

function loadJson(file) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), "utf8"));
}

const API_MODELS = loadJson("models-api.json");
const OPEN_MODELS = loadJson("models-open.json");
const GPU_DATA = loadJson("gpus.json");

export function listRegistry() {
  return {
    apiModels: API_MODELS,
    openWeightModels: OPEN_MODELS,
    quantOptions: GPU_DATA.quantOptions,
    gpuTiers: GPU_DATA.gpuTiers,
    webCalculators: {
      llmGpuSizer: "https://adamblansett.com/tools/llm-gpu-calculator/",
      aiCostBreakEven: "https://adamblansett.com/tools/ai-cost-calculator/",
      ragVectorDb: "https://adamblansett.com/tools/rag-cost-calculator/",
    },
  };
}

export function calculateLlmGpu({
  modelId = "qwen-3-32b",
  quantId = "q4_k_m",
  contextTokens = 16384,
  concurrentUsers = 8,
} = {}) {
  const model = OPEN_MODELS.find((m) => m.id === modelId);
  if (!model) {
    throw new Error(`Unknown modelId '${modelId}'. Valid: ${OPEN_MODELS.map((m) => m.id).join(", ")}`);
  }
  const quant = GPU_DATA.quantOptions.find((q) => q.id === quantId);
  if (!quant) {
    throw new Error(`Unknown quantId '${quantId}'. Valid: ${GPU_DATA.quantOptions.map((q) => q.id).join(", ")}`);
  }

  const ctx = Math.max(512, Number(contextTokens) || 16384);
  const conc = Math.max(1, Number(concurrentUsers) || 1);

  const weightsGb = Number((model.paramsBillions * quant.bytesPerParam).toFixed(2));
  const kvCacheGb = Number(
    ((ctx * conc * model.numLayers * model.kvBytesPerTokenPerLayer) / 1_073_741_824).toFixed(2)
  );
  const runtimeOverheadGb = Number(Math.max(1.5, (weightsGb + kvCacheGb) * 0.12).toFixed(2));
  const totalVramGb = Number((weightsGb + kvCacheGb + runtimeOverheadGb).toFixed(2));

  const recommendedGpu =
    GPU_DATA.gpuTiers.find((t) => t.vramGb >= totalVramGb) ||
    GPU_DATA.gpuTiers[GPU_DATA.gpuTiers.length - 1];
  const paybackMonths = Math.round(
    recommendedGpu.hardwarePurchaseUsd / recommendedGpu.monthlyCloudUsd
  );
  const servingEngine =
    conc <= 4
      ? "Ollama or llama.cpp (low ops overhead for <= 4 concurrent streams)"
      : "vLLM with PagedAttention and continuous batching (> 4 concurrent streams)";

  return {
    model: { id: model.id, name: model.name, paramsBillions: model.paramsBillions },
    quant: { id: quant.id, label: quant.label },
    contextTokens: ctx,
    concurrentUsers: conc,
    vramBreakdownGb: {
      weightsGb,
      kvCacheGb,
      runtimeOverheadGb,
      totalVramGb,
    },
    recommendedGpu,
    hardwarePaybackMonths: paybackMonths,
    servingEngine,
    interactiveUrl: "https://adamblansett.com/tools/llm-gpu-calculator/",
  };
}

export function calculateApiVsSelfHost({
  modelId = "claude-sonnet-4-5",
  requestsPerDay = 10000,
  inputTokens = 3000,
  outputTokens = 400,
  cacheHitRate = 50,
} = {}) {
  const model = API_MODELS.find((m) => m.id === modelId);
  if (!model) {
    throw new Error(`Unknown modelId '${modelId}'. Valid: ${API_MODELS.map((m) => m.id).join(", ")}`);
  }

  const reqsDay = Math.max(1, Number(requestsPerDay) || 1000);
  const inTok = Math.max(1, Number(inputTokens) || 1000);
  const outTok = Math.max(1, Number(outputTokens) || 250);
  const cachePct = Math.min(95, Math.max(0, Number(cacheHitRate) || 0));

  const monthlyRequests = reqsDay * 30;
  const totalInputMillions = (monthlyRequests * inTok) / 1_000_000;
  const cachedInputMillions = totalInputMillions * (cachePct / 100);
  const uncachedInputMillions = totalInputMillions - cachedInputMillions;
  const outputMillions = (monthlyRequests * outTok) / 1_000_000;

  const monthlyInputCostUsd =
    uncachedInputMillions * model.inputPerMillion + cachedInputMillions * model.cachePerMillion;
  const monthlyOutputCostUsd = outputMillions * model.outputPerMillion;
  const totalMonthlyApiCostUsd = Number((monthlyInputCostUsd + monthlyOutputCostUsd).toFixed(2));

  const costPerRequest = totalMonthlyApiCostUsd / monthlyRequests;
  const breakEvenRequestsPerDay =
    costPerRequest > 0 ? Math.ceil(model.selfHostGpuCostMonthly / (costPerRequest * 30)) : null;
  const isSelfHostingCheaper = totalMonthlyApiCostUsd > model.selfHostGpuCostMonthly;

  return {
    model: { id: model.id, name: model.name, provider: model.provider },
    workload: {
      requestsPerDay: reqsDay,
      monthlyRequests,
      inputTokens: inTok,
      outputTokens: outTok,
      cacheHitRatePct: cachePct,
    },
    monthlyCloudApiUsd: totalMonthlyApiCostUsd,
    annualCloudApiUsd: Number((totalMonthlyApiCostUsd * 12).toFixed(2)),
    selfHostedEquivalent: {
      stack: model.selfHostAlternative,
      estimatedMonthlyGpuUsd: model.selfHostGpuCostMonthly,
    },
    isSelfHostingCheaper,
    monthlyDeltaUsd: Number(Math.abs(totalMonthlyApiCostUsd - model.selfHostGpuCostMonthly).toFixed(2)),
    breakEvenRequestsPerDay,
    interactiveUrl: "https://adamblansett.com/tools/ai-cost-calculator/",
  };
}

export function calculateRagCost({
  docCount = 5000,
  pagesPerDoc = 8,
  dimensions = 1536,
  monthlyQueries = 100000,
} = {}) {
  const docs = Math.max(1, Number(docCount) || 1000);
  const pages = Math.max(1, Number(pagesPerDoc) || 1);
  const dims = Math.max(64, Number(dimensions) || 1536);
  const queries = Math.max(100, Number(monthlyQueries) || 10000);

  const totalChunks = docs * pages * 2;
  const tokensTotal = totalChunks * 450;
  const rawVectorGb = Number(((totalChunks * dims * 4) / 1_073_741_824).toFixed(3));
  const hnswRamGb = Number((rawVectorGb * 1.65).toFixed(3));
  const cloudEmbeddingCostUsd = Number(
    ((tokensTotal / 1_000_000) * (dims >= 3072 ? 0.13 : 0.02)).toFixed(2)
  );
  const pgvectorMonthlyUsd = Math.max(
    25,
    Math.round(25 + hnswRamGb * 14 + (queries / 1_000_000) * 10)
  );
  const managedServerlessMonthlyUsd = Math.max(
    15,
    Math.round(rawVectorGb * 35 + (queries / 1_000_000) * 16 + (totalChunks / 1_000_000) * 20)
  );
  const dedicatedPodMonthlyUsd = Math.max(70, Math.round(Math.ceil(Math.max(1, hnswRamGb / 4)) * 75));

  return {
    corpus: { docCount: docs, pagesPerDoc: pages, totalChunks, dimensions: dims, monthlyQueries: queries },
    footprintGb: { rawVectorGb, hnswRamGb },
    oneTimeCloudEmbeddingUsd: cloudEmbeddingCostUsd,
    monthlyHostingUsd: {
      postgresqlPgvector: pgvectorMonthlyUsd,
      managedServerlessVectorDb: managedServerlessMonthlyUsd,
      dedicatedVectorPods: dedicatedPodMonthlyUsd,
    },
    interactiveUrl: "https://adamblansett.com/tools/rag-cost-calculator/",
  };
}
