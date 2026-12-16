import { describe, expect, test, vi } from "vitest";
import { KeymapDB } from ".";

vi.mock("electron-log/renderer", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), verbose: vi.fn(), debug: vi.fn() },
}));

describe("KeymapDB battery percentage key", () => {
  test("the key reads as BATT. over %", () => {
    const db = new KeymapDB();

    const key = db.parse(17171);

    expect({ label: key.label, extraLabel: key.extraLabel }).toEqual({ label: "%", extraLabel: "BATT." });
  });

  test("keySegmentor keeps the key whole", () => {
    const db = new KeymapDB();

    expect(db.keySegmentor(17171)).toEqual({ base: 17171, modified: 0 });
  });
});
