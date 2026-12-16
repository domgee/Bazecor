import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ThemeProvider } from "styled-components";
import Light from "@Renderer/theme/LightTheme";
import { i18n } from "@Renderer/i18n";
import Preferences from "@Renderer/views/Preferences";
import BatteryPercentSettings, { BatteryPercentCard, loadBatteryPercentCard } from "./BatteryPercentSettings";
import { BatteryPercentSettings as Settings } from "../../../api/parsers/batteryPercent";

const mocks = vi.hoisted(() => ({
  /* Preferences reads the neurons when its module loads */
  storeValues: { neurons: [] } as Record<string, unknown>,
  device: null as unknown,
  toastError: vi.fn(),
}));

vi.mock("electron-log/renderer", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), verbose: vi.fn(), debug: vi.fn(), transports: { console: {} } },
}));

vi.mock("electron", () => ({
  ipcRenderer: { invoke: vi.fn(async () => false), on: vi.fn(), off: vi.fn() },
}));

vi.mock("@Renderer/utils/Store", () => ({
  default: { getStore: () => ({ get: (key: string) => mocks.storeValues[key], set: vi.fn() }) },
}));

vi.mock("react-toastify", () => ({
  toast: { success: vi.fn(), error: mocks.toastError },
}));

vi.mock("@Renderer/DeviceContext", () => ({
  useDevice: () => ({ state: { currentDevice: mocks.device } }),
}));

/* Stand in for the other Preferences cards and the page header, whose module graphs vitest cannot load */
vi.mock("@Renderer/modules/Settings", () => {
  const Stub = () => <div />;

  return {
    DeviceConnectedPreview: Stub,
    GeneralSettings: Stub,
    NeuronSettings: Stub,
    AdvancedSettings: Stub,
    LEDSettings: Stub,
    RFSettings: Stub,
    BatterySettings: Stub,
    EnergyManagement: Stub,
    LayerLensSettings: Stub,
    LayerLensOnboarding: Stub,
  };
});
vi.mock("@Renderer/modules/Settings/KeyboardSettings", () => ({ KeyboardSettings: () => <div /> }));
vi.mock("@Renderer/modules/Settings/BackupSettings", () => ({ default: () => <div /> }));
vi.mock("@Renderer/modules/Settings/FileBackUpHandling", () => ({ default: () => <div /> }));
vi.mock("@Renderer/components/atoms/loader/LogoLoader", () => ({ default: () => <div>loading</div> }));
vi.mock("@Renderer/modules/PageHeader", () => ({
  PageHeader: ({
    saveContext,
    destroyContext,
    inContext,
  }: {
    saveContext: () => void;
    destroyContext: () => void;
    inContext: boolean;
  }) => (
    <div>
      <span data-testid="in-context">{String(inContext)}</span>
      <button type="button" onClick={saveContext}>
        Save
      </button>
      <button type="button" onClick={destroyContext}>
        Discard
      </button>
    </div>
  ),
}));
/* Render every tab, so the Battery tab needs no click */
vi.mock("@Renderer/components/atoms/Tabs", () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;

  return { Tabs: Pass, TabsContent: Pass, TabsList: Pass, TabsTrigger: Pass };
});
vi.mock("../../../api/backup", () => {
  class TestBackup {
    static Commands = vi.fn(async () => []);

    static SaveBackup = vi.fn();

    DoBackup = vi.fn(async () => ({}));
  }

  return { default: TestBackup };
});
vi.mock("../../../api/flash/delay", () => ({ delay: async (): Promise<void> => undefined }));
/* Stand in for the palette swatch, whose module is JSX in a .js file that vitest cannot parse */
vi.mock("@Renderer/component/Button", () => ({
  ColorPicker: ({ onClick, id, selected }: { onClick: () => void; id: number; selected: number }) => (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div className={`colorPickerButton ${selected === id ? "active" : ""}`} onClick={onClick} />
  ),
}));

const SETTINGS = "10 1 2 3 4 5 6 7 8 9 8 5 2 16";
const PALETTE = Array.from({ length: 16 }, (_, color) => `${color + 1} 0 0`).join(" ");
const colorOf = (index: number) => (index === 16 ? "rgb(0, 0, 0)" : `rgb(${index + 1}, 0, 0)`);

interface TestKeymapProps {
  keymap: { label: string }[];
  colormap: number[];
  palette: { rgb: string }[];
  onKeySelect: (event: React.MouseEvent<Element>) => void;
}

const XX = 255;

/* Copy the Sonsei Keymap's led_map, so the preview is checked against the component and not against positionToLed */
const LED_MAP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23],
  [24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35],
  [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47],
  [48, 49, 50, 51, XX, XX, XX, XX, 52, 53, 54, 55],
];

/* Draw every position as a button that carries its label and preview color, as the Sonsei keymap does */
const TestKeymap = ({ keymap, colormap, palette, onKeySelect }: TestKeymapProps) => (
  <div>
    {keymap.map((key, position) => {
      const led = LED_MAP[Math.floor(position / 12)][position % 12];

      return (
        <button
          // eslint-disable-next-line react/no-array-index-key
          key={position}
          type="button"
          aria-label={`key ${position}`}
          data-key-index={position}
          data-color={led === XX ? "" : palette[colormap[led]]?.rgb}
          onClick={onKeySelect}
        >
          {key.label}
        </button>
      );
    })}
  </div>
);

interface TestDevice {
  stored: string;
  palette: string | null;
  battery: string;
  acceptWrites: boolean;
  writes: string[];
  reads: string[];
  /* Replies served before the regular ones, per command, to model one rejected read */
  firstReplies: Record<string, string[]>;
  /* Hold the next battery.percent write until the test resolves it */
  holdWrite: Promise<void> | null;
  noCacheCommand: (cmd: string, ...args: string[]) => Promise<unknown>;
}

const createDevice = (overrides: Partial<TestDevice> = {}): TestDevice => {
  const device: TestDevice = {
    stored: SETTINGS,
    palette: PALETTE,
    battery: "77",
    acceptWrites: true,
    writes: [],
    reads: [],
    firstReplies: {},
    holdWrite: null,
    noCacheCommand: async (cmd: string, ...args: string[]) => {
      if (args.length === 0) {
        device.reads.push(cmd);

        const queued = device.firstReplies[cmd];

        if (queued !== undefined && queued.length > 0) {
          return queued.shift();
        }
      }

      if (cmd === "battery.percent") {
        if (args.length > 0) {
          const [sent] = args;
          device.writes.push(sent);

          if (device.holdWrite !== null) {
            await device.holdWrite;
          }

          if (device.acceptWrites) {
            device.stored = sent;
          }

          return "";
        }

        return device.stored;
      }

      if (cmd === "palette") {
        return device.palette;
      }

      if (cmd === "wireless.battery.left.level") {
        return device.battery;
      }

      return "";
    },
    ...overrides,
  };

  return device;
};

const texts = i18n.wireless.batteryPreferences.batteryPercent;

const paletteButtons = (section: string) =>
  screen.getByTestId(`battery-percent-${section}`).querySelectorAll(".colorPickerButton");

const offSwitch = () => screen.getByRole("switch");

/* Hold the card's state, as Preferences does. Hide and show the card as a tab switch does */
const TestCard = ({ initial, onChange }: { initial: BatteryPercentCard; onChange?: (draft: Settings) => void }) => {
  const [card, setCard] = useState(initial);
  const [shown, setShown] = useState(true);

  return (
    <ThemeProvider theme={Light}>
      <button type="button" onClick={() => setShown(!shown)}>
        Switch tab
      </button>
      {shown ? (
        <BatteryPercentSettings
          card={card}
          keymapComponent={TestKeymap}
          onChange={update => {
            onChange?.(update.draft);
            setCard(current => (current.state === "ready" ? { ...current, ...update } : current));
          }}
        />
      ) : null}
    </ThemeProvider>
  );
};

const renderCard = async (device: TestDevice, onChange?: (draft: Settings) => void) => {
  const card = await loadBatteryPercentCard(device);

  render(<TestCard initial={card} onChange={onChange} />);

  return card;
};

afterEach(() => {
  cleanup();
});

describe("loadBatteryPercentCard", () => {
  test("UnreadableSettings_ErrorCard", async () => {
    const card = await loadBatteryPercentCard(createDevice({ stored: "" }));

    expect(card).toEqual({ state: "error" });
  });

  test("PaletteWithoutExactly48Values_ErrorCard", async () => {
    const short = await loadBatteryPercentCard(createDevice({ palette: PALETTE.split(" ").slice(0, 47).join(" ") }));
    const empty = await loadBatteryPercentCard(createDevice({ palette: "" }));

    expect([short, empty]).toEqual([{ state: "error" }, { state: "error" }]);
  });

  test("ReadableSettings_ReadyCardWithDraftEqualToBaseline", async () => {
    const card = await loadBatteryPercentCard(createDevice());

    expect(card).toMatchObject({
      state: "ready",
      saved: { positions: [10, 1, 2, 3, 4, 5, 6, 7, 8, 9], tens: 8, ones: 5, both: 2, background: 16 },
      draft: { positions: [10, 1, 2, 3, 4, 5, 6, 7, 8, 9], tens: 8, ones: 5, both: 2, background: 16 },
      battery: 77,
    });
  });

  test("EmptyOrInvalidBatteryReply_BatteryUnavailable", async () => {
    const empty = await loadBatteryPercentCard(createDevice({ battery: "" }));
    const invalid = await loadBatteryPercentCard(createDevice({ battery: "180" }));

    expect([empty, invalid].map(card => (card.state === "ready" ? card.battery : "error"))).toEqual([null, null]);
  });

  test("RejectedReplyThenValidReply_ReadsAgainAndUsesTheSecond", async () => {
    const device = createDevice({ firstReplies: { "battery.percent": ["error"], palette: ["1 2 3"] } });

    const card = await loadBatteryPercentCard(device);

    // The second uncached read leaves the keyboard's latest reply in the Device cache instead of the rejected one
    expect(card.state).toBe("ready");
    expect(device.reads).toEqual(["battery.percent", "battery.percent", "palette", "palette", "wireless.battery.left.level"]);
  });

  test("RejectedTwice_ErrorCardAfterOneRetry", async () => {
    const device = createDevice({ firstReplies: { palette: ["", ""] } });

    const card = await loadBatteryPercentCard(device);

    expect(card).toEqual({ state: "error" });
    expect(device.reads).toEqual(["battery.percent", "palette", "palette"]);
  });

  test("RejectedTwice_ForgetsTheCachedReplyOfEachFailedCommand", async () => {
    const forget = vi.fn();
    const failedPalette = createDevice({ firstReplies: { palette: ["", ""] } });
    const failedSettings = createDevice({ firstReplies: { "battery.percent": ["error", "error"] } });
    const failedBattery = createDevice({ battery: "" });

    await loadBatteryPercentCard({ noCacheCommand: failedPalette.noCacheCommand, forget });
    await loadBatteryPercentCard({ noCacheCommand: failedSettings.noCacheCommand, forget });
    await loadBatteryPercentCard({ noCacheCommand: failedBattery.noCacheCommand, forget });

    expect(forget.mock.calls).toEqual([["palette"], ["battery.percent"], ["wireless.battery.left.level"]]);
  });

  test("RejectedOnceThenValid_KeepsTheCachedReply", async () => {
    const forget = vi.fn();
    const device = createDevice({ firstReplies: { palette: [""] } });

    await loadBatteryPercentCard({ noCacheCommand: device.noCacheCommand, forget });

    expect(forget).not.toHaveBeenCalled();
  });

  test("ReadableSettingsWithBackground_LastBackgroundIsThatColor", async () => {
    const off = await loadBatteryPercentCard(createDevice());
    const colored = await loadBatteryPercentCard(createDevice({ stored: "10 1 2 3 4 5 6 7 8 9 8 5 2 12" }));

    expect([off, colored].map(card => (card.state === "ready" ? card.lastBackground : "error"))).toEqual([0, 12]);
  });
});

describe("BatteryPercentSettings card", () => {
  test("ErrorCard_ShowsReadErrorWithoutControls", () => {
    render(<TestCard initial={{ state: "error" }} />);

    expect(screen.getByRole("alert").textContent).toBe(texts.readError);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByLabelText("key 1")).toBeNull();
  });

  test("ReportedLevel_PreviewStartsThereAndColorsTheDigits", async () => {
    await renderCard(createDevice());

    expect((screen.getByLabelText(texts.previewLevel) as HTMLInputElement).value).toBe("77");
    expect(screen.getByText(texts.previewReported.replace("{level}", "77"))).not.toBeNull();
    // 77% lights digit 7 (position 7) in the both color 2, other keys show the Off background
    expect(screen.getByLabelText("key 7").getAttribute("data-color")).toBe(colorOf(2));
    expect(screen.getByLabelText("key 8").getAttribute("data-color")).toBe(colorOf(16));
  });

  test("BatteryUnavailable_PreviewStartsAt50WithNote", async () => {
    await renderCard(createDevice({ battery: "" }));

    expect((screen.getByLabelText(texts.previewLevel) as HTMLInputElement).value).toBe("50");
    expect(screen.getByText(texts.previewUnavailable)).not.toBeNull();
    // 50% lights digit 5 in the tens color 8 and digit 0 (position 10) in the ones color 5
    expect(screen.getByLabelText("key 5").getAttribute("data-color")).toBe(colorOf(8));
    expect(screen.getByLabelText("key 10").getAttribute("data-color")).toBe(colorOf(5));
  });

  test("HundredPercentWithDigit1OnAThumbKey_TensOnThumbAndBothOnDigit0", async () => {
    await renderCard(createDevice({ stored: "10 56 2 3 4 5 6 7 8 9 8 5 2 16" }));

    fireEvent.change(screen.getByLabelText(texts.previewLevel), { target: { value: "100" } });

    // Position 56 is the first right thumb key, LED 52
    expect(screen.getByLabelText("key 56").getAttribute("data-color")).toBe(colorOf(8));
    expect(screen.getByLabelText("key 10").getAttribute("data-color")).toBe(colorOf(2));
    expect(screen.getByLabelText("key 1").getAttribute("data-color")).toBe(colorOf(16));
  });

  test("EmptyOrNonNumericPreviewField_KeepsTheLastValidLevel", async () => {
    await renderCard(createDevice());

    fireEvent.change(screen.getByLabelText(texts.previewLevel), { target: { value: "" } });

    // 77% stays shown, digit 7 in the both color 2
    expect(screen.getByLabelText("key 7").getAttribute("data-color")).toBe(colorOf(2));
    expect(screen.getByLabelText("key 5").getAttribute("data-color")).toBe(colorOf(16));
  });

  test("AssignedKeys_LabelledWithTheirDigit", async () => {
    await renderCard(createDevice());

    expect(screen.getByLabelText("key 10").textContent).toBe("0");
    expect(screen.getByLabelText("key 1").textContent).toBe("1");
    expect(screen.getByLabelText("key 11").textContent).toBe("");
  });

  test("KeyOfAnotherDigit_SwapsTheTwoDigits", async () => {
    const onChange = vi.fn();
    await renderCard(createDevice(), onChange);

    fireEvent.click(screen.getByRole("button", { name: "1" }));
    fireEvent.click(screen.getByLabelText("key 2"));

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ positions: [10, 2, 1, 3, 4, 5, 6, 7, 8, 9] }));
    expect([screen.getByLabelText("key 1").textContent, screen.getByLabelText("key 2").textContent]).toEqual(["2", "1"]);
  });

  test("FreeKey_MovesTheDigitThere", async () => {
    const onChange = vi.fn();
    await renderCard(createDevice(), onChange);

    fireEvent.click(screen.getByRole("button", { name: "3" }));
    fireEvent.click(screen.getByLabelText("key 15"));

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ positions: [10, 1, 2, 15, 4, 5, 6, 7, 8, 9] }));
  });

  test("PositionTheSonseiLacks_Ignored", async () => {
    const onChange = vi.fn();
    await renderCard(createDevice(), onChange);

    fireEvent.click(screen.getByRole("button", { name: "3" }));
    // Positions 52..55 are the gap between the thumb keys
    fireEvent.click(screen.getByLabelText("key 53"));

    expect(onChange).not.toHaveBeenCalled();
  });

  test("NoDigitChosen_KeyClickIgnored", async () => {
    const onChange = vi.fn();
    await renderCard(createDevice(), onChange);

    fireEvent.click(screen.getByLabelText("key 15"));

    expect(onChange).not.toHaveBeenCalled();
  });

  test("OffToggle_SwitchesBetweenOffAndTheLastColor", async () => {
    const onChange = vi.fn();
    await renderCard(createDevice({ stored: "10 1 2 3 4 5 6 7 8 9 8 5 2 12" }), onChange);

    expect(offSwitch().getAttribute("data-state")).toBe("unchecked");

    fireEvent.click(offSwitch());

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ background: 16 }));
    expect(offSwitch().getAttribute("data-state")).toBe("checked");

    fireEvent.click(offSwitch());

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ background: 12 }));
  });

  test("TabSwitchAfterPickingAColor_OffToggleStillBringsItBack", async () => {
    const onChange = vi.fn();
    await renderCard(createDevice(), onChange);

    fireEvent.click(paletteButtons("background")[9]);
    fireEvent.click(offSwitch());
    fireEvent.click(screen.getByText("Switch tab"));
    fireEvent.click(screen.getByText("Switch tab"));
    fireEvent.click(offSwitch());

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ background: 9 }));
  });

  test("PaletteColorWhileOff_TurnsOffOff", async () => {
    const onChange = vi.fn();
    await renderCard(createDevice(), onChange);

    fireEvent.click(paletteButtons("background")[4]);

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ background: 4 }));
    expect(offSwitch().getAttribute("data-state")).toBe("unchecked");
  });

  test("BackgroundOnlyOffersThe16PaletteColors", async () => {
    await renderCard(createDevice());

    expect(paletteButtons("background")).toHaveLength(16);
    expect(screen.queryByText("No change")).toBeNull();
  });

  test("DigitColorPick_ChangesItsRole", async () => {
    const onChange = vi.fn();
    await renderCard(createDevice(), onChange);

    fireEvent.click(paletteButtons("tens")[3]);
    fireEvent.click(paletteButtons("ones")[6]);
    fireEvent.click(paletteButtons("both")[9]);

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ tens: 3, ones: 6, both: 9, background: 16 }));
  });

  test("BackgroundSlotWithTheSameRgbAsADigitSlot_Warns", async () => {
    // Slot 3 holds the same color as the tens slot 8
    const palette = PALETTE.split(" ");
    palette.splice(9, 3, "9", "0", "0");
    await renderCard(createDevice({ palette: palette.join(" ") }));

    fireEvent.click(paletteButtons("background")[3]);

    expect(screen.getByText(texts.backgroundClash)).not.toBeNull();
  });

  test("OffWithABlackDigitColor_Warns", async () => {
    // Slot 2, the both color, is black like Off
    const palette = PALETTE.split(" ");
    palette.splice(6, 3, "0", "0", "0");
    await renderCard(createDevice({ palette: palette.join(" ") }));

    expect(screen.getByText(texts.backgroundClash)).not.toBeNull();
  });

  test("BackgroundEqualToADigitColor_Warns", async () => {
    await renderCard(createDevice());

    expect(screen.queryByText(texts.backgroundClash)).toBeNull();

    fireEvent.click(paletteButtons("background")[5]);

    expect(screen.getByText(texts.backgroundClash)).not.toBeNull();
  });
});

describe("BatteryPercentSettings in Preferences", () => {
  let device: TestDevice;
  let cancelContext: ReturnType<typeof vi.fn>;
  let failKeymapWrite: boolean;
  /* Hold the reload's first read until the test resolves it */
  let holdReload: Promise<void> | null;
  let reloadStarted: boolean;
  /* The order of the card's reads and the loading flag */
  let events: string[];

  beforeEach(() => {
    device = createDevice();
    failKeymapWrite = false;
    holdReload = null;
    reloadStarted = false;
    events = [];
    mocks.toastError.mockClear();
    mocks.storeValues["capabilities.batteryPercent"] = true;
    mocks.device = {
      type: "serial",
      command: async (cmd: string, ...args: string[]) => {
        if (failKeymapWrite && cmd === "keymap.onlyCustom" && args.length > 0) {
          throw new Error("keymap.onlyCustom failed");
        }

        if (cmd === "hardware.chip_id" && holdReload !== null) {
          reloadStarted = true;
          await holdReload;
        }

        return "";
      },
      noCacheCommand: (cmd: string, ...args: string[]) => {
        events.push(cmd);

        return device.noCacheCommand(cmd, ...args);
      },
      device: {
        info: { keyboardType: "wireless", product: "Sonsei", displayName: "Sonsei" },
        wireless: true,
        hasRF: false,
        components: { keymap: TestKeymap },
      },
    };
    cancelContext = vi.fn();
  });

  const renderPreferences = () =>
    render(
      <ThemeProvider theme={Light}>
        <Preferences
          connected
          allowBeta={false}
          updateAllowBetas={vi.fn()}
          autoUpdate={false}
          updateAutoUpdate={vi.fn()}
          startContext={vi.fn()}
          cancelContext={cancelContext}
          toggleDarkMode={vi.fn()}
          toggleBackup={vi.fn()}
          setLoading={(loading: boolean) => events.push(`loading ${loading}`)}
          saveButtonRef={React.createRef()}
          discardChangesButtonRef={React.createRef()}
        />
      </ThemeProvider>,
    );

  const renderLoadedPreferences = async () => {
    renderPreferences();
    await screen.findByRole("switch");
  };

  const click = async (element: Element) => {
    await act(async () => {
      fireEvent.click(element);
    });
  };

  test("Load_LoadingStaysOnUntilTheCardIsRead", async () => {
    await renderLoadedPreferences();

    const lastCardRead = events.lastIndexOf("wireless.battery.left.level");
    const firstLoadingOff = events.indexOf("loading false");

    expect(lastCardRead).toBeGreaterThanOrEqual(0);
    expect(firstLoadingOff).toBeGreaterThan(lastCardRead);
  });

  test("UnchangedSave_SendsNoBatteryPercentWrite", async () => {
    await renderLoadedPreferences();

    await click(screen.getByText("Save"));

    expect(device.writes).toEqual([]);
  });

  test("ChangedSave_WritesAndReloads", async () => {
    await renderLoadedPreferences();
    await click(offSwitch());

    expect(screen.getByTestId("in-context").textContent).toBe("true");

    await click(screen.getByText("Save"));

    // Turning Off off brings back color 0, the default when the keyboard had Off
    expect(device.writes).toEqual(["10 1 2 3 4 5 6 7 8 9 8 5 2 0"]);
    await waitFor(() => expect(screen.getByTestId("in-context").textContent).toBe("false"));
    expect(offSwitch().getAttribute("data-state")).toBe("unchecked");
  });

  test("FailedVerification_KeepsTheEditAndSaveEnabled_RetrySaves", async () => {
    await renderLoadedPreferences();
    await click(offSwitch());
    device.acceptWrites = false;

    await click(screen.getByText("Save"));

    expect(mocks.toastError).toHaveBeenCalled();
    expect(device.writes).toHaveLength(1);
    expect(offSwitch().getAttribute("data-state")).toBe("unchecked");
    expect(screen.getByTestId("in-context").textContent).toBe("true");
    expect(cancelContext).not.toHaveBeenCalled();

    device.acceptWrites = true;
    await click(screen.getByText("Save"));

    expect(device.writes).toEqual(["10 1 2 3 4 5 6 7 8 9 8 5 2 0", "10 1 2 3 4 5 6 7 8 9 8 5 2 0"]);
    expect(device.stored).toBe("10 1 2 3 4 5 6 7 8 9 8 5 2 0");
    await waitFor(() => expect(screen.getByTestId("in-context").textContent).toBe("false"));
  });

  test("FailedVerificationThenDraftBackToTheOldValue_SaveStillWrites", async () => {
    await renderLoadedPreferences();
    await click(offSwitch());
    device.acceptWrites = false;
    await click(screen.getByText("Save"));
    device.acceptWrites = true;

    await click(offSwitch());
    await click(screen.getByText("Save"));

    // The keyboard may hold the failed value, so the old value is written too
    expect(device.writes).toEqual(["10 1 2 3 4 5 6 7 8 9 8 5 2 0", SETTINGS]);
    await waitFor(() => expect(screen.getByTestId("in-context").textContent).toBe("false"));
  });

  test("FailedVerificationThenLeavingThePage_CancelsTheContext", async () => {
    const { unmount } = renderPreferences();
    await screen.findByRole("switch");
    await click(offSwitch());
    device.acceptWrites = false;
    await click(screen.getByText("Save"));

    expect(cancelContext).not.toHaveBeenCalled();

    unmount();

    expect(cancelContext).toHaveBeenCalledTimes(1);
  });

  test("LeavingDuringTheReloadAfterAFailedSave_CancelsTheContext", async () => {
    const { unmount } = renderPreferences();
    await screen.findByRole("switch");
    await click(offSwitch());
    device.acceptWrites = false;
    let releaseReload: () => void = () => undefined;
    holdReload = new Promise(resolve => {
      releaseReload = resolve;
    });

    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(reloadStarted).toBe(true));
    unmount();
    releaseReload();

    await act(async () => {
      await new Promise(resolve => {
        setTimeout(resolve, 0);
      });
    });

    expect(device.writes).toHaveLength(1);
    expect(cancelContext).toHaveBeenCalledTimes(1);
  });

  test("NavigationSaveThatFailsAfterLeaving_CancelsTheContext", async () => {
    const rendered = renderPreferences();
    await screen.findByRole("switch");
    await click(offSwitch());
    device.acceptWrites = false;
    let releaseWrite: () => void = () => undefined;
    device.holdWrite = new Promise(resolve => {
      releaseWrite = resolve;
    });

    // Save and leave without waiting, as the navigation dialog does
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(device.writes).toHaveLength(1));
    rendered.unmount();
    releaseWrite();

    await waitFor(() => expect(cancelContext).toHaveBeenCalled());
    expect(mocks.toastError).toHaveBeenCalled();
  });

  test("OtherSaveStepFailsWithAChangedCard_NoWriteDraftAndContextKept", async () => {
    await renderLoadedPreferences();
    await click(offSwitch());
    failKeymapWrite = true;

    await click(screen.getByText("Save"));

    expect(mocks.toastError).toHaveBeenCalled();
    expect(device.writes).toEqual([]);
    expect(offSwitch().getAttribute("data-state")).toBe("unchecked");
    expect(screen.getByTestId("in-context").textContent).toBe("true");
    expect(cancelContext).not.toHaveBeenCalled();
  });

  test("OtherSaveStepFailsWithAnUnchangedCard_ContextReset", async () => {
    await renderLoadedPreferences();
    failKeymapWrite = true;

    await click(screen.getByText("Save"));

    expect(mocks.toastError).toHaveBeenCalled();
    expect(device.writes).toEqual([]);
    await waitFor(() => expect(cancelContext).toHaveBeenCalled());
    expect(screen.getByTestId("in-context").textContent).toBe("false");
  });

  test("Cancel_ReloadsTheKeyboardSettings", async () => {
    await renderLoadedPreferences();
    await click(offSwitch());

    expect(offSwitch().getAttribute("data-state")).toBe("unchecked");

    await click(screen.getByText("Discard"));

    await waitFor(() => expect(offSwitch().getAttribute("data-state")).toBe("checked"));
    expect(device.writes).toEqual([]);
    expect(cancelContext).toHaveBeenCalled();
    expect(screen.getByTestId("in-context").textContent).toBe("false");
  });

  test("UnreadableSettings_ErrorCardAndSaveSendsNothing", async () => {
    device.stored = "";
    renderPreferences();

    expect((await screen.findByRole("alert")).textContent).toBe(texts.readError);

    await click(screen.getByText("Save"));

    expect(device.writes).toEqual([]);
  });

  test("NoCapability_NoCard", async () => {
    mocks.storeValues["capabilities.batteryPercent"] = false;
    renderPreferences();

    await screen.findByText("Save");

    expect(screen.queryByText(texts.title)).toBeNull();
  });
});
