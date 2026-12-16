import React from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ThemeProvider } from "styled-components";
import Light from "@Renderer/theme/LightTheme";
import type { MultiActionPerKey } from "@Renderer/modules/MultiAction/MultiActionTab";
import KeyPickerKeyboard from "./KeyPickerKeyboard";
import type { PerKeyOverride } from "../../../api/parsers/dualFunction";

vi.mock("electron-log/renderer", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), verbose: vi.fn(), debug: vi.fn() },
}));

const storeValues: Record<string, unknown> = {};

vi.mock("@Renderer/utils/Store", () => ({
  default: { getStore: () => ({ get: (key: string) => storeValues[key], set: vi.fn() }) },
}));

/* Stand in for the on-screen keyboard and the other tabs, whose module graphs vitest cannot load */
vi.mock(".", () => ({ Picker: () => <div /> }));
/* Render the nested picker for the third action, as a tile click does */
vi.mock("@Renderer/modules/MultiAction/MultiActionTab", async () => {
  const { isOverrideEmpty } = await import("../../../api/parsers/dualFunction");

  return {
    default: ({ renderPicker }: { renderPicker: (slot: number, onSelect: (code: number) => void) => React.ReactNode }) => (
      <div data-testid="multiActionTab">{renderPicker(2, () => {})}</div>
    ),
    hasCustomTiming: (perKey?: { override: Parameters<typeof isOverrideEmpty>[0] }) =>
      perKey !== undefined && !isOverrideEmpty(perKey.override),
  };
});
vi.mock("@Renderer/modules/KeysTabs/MouseTab", () => ({ default: () => <div /> }));

const HOLD_CHECKBOX = "#input-holdUntilLayerChange-checkbox";
const HOLD_ROW = ".layerHoldModsPicker";

// Cmd+Shift+Tab with Cmd held, in slot 0, unless the test passes another code
const renderPicker = (props: {
  allowLayerHold?: boolean;
  keepHold?: boolean;
  holdMods?: { heldMask: number; onHoldChange: () => boolean };
  modified?: number;
  onKeySelect?: (keyCode: number) => void;
}) =>
  render(
    <ThemeProvider theme={Light}>
      <KeyPickerKeyboard
        onKeySelect={props.onKeySelect ?? vi.fn()}
        code={{ base: 0x2b, modified: props.modified ?? 0x9800 }}
        macros={[]}
        superkeys={[]}
        keyIndex={0}
        actTab="editor"
        selectedlanguage="en-US"
        isWireless={false}
        allowLayerHold={props.allowLayerHold}
        keepHold={props.keepHold}
        holdMods={props.holdMods}
      />
    </ThemeProvider>,
  );

describe("KeyPickerKeyboard hold controls", () => {
  beforeEach(() => {
    storeValues["capabilities.layerHold"] = true;
  });

  afterEach(() => {
    cleanup();
  });

  test("holdMods shows the row in ModPicker without allowLayerHold", () => {
    const { container } = renderPicker({ holdMods: { heldMask: 16, onHoldChange: () => true } });

    expect(container.querySelector(HOLD_ROW)).not.toBeNull();
    expect(container.querySelector("#input-holdModGui-checkbox").getAttribute("data-state")).toBe("checked");
    expect(container.querySelector(HOLD_CHECKBOX)).toBeNull();
  });

  test("allowLayerHold alone shows the single checkbox", () => {
    const { container } = renderPicker({ allowLayerHold: true });

    expect(container.querySelector(HOLD_CHECKBOX)).not.toBeNull();
    expect(container.querySelector(HOLD_ROW)).toBeNull();
  });

  test("keepHold keeps a legacy hold on a modifier edit without any hold control", () => {
    const onKeySelect = vi.fn();
    // Cmd+Tab holding Cmd
    const { container } = renderPicker({ keepHold: true, modified: 0x3000, onKeySelect });

    fireEvent.click(container.querySelector("#input-addModShift-radio"));

    expect(onKeySelect).toHaveBeenCalledWith(0x382b);
  });

  test("firmware without layer hold shows neither", () => {
    storeValues["capabilities.layerHold"] = false;

    const { container } = renderPicker({ allowLayerHold: true, holdMods: { heldMask: 16, onHoldChange: () => true } });

    expect(container.querySelector(HOLD_CHECKBOX)).toBeNull();
    expect(container.querySelector(HOLD_ROW)).toBeNull();
  });
});

describe("KeyPickerKeyboard Multi-action tab", () => {
  const SUPERKEY_1 = 53980;
  const multiAction = {
    mode: "full" as const,
    context: "cell" as const,
    actions: [4, 0xe3, 1, 1, 1],
    storage: "superkey" as const,
    slot: 0,
    users: [] as string[],
    capacity: { used: 1, max: 70 },
    onChange: vi.fn(),
  };

  const renderWith = (props: { keyCode: number; actTab?: string; withMultiAction: boolean; extra?: Record<string, unknown> }) =>
    render(
      <ThemeProvider theme={Light}>
        <KeyPickerKeyboard
          onKeySelect={vi.fn()}
          code={{ base: props.keyCode, modified: 0 }}
          macros={[]}
          superkeys={[]}
          keyIndex={0}
          actTab={props.actTab ?? "editor"}
          selectedlanguage="en-US"
          isWireless={false}
          multiAction={props.withMultiAction ? { ...multiAction, ...props.extra } : undefined}
        />
      </ThemeProvider>,
    );

  const tabNames = (container: HTMLElement) =>
    within(container)
      .getAllByRole("tab")
      .map(tab => tab.textContent?.trim());

  beforeEach(() => {
    // Leave out the BETA badge, which firmware without Superkeys 2.0 adds to the tab name
    storeValues["capabilities.sk20"] = true;
  });

  afterEach(() => {
    cleanup();
  });

  test("firmware without Superkeys 2.0 badges the tab BETA", () => {
    storeValues["capabilities.sk20"] = false;

    const { container } = renderWith({ keyCode: 4, withMultiAction: true });

    expect(tabNames(container)[1]).toBe("Multi-actionBETA");
  });

  test("the tab comes right after Keys & Shortcuts and replaces Superkeys", () => {
    const { container } = renderWith({ keyCode: 4, withMultiAction: true });

    expect(tabNames(container).slice(0, 3)).toEqual(["Keys & Shortcuts", "Multi-action", "Layers and Modifiers"]);
    expect(tabNames(container)).not.toContain("Superkeys");
  });

  test("a key position with its own dual-function options gets the custom timing chip on the tab", () => {
    const global: PerKeyOverride = {
      position: 0,
      holdTimeout: null,
      quickTapTerm: null,
      priorInterval: null,
      mode: null,
      chordal: null,
      speculative: null,
      retro: null,
    };
    const perKey: MultiActionPerKey = {
      override: { ...global, holdTimeout: 300 },
      stored: global,
      keyData: undefined,
      role: "dualFunction",
      globals: { holdTimeout: null, quickTapTerm: null, priorInterval: null, options: null },
      disabled: false,
      onChange: vi.fn(),
      onClear: vi.fn(),
    };
    const { container } = renderWith({ keyCode: 4, withMultiAction: true, extra: { perKey } });

    expect(tabNames(container)[1]).toBe("Multi-actioncustom timing");
  });

  test("without the prop neither tab shows and a Superkey opens Keys & Shortcuts", () => {
    const { container } = renderWith({ keyCode: SUPERKEY_1, withMultiAction: false });

    expect(tabNames(container).filter(name => name === "Superkeys" || name === "Multi-action")).toEqual([]);
    expect(screen.getAllByRole("tab", { selected: true })[0].textContent?.trim()).toBe("Keys & Shortcuts");
  });

  test("the previous-key tab picker gets the tab in place of Superkeys and opens it on a Superkey output", () => {
    const { container } = renderWith({ keyCode: SUPERKEY_1, actTab: "combo", withMultiAction: true });

    expect(tabNames(container)).toContain("Multi-action");
    expect(tabNames(container)).not.toContain("Superkeys");
    expect(screen.getAllByRole("tab", { selected: true })[0].textContent?.trim()).toBe("Multi-action");
  });

  test("a Superkey picker shows neither", () => {
    const { container } = renderWith({ keyCode: 4, actTab: "super", withMultiAction: true });

    expect(tabNames(container).filter(name => name === "Superkeys" || name === "Multi-action")).toEqual([]);
  });

  test("a Superkey opens the tab, whose nested picker edits one action without the tab", () => {
    renderWith({ keyCode: SUPERKEY_1, withMultiAction: true });

    const nested = screen.getByTestId("multiActionTab");

    expect(within(nested).getAllByRole("tab").length).toBeGreaterThan(0);
    expect(tabNames(nested).filter(name => name === "Superkeys" || name === "Multi-action")).toEqual([]);
  });
});

describe("KeyPickerKeyboard custom LED effects", () => {
  const SLOT_1 = 17155;
  const red = { type: 1, r: 255, g: 0, b: 0, speed: 0 };

  const renderWith = (props: { keyCode: number; actTab?: string; ledCustom?: { current: typeof red | null; onSelect: () => boolean } }) =>
    render(
      <ThemeProvider theme={Light}>
        <KeyPickerKeyboard
          onKeySelect={vi.fn()}
          code={{ base: props.keyCode, modified: 0 }}
          macros={[]}
          superkeys={[]}
          keyIndex={0}
          actTab={props.actTab ?? "editor"}
          selectedlanguage="en-US"
          isWireless={false}
          ledCustom={props.ledCustom}
        />
      </ThemeProvider>,
    );

  afterEach(() => {
    cleanup();
  });

  test("a slot key opens the Media and LED tab with the block and its settings", () => {
    const onSelect = vi.fn(() => true);
    renderWith({ keyCode: SLOT_1, ledCustom: { current: red, onSelect } });

    expect(screen.getAllByRole("tab", { selected: true })[0].textContent?.trim()).toBe("Media & LED");
    fireEvent.click(screen.getByRole("button", { name: "Assigned" }));

    expect(onSelect).toHaveBeenCalledWith(red);
  });

  test("a key without a slot starts from a white solid color", () => {
    const onSelect = vi.fn(() => true);
    renderWith({ keyCode: 17152, ledCustom: { current: null, onSelect } });

    fireEvent.click(screen.getByRole("button", { name: "Assign to key" }));

    expect(onSelect).toHaveBeenCalledWith({ type: 1, r: 255, g: 255, b: 255, speed: 0 });
  });

  test.each([
    ["Layout editor cell without the table", "editor"],
    ["previous-key rule output", "combo"],
  ])("a %s gets no block", (_, actTab) => {
    renderWith({ keyCode: SLOT_1, actTab });

    expect(screen.queryByTestId("ledCustomPicker")).toBeNull();
  });
});

describe("KeyPickerKeyboard battery percentage key", () => {
  const renderWith = (props: { keyCode: number; batteryPercent?: boolean; onKeySelect?: (keyCode: number) => void }) =>
    render(
      <ThemeProvider theme={Light}>
        <KeyPickerKeyboard
          onKeySelect={props.onKeySelect ?? vi.fn()}
          code={{ base: props.keyCode, modified: 0 }}
          macros={[]}
          superkeys={[]}
          keyIndex={0}
          actTab="editor"
          selectedlanguage="en-US"
          isWireless
          batteryPercent={props.batteryPercent}
        />
      </ThemeProvider>,
    );

  afterEach(() => {
    cleanup();
  });

  test("the key opens the Wireless tab with its button selected and the button assigns it", () => {
    const onKeySelect = vi.fn();
    renderWith({ keyCode: 17171, batteryPercent: true, onKeySelect });

    expect(screen.getAllByRole("tab", { selected: true })[0].textContent?.trim()).toBe("Wireless");
    fireEvent.click(screen.getByRole("button", { name: "Battery Percentage" }));

    expect(onKeySelect).toHaveBeenCalledWith(17171);
  });

  test("a picker that does not pass the prop gets no button", () => {
    renderWith({ keyCode: 54108 });

    // Check Battery Level so an empty Wireless tab can not pass
    expect(screen.getByRole("button", { name: "Battery Level" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Battery Percentage" })).toBeNull();
  });
});
