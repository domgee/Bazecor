/* Bazecor
 * Copyright (C) 2026  DygmaLab SE.
 *
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 3.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import React, { useMemo, useRef, useState } from "react";
import { useTheme } from "styled-components";

import { Card, CardContent, CardHeader, CardTitle } from "@Renderer/components/atoms/Card";
import { Button } from "@Renderer/components/atoms/Button";
import { Switch } from "@Renderer/components/atoms/Switch";
import Heading from "@Renderer/components/atoms/Heading";
import { IconBattery } from "@Renderer/components/atoms/icons";
import { ColorPalette } from "@Renderer/modules/ColorEditor/ColorPalette";
import { i18n } from "@Renderer/i18n";
import { PaletteType } from "@Types/layout";

import { parsePaletteRaw } from "../../../api/parsers/palette";
import { VALID_POSITIONS } from "../../../api/parsers/dualFunction";
import {
  BATTERY_PERCENT_COLOR_MAX,
  BATTERY_PERCENT_DIGITS,
  BATTERY_PERCENT_MAX,
  BATTERY_PERCENT_OFF,
  BatteryPercentDevice,
  BatteryPercentSettings as Settings,
  previewColormap,
  readBatteryPercent,
} from "../../../api/parsers/batteryPercent";

/** The Sonsei palette, 16 RGB colors. */
const PALETTE_VALUES = (BATTERY_PERCENT_COLOR_MAX + 1) * 3;

/** Matrix positions the keymap component draws, 5 rows of 12. */
const KEYMAP_POSITIONS = 60;

const PREVIEW_FALLBACK = 50;

const BLACK: PaletteType = { r: 0, g: 0, b: 0, rgb: "rgb(0, 0, 0)" };

/** The card's data. `saved` is the baseline a save compares with, `battery` the last reported left level or null when unavailable. */
export type BatteryPercentCard =
  | { state: "error" }
  | { state: "ready"; saved: Settings; draft: Settings; palette: PaletteType[]; battery: number | null };

const readRaw = async (device: BatteryPercentDevice, command: string): Promise<unknown> => {
  try {
    return await device.noCacheCommand(command);
  } catch (error) {
    return null;
  }
};

/** Return the palette in a `palette` reply, or null unless it holds exactly 16 RGB colors. */
export const parseBatteryPercentPalette = (raw: unknown): PaletteType[] | null => {
  if (typeof raw !== "string") {
    return null;
  }

  const tokens = raw.trim().split(/\s+/);

  if (tokens.length !== PALETTE_VALUES || !tokens.every(token => /^\d+$/.test(token) && parseInt(token, 10) <= 255)) {
    return null;
  }

  return parsePaletteRaw(tokens.join(" "), false);
};

/** Return the battery level in a `wireless.battery.left.level` reply, or null when the reply is empty or not a level. */
export const parseBatteryLevel = (raw: unknown): number | null => {
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) {
    return null;
  }

  const level = parseInt(raw.trim(), 10);

  return level <= BATTERY_PERCENT_MAX ? level : null;
};

/** Read the settings, the palette and the left battery level uncached. Return an error card when the settings or the palette are unreadable. */
export const loadBatteryPercentCard = async (device: BatteryPercentDevice): Promise<BatteryPercentCard> => {
  const settings = await readBatteryPercent(device);
  const palette = parseBatteryPercentPalette(await readRaw(device, "palette"));

  if (settings === null || palette === null) {
    return { state: "error" };
  }

  const battery = parseBatteryLevel(await readRaw(device, "wireless.battery.left.level"));

  return { state: "ready", saved: settings, draft: { ...settings, positions: [...settings.positions] }, palette, battery };
};

/** Return the settings with `position` assigned to `digit`. Swap with the digit that held the key. Ignore keys the Sonsei lacks. */
export const assignDigitKey = (settings: Settings, digit: number, position: number): Settings => {
  if (!VALID_POSITIONS.includes(position)) {
    return settings;
  }

  const positions = [...settings.positions];
  const owner = positions.indexOf(position);

  if (owner === digit) {
    return settings;
  }

  if (owner >= 0) {
    positions[owner] = positions[digit];
  }

  positions[digit] = position;

  return { ...settings, positions };
};

interface BatteryPercentSettingsProps {
  card: BatteryPercentCard;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  keymapComponent?: React.ComponentType<any>;
  onChange: (draft: Settings) => void;
}

const BatteryPercentSettings = ({ card, keymapComponent: KeymapComponent, onChange }: BatteryPercentSettingsProps) => {
  const texts = i18n.wireless.batteryPreferences.batteryPercent;
  const theme = useTheme() as { name?: string } | undefined;
  const battery = card.state === "ready" ? card.battery : null;
  const [digit, setDigit] = useState<number | null>(null);
  const [previewText, setPreviewText] = useState(String(battery ?? PREVIEW_FALLBACK));
  /* Remember the last background color, so turning Off off brings it back */
  const lastBackground = useRef(
    card.state === "ready" && card.draft.background !== BATTERY_PERCENT_OFF ? card.draft.background : 0,
  );

  const draft = card.state === "ready" ? card.draft : null;
  const palette = card.state === "ready" ? card.palette : null;

  const preview = useMemo(() => {
    const value = parseInt(previewText, 10);

    return Number.isNaN(value) ? PREVIEW_FALLBACK : Math.min(BATTERY_PERCENT_MAX, Math.max(0, value));
  }, [previewText]);

  const keymap = useMemo(
    () =>
      Array.from({ length: KEYMAP_POSITIONS }, (_, position) => {
        const owner = draft ? draft.positions.indexOf(position) : -1;

        return { keyCode: 0, label: owner >= 0 ? String(owner) : "", extraLabel: "" };
      }),
    [draft],
  );

  const colormap = useMemo(() => (draft ? previewColormap(preview, draft) : []), [draft, preview]);
  const previewPalette = useMemo(() => (palette ? [...palette, BLACK] : []), [palette]);

  if (card.state === "error" || draft === null || palette === null) {
    return (
      <Card className="mt-3 max-w-2xl mx-auto" variant="default">
        <CardHeader>
          <CardTitle variant="default">
            <IconBattery /> {texts.title}
          </CardTitle>
        </CardHeader>
        <CardContent className="pb-3 pt-0">
          <p className="m-0 text-sm font-semibold tracking-tight text-orange-200" role="alert">
            {texts.readError}
          </p>
        </CardContent>
      </Card>
    );
  }

  const setColor = (role: "tens" | "ones" | "both", color: number) => {
    if (color >= 0 && color <= BATTERY_PERCENT_COLOR_MAX && draft[role] !== color) {
      onChange({ ...draft, [role]: color });
    }
  };

  const setBackground = (color: number) => {
    if (color >= 0 && color <= BATTERY_PERCENT_COLOR_MAX) {
      lastBackground.current = color;
    }

    if (draft.background !== color) {
      onChange({ ...draft, background: color });
    }
  };

  const onKeySelect = (event: React.MouseEvent<Element>) => {
    if (digit === null) {
      return;
    }

    const position = parseInt(event.currentTarget.getAttribute("data-key-index") ?? "", 10);

    if (Number.isNaN(position) || !VALID_POSITIONS.includes(position)) {
      return;
    }

    const next = assignDigitKey(draft, digit, position);

    if (next !== draft) {
      onChange(next);
    }

    /* Move on to the next digit, since assigning the keys is one gesture */
    setDigit(digit + 1 < BATTERY_PERCENT_DIGITS ? digit + 1 : null);
  };

  const backgroundOff = draft.background === BATTERY_PERCENT_OFF;
  const backgroundClash = !backgroundOff && [draft.tens, draft.ones, draft.both].includes(draft.background);
  const colorRows: { role: "tens" | "ones" | "both"; label: string }[] = [
    { role: "tens", label: texts.tens },
    { role: "ones", label: texts.ones },
    { role: "both", label: texts.both },
  ];

  return (
    <Card className="mt-3 max-w-2xl mx-auto" variant="default">
      <CardHeader>
        <CardTitle variant="default">
          <IconBattery /> {texts.title}
        </CardTitle>
      </CardHeader>
      <CardContent className="pb-3 pt-0">
        <p className="mt-0 mb-4 text-sm text-gray-400 dark:text-gray-200">{texts.description}</p>

        <Heading headingLevel={3} renderAs="paragraph-sm">
          {texts.digitKeys}
        </Heading>
        <p className="mt-1 mb-2 text-sm text-gray-400 dark:text-gray-200">{texts.digitKeysHelp}</p>
        <div className="flex flex-wrap gap-1 mb-3" role="group" aria-label={texts.digitKeys}>
          {Array.from({ length: BATTERY_PERCENT_DIGITS }, (_, value) => (
            <Button
              key={`battery-percent-digit-${value}`}
              variant="config"
              size="sm"
              selected={digit === value}
              onClick={() => setDigit(digit === value ? null : value)}
            >
              {value}
            </Button>
          ))}
        </div>
        {KeymapComponent ? (
          <div className="batteryPercentKeyboard LayerHolder mb-3" data-testid="battery-percent-keyboard">
            <KeymapComponent
              readOnly={false}
              index={0}
              keymap={keymap}
              onKeySelect={onKeySelect}
              selectedKey={digit === null ? -1 : draft.positions[digit]}
              selectedLED={-1}
              palette={previewPalette}
              colormap={colormap}
              darkMode={theme?.name === "Dark"}
              style={{ width: "100%" }}
              showUnderglow={false}
              className="svg-sonsei raiseKeyboard layer h-auto"
              isStandardView={false}
            />
          </div>
        ) : null}

        <div className="flex items-center gap-3 mb-4">
          <label htmlFor="battery-percent-preview" className="m-0 text-sm font-semibold">
            {texts.previewLevel}
          </label>
          <input
            id="battery-percent-preview"
            type="number"
            min={0}
            max={BATTERY_PERCENT_MAX}
            value={previewText}
            onChange={event => setPreviewText(event.target.value)}
            className="form-control w-[96px]"
          />
          <span className="text-sm text-gray-400 dark:text-gray-200">
            {battery === null ? texts.previewUnavailable : texts.previewReported.replace("{level}", String(battery))}
          </span>
        </div>

        {colorRows.map(({ role, label }) => (
          <div key={`battery-percent-${role}`} className="mb-3" data-testid={`battery-percent-${role}`}>
            <Heading headingLevel={3} renderAs="paragraph-sm" className="mb-1">
              {label}
            </Heading>
            <ColorPalette colors={palette} selected={draft[role]} onColorSelect={color => setColor(role, color)} />
          </div>
        ))}

        <div className="mb-1" data-testid="battery-percent-background">
          <div className="flex items-center justify-between mb-1">
            <Heading headingLevel={3} renderAs="paragraph-sm">
              {texts.background}
            </Heading>
            <div className="flex items-center gap-2">
              <label htmlFor="battery-percent-off" className="m-0 text-sm font-semibold">
                {texts.backgroundOff}
              </label>
              <Switch
                id="battery-percent-off"
                checked={backgroundOff}
                onCheckedChange={(checked: boolean) => setBackground(checked ? BATTERY_PERCENT_OFF : lastBackground.current)}
                variant="default"
                size="sm"
              />
            </div>
          </div>
          <ColorPalette colors={palette} selected={backgroundOff ? -1 : draft.background} onColorSelect={setBackground} />
          {backgroundClash ? (
            <p className="mt-2 mb-0 text-sm font-semibold tracking-tight text-orange-200" role="status">
              {texts.backgroundClash}
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
};

export default BatteryPercentSettings;
