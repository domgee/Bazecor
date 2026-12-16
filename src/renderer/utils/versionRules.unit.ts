import { afterEach, describe, expect, test, vi } from "vitest";

const loadWithBazecor = async (version: string) => {
  vi.resetModules();
  vi.doMock("../../../package.json", () => ({ version }));
  return import("./versionRules");
};

afterEach(() => {
  vi.doUnmock("../../../package.json");
});

describe("isFirmwareInDropdown()", () => {
  // Bazecor 1.11 and 1.12 both use the 0.0.0 rule: no Defy 3, Raise2 2 or Sonsei 2, betas included.
  const upTo112 = [
    { product: "Defy", fw: "v2.2.1", expected: true },
    { product: "Defy", fw: "2.4.0-beta.1", expected: true },
    { product: "Defy", fw: "3.0.0", expected: false },
    { product: "Defy", fw: "3.0.0-beta.1", expected: false },
    { product: "Sonsei", fw: "1.1.0", expected: true },
    { product: "Sonsei", fw: "2.0.0", expected: false },
    { product: "Sonsei", fw: "v2.0.0-beta.2", expected: false },
    { product: "Raise2", fw: "1.4.1", expected: true },
    { product: "Raise2", fw: "2.0.0", expected: false },
    { product: "Raise2", fw: "2.0.0-beta.1", expected: false },
    { product: "Raise", fw: "1.3.0", expected: true },
  ];

  test.each(upTo112)("Bazecor 1.11.0: $product $fw -> $expected", async ({ product, fw, expected }) => {
    const { isFirmwareInDropdown } = await loadWithBazecor("1.11.0");
    expect(isFirmwareInDropdown(product, fw)).toBe(expected);
  });

  test.each(upTo112)("Bazecor 1.12.0: $product $fw -> $expected", async ({ product, fw, expected }) => {
    const { isFirmwareInDropdown } = await loadWithBazecor("1.12.0");
    expect(isFirmwareInDropdown(product, fw)).toBe(expected);
  });

  // From 1.13: everything below Defy 4, Raise2 3 and Sonsei 3, old versions included.
  test.each([
    { product: "Defy", fw: "v2.2.1", expected: true },
    { product: "Defy", fw: "3.0.0", expected: true },
    { product: "Defy", fw: "3.1.0-beta1", expected: true },
    { product: "Defy", fw: "4.0.0", expected: false },
    { product: "Defy", fw: "4.0.0-beta.1", expected: false },
    { product: "Sonsei", fw: "1.1.0", expected: true },
    { product: "Sonsei", fw: "2.0.0", expected: true },
    { product: "Sonsei", fw: "3.0.0", expected: false },
    { product: "Sonsei", fw: "3.0.0-beta.1", expected: false },
    { product: "Raise2", fw: "1.4.1", expected: true },
    { product: "Raise2", fw: "2.0.0", expected: true },
    { product: "Raise2", fw: "3.0.0", expected: false },
    { product: "Raise", fw: "1.3.0", expected: true },
  ])("Bazecor 1.13.0: $product $fw -> $expected", async ({ product, fw, expected }) => {
    const { isFirmwareInDropdown } = await loadWithBazecor("1.13.0");
    expect(isFirmwareInDropdown(product, fw)).toBe(expected);
  });

  test("a 1.13.0 beta build already uses the 1.13.0 rules", async () => {
    const { isFirmwareInDropdown } = await loadWithBazecor("1.13.0-beta.1");
    expect(isFirmwareInDropdown("Sonsei", "2.0.0")).toBe(true);
  });
});

describe("hasFirmwareFeature()", () => {
  test.each([
    { feature: "sk20", product: "Defy", fw: "v2.1.9", expected: false },
    { feature: "sk20", product: "Defy", fw: "v2.2.0-beta1 Kaleidoscope", expected: true },
    { feature: "sk20", product: "Raise2", fw: "1.4.0", expected: true },
    { feature: "sk20", product: "Sonsei", fw: "0.1.0", expected: true },
    { feature: "sk20", product: "Raise", fw: "9.9.9", expected: false },
    { feature: "lens", product: "Defy", fw: "2.2.1", expected: false },
    { feature: "lens", product: "Defy", fw: "2.3.0", expected: true },
    { feature: "lens", product: "Raise2", fw: "1.5.0", expected: true },
    { feature: "lens", product: "Sonsei", fw: "0.9.0", expected: false },
    { feature: "lens", product: "Sonsei", fw: "garbage", expected: false },
    { feature: "combos", product: "Defy", fw: "2.3.0", expected: false },
    { feature: "combos", product: "Defy", fw: "2.4.0", expected: true },
    { feature: "autoshift", product: "Raise2", fw: "1.5.9", expected: false },
    { feature: "autoshift", product: "Raise2", fw: "1.6.0-beta2", expected: true },
    { feature: "capsword", product: "Sonsei", fw: "1.1.0", expected: false },
    { feature: "capsword", product: "Sonsei", fw: "1.2.0", expected: true },
    { feature: "capsword", product: "Raise", fw: "9.9.9", expected: false },
    { feature: "altRepeatLayerHold", product: "Sonsei", fw: "v1.2.2", expected: false },
    { feature: "altRepeatLayerHold", product: "Sonsei", fw: "v1.2.3", expected: true },
    { feature: "altRepeatLayerHold", product: "Sonsei", fw: "v1.3.0", expected: true },
    { feature: "altRepeatLayerHold", product: "Defy", fw: "9.9.9", expected: false },
    { feature: "altRepeatKeyRepeat", product: "Sonsei", fw: "v1.2.3", expected: false },
    { feature: "altRepeatKeyRepeat", product: "Sonsei", fw: "v1.2.4", expected: true },
    { feature: "altRepeatKeyRepeat", product: "Sonsei", fw: "v1.3.0", expected: true },
    { feature: "altRepeatKeyRepeat", product: "Raise2", fw: "9.9.9", expected: false },
    { feature: "swapHandsSuperHold", product: "Sonsei", fw: "v1.2.10", expected: false },
    { feature: "swapHandsSuperHold", product: "Sonsei", fw: "v1.2.11", expected: true },
    { feature: "swapHandsSuperHold", product: "Sonsei", fw: "v1.3.0", expected: true },
    { feature: "swapHandsSuperHold", product: "Defy", fw: "9.9.9", expected: false },
    { feature: "repeatKeyRules", product: "Sonsei", fw: "v1.2.17", expected: false },
    { feature: "repeatKeyRules", product: "Sonsei", fw: "v1.2.18", expected: true },
    { feature: "repeatKeyRules", product: "Sonsei", fw: "v1.3.0", expected: true },
    { feature: "repeatKeyRules", product: "Defy", fw: "9.9.9", expected: false },
    { feature: "repeatKeyTapRules", product: "Sonsei", fw: "v1.2.19", expected: false },
    { feature: "repeatKeyTapRules", product: "Sonsei", fw: "v1.2.20", expected: true },
    { feature: "repeatKeyTapRules", product: "Sonsei", fw: "v1.3.0", expected: true },
    { feature: "repeatKeyTapRules", product: "Defy", fw: "9.9.9", expected: false },
    { feature: "comboRetro", product: "Sonsei", fw: "v1.2.23", expected: false },
    { feature: "comboRetro", product: "Sonsei", fw: "v1.2.24", expected: true },
    { feature: "comboRetro", product: "Sonsei", fw: "v1.3.0", expected: true },
    { feature: "comboRetro", product: "Defy", fw: "9.9.9", expected: false },
  ] as const)("$feature on $product $fw -> $expected", async ({ feature, product, fw, expected }) => {
    const { hasFirmwareFeature } = await loadWithBazecor("1.11.0");
    expect(hasFirmwareFeature(feature, product, fw)).toBe(expected);
  });
});
