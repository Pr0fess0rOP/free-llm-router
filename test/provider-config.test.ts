import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProviders } from "../src/config.js";
import { discoverProviderModels } from "../src/provider-model-discovery.js";
import { ProviderRouter } from "../src/router.js";
import { PROVIDER_CATALOG } from "../src/provider-catalog.js";

const root = new URL("../", import.meta.url);

test("Hugging Face uses the hosted OpenAI-compatible router endpoint", async () => {
  const providerFile = JSON.parse(
    await readFile(new URL("providers.json", root), "utf8"),
  ) as { providers: Array<{ id: string; baseUrl: string }> };
  const huggingFace = providerFile.providers.find(
    (provider) => provider.id === "hugging-face",
  );

  assert.ok(huggingFace, "Hugging Face provider should exist");
  assert.equal(huggingFace.baseUrl, "https://router.huggingface.co/v1");
  assert.doesNotMatch(huggingFace.baseUrl, /127\.0\.0\.1|localhost/);
});


test("default provider IDs contain only provider identities", async () => {
  const providerFile = JSON.parse(
    await readFile(new URL("providers.json", root), "utf8"),
  ) as { providers: Array<{ id: string; model: string }> };
  const ids = providerFile.providers.map((provider) => provider.id);

  assert.ok(ids.includes("openrouter"));
  assert.ok(ids.includes("groq"));
  assert.ok(ids.includes("nvidia"));
  assert.ok(ids.includes("cerebras"));
  assert.ok(ids.includes("github"));
  assert.ok(!ids.includes("openrouter-qwen"));
  assert.ok(!ids.includes("groq-llama"));
  assert.ok(!ids.includes("nvidia-nemotron"));
  assert.ok(!ids.includes("cerebras-gpt-oss"));
  assert.equal(
    providerFile.providers.find((provider) => provider.id === "openrouter")?.model,
    "qwen/qwen3-coder:free",
  );
});

test("Z.ai uses the global API rather than the BigModel China endpoint", async () => {
  const providerFile = JSON.parse(
    await readFile(new URL("providers.json", root), "utf8"),
  ) as { providers: Array<{ id: string; baseUrl: string; model: string }> };
  const zai = providerFile.providers.find((provider) => provider.id === "zai");

  assert.ok(zai, "Z.ai provider should exist");
  assert.equal(zai.baseUrl, "https://api.z.ai/api/paas/v4");
  assert.equal(zai.model, "glm-5.3");
  assert.doesNotMatch(zai.baseUrl, /open\.bigmodel\.cn/);
});


test("expanded provider catalog includes the configured providers and official endpoints", async () => {
  const providerFile = JSON.parse(
    await readFile(new URL("providers.json", root), "utf8"),
  ) as { providers: Array<{ id: string; baseUrl: string; apiKeyEnv?: string; model: string }> };
  const expected: Record<string, string> = {
    together: "https://api.together.ai/v1",
    fireworks: "https://api.fireworks.ai/inference/v1",
    deepinfra: "https://api.deepinfra.com/v1/openai",
    gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
    xai: "https://api.x.ai/v1",
    novita: "https://api.novita.ai/openai/v1",
    baseten: "https://inference.baseten.co/v1",
    cohere: "https://api.cohere.ai/compatibility/v1",
    anthropic: "https://api.anthropic.com/v1",
    openai: "https://api.openai.com/v1",
    deepseek: "https://api.deepseek.com",
    perplexity: "https://api.perplexity.ai",
    friendli: "https://api.friendli.ai/serverless/v1",
    freeai: "https://www.freeai.com/api/v1",
  };

  assert.equal(providerFile.providers.length, 27);
  for (const [id, baseUrl] of Object.entries(expected)) {
    const provider = providerFile.providers.find((candidate) => candidate.id === id);
    assert.ok(provider, `${id} should exist`);
    assert.equal(provider.baseUrl, baseUrl);
    assert.ok(provider.apiKeyEnv, `${id} should define an environment variable`);
    assert.ok(provider.model, `${id} should include an initial model catalog entry`);
  }
});

test("expanded providers have catalog metadata and local logo assets", async () => {
  const providerFile = JSON.parse(
    await readFile(new URL("providers.json", root), "utf8"),
  ) as { providers: Array<{ id: string; model: string }> };
  const ids = [
    "together", "fireworks", "deepinfra", "gemini", "xai", "novita",
    "baseten", "cohere", "anthropic", "openai", "deepseek", "perplexity", "friendli", "freeai",
  ];
  for (const id of ids) {
    const provider = providerFile.providers.find((candidate) => candidate.id === id);
    assert.ok(PROVIDER_CATALOG[id]?.name, `${id} should have display metadata`);
    assert.ok(provider?.model, `${id} should include an initial model catalog entry`);
    const asset = await readFile(new URL(`public/assets/providers/${id}.svg`, root), "utf8");
    assert.match(asset, /<svg/);
  }
});

test("FreeAI uses the account's own key and preserves Auto route IDs", async () => {
  const config = fileURLToPath(new URL("providers.json", root));
  const prior = process.env.FREEAI_API_KEY;
  process.env.FREEAI_API_KEY = "deployment-key";
  try {
    const unrelated = await loadProviders(config, { openai: "other-key", freeai: " " });
    assert.deepEqual(unrelated.map((provider) => provider.id), ["openai"]);

    const keys = { freeai: "account-key" };
    const [provider] = await loadProviders(config, keys);
    assert.ok(provider);
    assert.equal(provider.id, "freeai");
    assert.equal(provider.apiKeyEnv, "FREEAI_API_KEY");
    assert.equal(provider.model, "auto/chat:free");
    const [example] = await loadProviders(fileURLToPath(new URL("providers.example.json", root)), keys);
    assert.equal(example?.baseUrl, provider.baseUrl);
    assert.equal(example?.model, provider.model);

    const models = await discoverProviderModels(provider, provider.apiKeyValue, async (url, init) => {
      assert.equal(String(url), "https://www.freeai.com/api/v1/models");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer account-key");
      return Response.json({ data: [{ id: "auto/coding:free", context_length: 128000 }] });
    });
    assert.deepEqual(models, [{ id: "auto/coding:free", contextLength: 128000 }]);

    const active = await loadProviders(config, keys, { freeai: "auto/coding:free" });
    const router = new ProviderRouter(active, async (url, init) => {
      assert.equal(String(url), "https://www.freeai.com/api/v1/chat/completions");
      assert.equal(init?.method, "POST");
      assert.equal(init?.redirect, "error");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer account-key");
      assert.equal(JSON.parse(String(init?.body)).model, "auto/coding:free");
      return Response.json({ choices: [{ message: { role: "assistant", content: "OK" } }] });
    });
    const result = await router.chatCompletion({ messages: [{ role: "user", content: "Test" }] });
    assert.equal(result.providerId, "freeai");
  } finally {
    if (prior === undefined) delete process.env.FREEAI_API_KEY;
    else process.env.FREEAI_API_KEY = prior;
  }
});
