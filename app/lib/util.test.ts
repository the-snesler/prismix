import { describe, expect, it } from "vitest";
import { imageDownloadFilename } from "./util";

describe("imageDownloadFilename", () => {
  it("slugs the model name and uses the creation time and MIME extension", () => {
    expect(
      imageDownloadFilename(
        { modelName: "Nano Banana Pro", createdAt: 1733400000000 },
        "image/jpeg"
      )
    ).toBe("nano-banana-pro-1733400000000.jpg");
  });

  it("strips characters unsafe for file names and headers", () => {
    expect(imageDownloadFilename({ modelName: 'a/b "ç" (v2)', createdAt: 1 }, "image/png")).toBe(
      "a-b-v2-1.png"
    );
    expect(imageDownloadFilename({ modelName: "日本", createdAt: 1 }, "image/webp")).toBe(
      "image-1.webp"
    );
  });

  it("appends a suffix when given", () => {
    expect(imageDownloadFilename({ modelName: "Debug", createdAt: 5 }, "image/png", 2)).toBe(
      "debug-5-2.png"
    );
  });
});
