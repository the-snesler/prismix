import { describe, expect, it } from "vitest";
import type { ModelCapabilities, StoredModel } from "~/types";
import { BUILT_IN_MODELS, migrateLegacyCapabilities } from "./builtInModels";
import { imagesPerCallOption, qualityOption } from "./models";
import { inferOpenAiImageCapabilities } from "./providers/openai";
import {
  describeModelOptions,
  getModelOptionControls,
  hasModelOptions,
  modelOptionsCostDistance,
  modelOptionsFromSaved,
  resolveModelSettings,
} from "./modelOptions";

const flare = BUILT_IN_MODELS.find((m) => m.id === "openai/gpt-image-2.6-flare")!;
const nanoBanana3 = BUILT_IN_MODELS.find((m) => m.id === "google/gemini-nano-banana-3")!;
const noRefs = { referenceCount: 0 };
const withRefs = { referenceCount: 2 };

function customModel(capabilities: Partial<ModelCapabilities>): StoredModel {
  return {
    id: "replicate/acme/model",
    name: "Acme",
    provider: "replicate",
    enabled: true,
    capabilities: {
      supportsAspectRatios: false,
      supportsResolution: false,
      supportsReferenceImages: false,
      maxReferenceImages: 0,
      ...capabilities,
    },
  };
}

describe("model options", () => {
  it("shows quality and images per call first, then the model's own options", () => {
    const ids = getModelOptionControls(flare, {}, noRefs).map((c) => c.definition.id);
    expect(ids).toEqual(["quality", "numberOfImages", "complexity", "outputFormat", "background"]);
  });

  it("splits request fields from provider options", () => {
    expect(
      resolveModelSettings(
        flare,
        { quality: "high", numberOfImages: 4, complexity: "low", outputFormat: "gif" },
        noRefs
      )
    ).toEqual({
      quality: "high",
      numberOfImages: 4,
      modelOptions: {
        complexity: "low",
        outputFormat: "gif",
        gifFrameCount: 9,
        gifFrameDurationMs: 200,
      },
    });
  });

  it("gives Nano Banana 3 thinking and transparency, sent as provider options", () => {
    const ids = getModelOptionControls(nanoBanana3, {}, withRefs).map((c) => c.definition.id);
    expect(ids).toEqual(["thinking", "background"]);
    expect(
      resolveModelSettings(nanoBanana3, { thinking: "minimal", background: "transparent" }, noRefs)
    ).toEqual({
      quality: null,
      numberOfImages: 1,
      modelOptions: { thinking: "minimal", background: "transparent" },
    });
    // The API rejects LOW for this model, so it never gets through.
    expect(resolveModelSettings(nanoBanana3, { thinking: "low" }, noRefs).modelOptions).toEqual({});
  });

  it("defaults to no quality and one image per call", () => {
    expect(resolveModelSettings(flare, undefined, noRefs)).toEqual({
      quality: null,
      numberOfImages: 1,
      modelOptions: {},
    });
  });

  it("clamps images per call to the model's limit", () => {
    expect(resolveModelSettings(flare, { numberOfImages: 50 }, noRefs).numberOfImages).toBe(10);
  });

  it("forces one image per call for SVG and hides the control", () => {
    const raw = { numberOfImages: 4, outputFormat: "svg" };
    expect(resolveModelSettings(flare, raw, noRefs).numberOfImages).toBe(1);
    const ids = getModelOptionControls(flare, raw, noRefs).map((c) => c.definition.id);
    expect(ids).not.toContain("numberOfImages");
  });

  it("restores images per call when SVG becomes unavailable", () => {
    const raw = { numberOfImages: 4, outputFormat: "svg" };
    expect(resolveModelSettings(flare, raw, withRefs)).toMatchObject({
      numberOfImages: 4,
      modelOptions: {},
    });
  });

  it("gives non-OpenAI models with quality or batching their own options", () => {
    const model = customModel({
      options: {
        quality: qualityOption(["hd", "high", "low"]),
        numberOfImages: imagesPerCallOption(4),
      },
    });
    expect(hasModelOptions(model)).toBe(true);
    const quality = getModelOptionControls(model, {}, noRefs)[0];
    expect(quality.spec).toEqual({ kind: "enum", values: ["low", "high", "hd"] });
    expect(resolveModelSettings(model, { quality: "hd" }, noRefs).quality).toBe("hd");
  });

  it("gives models without quality, batching, or declared options no section", () => {
    expect(hasModelOptions(customModel({}))).toBe(false);
    expect(imagesPerCallOption(1)).toBeUndefined();
  });

  it("round-trips saved images back into raw picks", () => {
    const raw = modelOptionsFromSaved({ quality: "low", modelOptions: { complexity: "medium" } });
    expect(resolveModelSettings(flare, raw, noRefs)).toMatchObject({
      quality: "low",
      modelOptions: { complexity: "medium" },
    });
  });

  describe("cost distance", () => {
    it("ignores options that don't affect cost", () => {
      expect(modelOptionsCostDistance(flare, { numberOfImages: 4 }, { numberOfImages: 1 })).toBe(0);
      expect(modelOptionsCostDistance(flare, { background: "transparent" }, {})).toBe(0);
    });

    it("counts complexity, closer for neighbouring steps", () => {
      expect(modelOptionsCostDistance(flare, { complexity: "low" }, { complexity: "low" })).toBe(0);
      expect(modelOptionsCostDistance(flare, { complexity: "low" }, { complexity: "medium" })).toBe(
        0.5
      );
      expect(modelOptionsCostDistance(flare, { complexity: "low" }, { complexity: "high" })).toBe(
        1
      );
      // Default (unset) complexity is as far as it gets from a specific value.
      expect(modelOptionsCostDistance(flare, { complexity: "low" }, {})).toBe(1);
    });

    it("counts quality like any other option", () => {
      expect(modelOptionsCostDistance(flare, { quality: "high" }, { quality: "xhigh" })).toBe(0.25);
      expect(modelOptionsCostDistance(flare, undefined, { quality: "low" })).toBe(1);
    });

    it("treats unordered values and named defaults as all-or-nothing", () => {
      expect(modelOptionsCostDistance(flare, undefined, { outputFormat: "gif" })).toBe(1);
      expect(modelOptionsCostDistance(flare, undefined, { outputFormat: "standard" })).toBe(0);
    });

    it("spells out cost-relevant defaults when describing a match", () => {
      expect(
        describeModelOptions(
          { quality: "high", background: "transparent" },
          {
            costOnly: true,
            model: flare,
          }
        )
      ).toEqual(["High quality", "Default complexity", "Standard"]);
    });
  });

  describe("transparent background", () => {
    it("is sent only when switched on", () => {
      expect(resolveModelSettings(flare, {}, noRefs).modelOptions).toEqual({});
      expect(
        resolveModelSettings(flare, { background: "transparent" }, noRefs).modelOptions
      ).toEqual({ background: "transparent" });
    });

    it("drops values the model doesn't accept", () => {
      expect(resolveModelSettings(flare, { background: "opaque" }, noRefs).modelOptions).toEqual(
        {}
      );
    });

    it("stays on with references (the edits endpoint accepts it)", () => {
      expect(
        resolveModelSettings(flare, { background: "transparent" }, withRefs).modelOptions
      ).toEqual({ background: "transparent" });
    });

    it("is hidden and not sent for SVG or GIF output", () => {
      for (const outputFormat of ["svg", "gif"]) {
        const raw = { background: "transparent", outputFormat };
        expect(resolveModelSettings(flare, raw, noRefs).modelOptions).not.toHaveProperty(
          "background"
        );
        const ids = getModelOptionControls(flare, raw, noRefs).map((c) => c.definition.id);
        expect(ids).not.toContain("background");
      }
    });

    it("comes back when SVG becomes unavailable", () => {
      const raw = { background: "transparent", outputFormat: "svg" };
      expect(resolveModelSettings(flare, raw, withRefs).modelOptions).toEqual({
        background: "transparent",
      });
    });

    it("is never sent for models that don't declare it", () => {
      const model = customModel({ options: { quality: qualityOption(["low", "high"]) } });
      expect(
        resolveModelSettings(model, { background: "transparent" }, noRefs).modelOptions
      ).toEqual({});
    });

    it("is offered for custom gpt-image-1.5 but not plain gpt-image-2", () => {
      expect(inferOpenAiImageCapabilities("gpt-image-1.5").options).toHaveProperty("background");
      expect(inferOpenAiImageCapabilities("gpt-image-2").options).not.toHaveProperty("background");
    });

    it("doesn't affect cost and summarizes as Transparent", () => {
      expect(modelOptionsCostDistance(flare, { background: "transparent" }, {})).toBe(0);
      expect(describeModelOptions({ background: "transparent" }, { model: flare })).toEqual([
        "Transparent",
      ]);
    });
  });

  describe("legacy capabilities (settings v28)", () => {
    it("moves quality and images per call into options", () => {
      const migrated = migrateLegacyCapabilities({
        ...customModel({}).capabilities,
        supportsQuality: true,
        supportedQualities: ["hd", "standard"],
        supportsNumberOfImages: true,
        maxImagesPerRequest: 4,
        options: { background: { kind: "enum", values: ["transparent"] } },
      } as ModelCapabilities);
      expect(migrated).not.toHaveProperty("supportsQuality");
      expect(migrated).not.toHaveProperty("maxImagesPerRequest");
      expect(migrated.options).toEqual({
        quality: { kind: "enum", values: ["hd", "standard"] },
        numberOfImages: { kind: "range", min: 1, max: 4, step: 1, default: 1 },
        background: { kind: "enum", values: ["transparent"] },
      });
    });

    it("keeps the default quality scale and drops unsupported fields", () => {
      const migrated = migrateLegacyCapabilities({
        ...customModel({}).capabilities,
        supportsQuality: true,
        supportsNumberOfImages: false,
        maxImagesPerRequest: 1,
      } as ModelCapabilities);
      expect(migrated.options).toEqual({
        quality: { kind: "enum", values: ["low", "medium", "high"] },
      });
    });

    it("leaves current capabilities untouched", () => {
      expect(migrateLegacyCapabilities(flare.capabilities)).toBe(flare.capabilities);
    });
  });

  it("summarizes without noise from defaults", () => {
    expect(describeModelOptions({ quality: "high", numberOfImages: 1 }, { model: flare })).toEqual([
      "High quality",
    ]);
    expect(describeModelOptions({ numberOfImages: 3 }, { model: flare })).toEqual(["3 / call"]);
  });
});
