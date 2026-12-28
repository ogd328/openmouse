import { useMemo, useState, type ReactNode } from "react";
import { MCHOSE_ACE68_EFFECTS, type MchoseKeyTravel } from "@openmouse/keyboard-protocol/mchose";
import * as control from "../../device/controller";
import type { ControlSnapshot } from "../../device/types";
import { displayText } from "../../i18n/index";
import { KeyDeck } from "../devices/cards/MchoseEditors";
import { maggerText, type MaggerString } from "./strings";

/** Rapid-trigger steps by precision: 0.01, 0.005 or 0.001 mm. */
const RT_STEP = [0.01, 0.005, 0.001] as const;

const millimetres = (value: number): string => `${value.toFixed(2)} mm`;
const rapid = (steps: number, precision: number): string => {
  const step = RT_STEP[precision];
  return step === undefined ? "–" : `${(steps * step).toFixed(step === 0.01 ? 2 : 3)} mm`;
};

function Facts({ rows }: { rows: readonly (readonly [label: string, value: ReactNode])[] }): ReactNode {
  return (
    <dl className="keyboard-identity">
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

/** Luminkey Magger68: shows what the keyboard reports. There is deliberately no control that writes. */
export function MaggerKeyboardPanel({ snapshot }: { snapshot: ControlSnapshot }): ReactNode {
  const keyboard = snapshot.keyboard;
  const [picked, setPicked] = useState<number | null>(null);
  const selected = useMemo(() => new Set(picked === null ? [] : [picked]), [picked]);
  if (!keyboard || keyboard.family !== "magger") return null;
  const locale = snapshot.preferences.locale;
  const tab = snapshot.workspaceTab;
  const text = (key: MaggerString, vars?: Record<string, string | number>): string => maggerText(locale, key, vars);
  const magger = keyboard.workspace.magger;
  const busy = keyboard.trigger.busy;
  const status = keyboard.trigger.statusText;
  const hex = (value: number): string => value.toString(16).padStart(4, "0").toUpperCase();
  const flag = (value: boolean): string => text(value ? "on" : "off");
  const travelOf = (index: number): MchoseKeyTravel | undefined => (index < 0 ? undefined : magger?.travel[index]);

  let details: ReactNode = <p className="setting-note">{text("pick")}</p>;
  if (picked !== null) {
    const travel = travelOf(picked);
    details = travel ? (
      <Facts rows={[
        [text("actuation"), millimetres(travel.actuation / 100)],
        [text("rapidTrigger"), flag(travel.keyMode !== 0)],
        [text("rtPress"), rapid(travel.rapidTriggerPress, travel.pressPrecision)],
        [text("rtRelease"), rapid(travel.rapidTriggerRelease, travel.releasePrecision)],
        [text("topZone"), millimetres(travel.pressDeadzone / 100)],
        [text("bottomZone"), millimetres(travel.releaseDeadzone / 100)],
      ]} />
    ) : <p className="setting-note">{text("noSlot")}</p>;
  }

  const effect = MCHOSE_ACE68_EFFECTS.find((entry) => entry.value === magger?.lighting.main.effect);

  return (
    <section className="keyboard-panel mchose-panel" data-workspace-host role="tabpanel" aria-labelledby={`workspace-tab-${tab}`}>
      {status ? <output className="keyboard-status" role="status">{displayText(locale, status)}</output> : null}
      {tab === "overview" ? (
        <article id="keyboard-card" className="setting-card keyboard-workspace-card">
          <div className="setting-heading">
            <div><h2>{keyboard.name}</h2></div>
            <button type="button" className="om-btn" disabled={busy} onClick={() => void control.applyKeyboardCommand({ kind: "refresh" })}>
              {text("refresh")}
            </button>
          </div>
          <p className="setting-note">{text("readOnly")}</p>
          {magger ? (
            <>
              <Facts rows={[
                [text("profile"), text("profileValue", { n: magger.profile + 1, total: magger.profileCount })],
                [text("system"), text(magger.macLayer ? "mac" : "windows")],
                [text("polling"), magger.performance.pollingHz ? `${magger.performance.pollingHz.toLocaleString("en-US")} Hz` : "–"],
                [text("lighting"), effect ? displayText(locale, effect.name) : `#${magger.lighting.main.effect}`],
                [text("brightness"), `${magger.lighting.main.brightness}%`],
                [text("usbId"), `${hex(keyboard.vendorId)}:${hex(keyboard.productId)}`],
              ]} />
              {magger.macLayer ? <p className="setting-note setting-note-warning">{text("macNote")}</p> : null}
            </>
          ) : <p className="setting-note">{text("reading")}</p>}
        </article>
      ) : null}
      {tab === "performance" && magger ? (
        <>
          <article className="setting-card keyboard-workspace-card">
            <div className="setting-heading"><div><h2>{text("settings")}</h2></div></div>
            <Facts rows={[
              [text("winLock"), flag(magger.performance.lockWin)],
              [text("altTabLock"), flag(magger.performance.lockAltTab)],
              [text("altF4Lock"), flag(magger.performance.lockAltF4)],
              [text("tachyon"), flag(magger.performance.tachyonMode)],
              [text("bottomRt"), flag(magger.performance.bottomRapidTrigger)],
            ]} />
          </article>
          <article className="setting-card keyboard-workspace-card">
            <div className="setting-heading"><div><h2>{text("keys")}</h2></div></div>
            <p className="setting-note">{text("keysNote")}</p>
            <KeyDeck
              locale={locale}
              layout={magger.layout}
              label={(key) => key.label}
              sub={(key) => { const travel = travelOf(key.index); return travel ? (travel.actuation / 100).toFixed(2) : null; }}
              selected={selected}
              onToggle={(index) => setPicked((current) => (current === index ? null : index))}
              disabled={busy}
              ariaLabel={text("keys")}
            />
            {details}
            <p className="setting-note">{text("compare")}</p>
          </article>
        </>
      ) : null}
    </section>
  );
}
