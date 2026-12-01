import { describe, expect, it } from "vitest";
import type { ModelPricing } from "~/types";
import { estimateGenerationCost, resolveModelPricing } from "./pricing";

describe("resolveModelPricing", () => {
  it.each([
    "google/gemini-3-pro-image",
    "google/models/gemini-3-pro-image",
    "google/gemini-3-pro-image-preview",
  ])("finds library pricing for %s", async (modelId) => {
    const pricing = await resolveModelPricing("google", modelId);
    expect(pricing?.source.kind).toBe("model-library");
    expect(pricing?.rules).toContainEqual({
      metric: "imageOutputTokens",
      units: 1_000_000,
      usd: 120,
    });
  });
});

describe("estimateGenerationCost", () => {
  it("prices a Gemini 3 Pro Image token breakdown", async () => {
    const pricing = await resolveModelPricing("google", "google/models/gemini-3-pro-image");
    const estimate = estimateGenerationCost(
      pricing,
      { metrics: { inputTokens: 1029, textOutputTokens: 243, imageOutputTokens: 1120 } },
      { resolution: "2K", quality: null }
    );
    expect(estimate?.usd).toBeCloseTo((1029 * 2 + 243 * 12 + 1120 * 120) / 1_000_000, 10);
  });

  it("applies rules conditioned on model options, including quality", () => {
    const pricing: ModelPricing = {
      currency: "USD",
      source: { kind: "model-library", url: "", fetchedAt: 0 },
      rules: [
        { metric: "outputImages", units: 1, usd: 0.1 },
        { metric: "outputImages", units: 1, usd: 0.2, when: { options: { quality: ["high"] } } },
        {
          metric: "outputImages",
          units: 1,
          usd: 0.05,
          when: { options: { complexity: ["high"] } },
        },
      ],
    };
    const usage = { metrics: { outputImages: 1 } };
    const usd = (context: Parameters<typeof estimateGenerationCost>[2]) =>
      estimateGenerationCost(pricing, usage, context)?.usd;
    expect(usd({ resolution: null, quality: null })).toBeCloseTo(0.1);
    expect(usd({ resolution: null, quality: "high" })).toBeCloseTo(0.3);
    expect(
      usd({ resolution: null, quality: "high", modelOptions: { complexity: "high" } })
    ).toBeCloseTo(0.35);
    expect(
      usd({ resolution: null, quality: null, modelOptions: { complexity: "low" } })
    ).toBeCloseTo(0.1);
  });
});
