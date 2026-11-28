import { id as APP } from "./appmeta/manifest.json";
import { providers, normalize, type LiveResult, type Provider } from "./providers.ts";
import { ALL_UP, ISSUES, CHECKING, applySummary, summaryLabel, staleAt, isStale, type Current } from "./status.ts";
import { screenElements } from "./screens.ts";
import { abortActiveStream, json, setDrawWait } from "./transport.ts";
import { refreshInterval, type ProviderSettings, type RefreshSettings } from "./refresh.ts";

interface State {
  provider: Provider; key: string; current: Current | null;
  fails: number; due: number; liveMs: number; liveEtag?: string; options?: ProviderSettings; cfg?: string;
}
const report = (error: unknown) => console.error(`${APP}: ${String(error)}`);

function main(): void {
  let states: State[] = [];
  let demo = false;
  let emptyLabel = CHECKING;
  let selected = 0;
  let showName = false;
  let debug = false;
  let summaryIndex = 0;
  let details = false;
  let browsing = false;
  let cardIndex = 0;
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  let freshnessTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let checking: State | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let drawing = false;
  let drawDone: Promise<void> | undefined;
  let finishDraw: (() => void) | undefined;
  let dirty = false;
  let displayCleared = false;
  let previous: Record<string, string> = {};

  setDrawWait(() => drawDone);

  const labelAt = (state: State | undefined) =>
    state ? summaryLabel(state.current) : emptyLabel;

  function attentionAt(confirmed = false): State[] {
    const out: State[] = [];
    for (let i = 0; i < states.length; i++) {
      const s = states[i];
      const lbl = labelAt(s);
      if (confirmed ? lbl === ISSUES : lbl !== ALL_UP) out.push(s);
    }
    return out;
  }

  function visibleAt(att?: State[]): State | undefined {
    if (details) return states[selected];
    const items = att ?? attentionAt();
    if (items.length) return items[summaryIndex % items.length];
    let oldest = states[0];
    for (let i = 1; i < states.length; i++) {
      if (states[i].current!.checkedAt < oldest.current!.checkedAt) oldest = states[i];
    }
    return oldest;
  }

  function cardCountAt(): number {
    const state = states[selected];
    const status = labelAt(state);
    return state?.current && (demo || status === ALL_UP || status === ISSUES) ? state.current.affected.length : 0;
  }

  /** Schedule one wakeup for the next visual change: a card's minute flip or a stale transition. */
  function scheduleFreshness(now: number): void {
    if (freshnessTimer !== undefined) { clearTimeout(freshnessTimer); freshnessTimer = undefined; }
    if (stopped || !states.length || demo) return;
    let nextAt = Infinity;
    for (let i = 0; i < states.length; i++) {
      const s = states[i];
      if (s.current) {
        const at = staleAt(s.current, s.liveMs);
        if (at > now && at < nextAt) nextAt = at;
      }
    }
    if (details) {
      const s = states[selected];
      const status = labelAt(s);
      const svc = s?.current && (status === ALL_UP || status === ISSUES) ? s.current.affected[cardIndex] : undefined;
      if (svc && svc.endedAt === undefined) {
        const elapsed = Math.max(0, now - svc.startedAt);
        const flipAt = svc.startedAt + (Math.floor(elapsed / 60_000) + 1) * 60_000;
        if (flipAt < nextAt) nextAt = Math.max(now + 1000, flipAt);
      }
    }
    // Each callback forgets its own handle first: clearing a fired timer logs a firmware error.
    if (nextAt !== Infinity) freshnessTimer = setTimeout(() => { freshnessTimer = undefined; void draw(); }, Math.max(1000, nextAt - now));
  }

  async function draw(): Promise<void> {
    if (stopped) return;
    if (drawing) { dirty = true; return; }
    drawing = true;
    drawDone = new Promise(resolve => { finishDraw = resolve; });
    try {
      do {
        dirty = false;
        try {
          if (displayCleared) { previous = {}; displayCleared = false; }
          const now = Date.now();
          if (demo && states[0]?.current) states[0].current.checkedAt = now;
          const att = details ? undefined : attentionAt();
          const state = visibleAt(att);
          const stateLabel = labelAt(state);
          let page = "";
          if (!details && stateLabel === ISSUES && att) {
            let confirmedCount = 0;
            let confirmedPos = 0;
            for (let i = 0; i < att.length; i++) {
              if (labelAt(att[i]) === ISSUES) {
                confirmedCount++;
                if (att[i] === state) confirmedPos = confirmedCount;
              }
            }
            page = `${confirmedPos}/${confirmedCount}`;
          }
          const count = details ? (state?.current && (demo || stateLabel === ALL_UP || stateLabel === ISSUES) ? state.current.affected.length : 0) : 0;
          if (!count) { cardIndex = 0; browsing = false; }
          else cardIndex = ((cardIndex % count) + count) % count;
          const refreshing = !demo && (details
            ? !!state && (state === checking || !state.due)
            : !!checking || states.some(s => !s.due));
          const elements = screenElements(
            state?.provider, state?.current ?? null, details, stateLabel, now,
            demo, cardIndex, browsing, states.length, showName,
            refreshing,
            page,
            debug,
            !demo && !!state && isStale(state.current, now, state.liveMs),
          );
          const next: Record<string, string> = {};
          const changedJson: string[] = [];
          for (let i = 0; i < elements.length; i++) {
            const element = elements[i];
            const serialized = JSON.stringify(element);
            next[element.id] = serialized;
            if (previous[element.id] !== serialized) changedJson.push(serialized);
          }
          if (changedJson.length) {
            const response = await fetch("http://localhost/api/display/draw", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: `{"application_name":${JSON.stringify(APP)},"priority":50,"elements":[${changedJson.join(",")}]}`,
            });
            await response.text();
            if (!response.ok) throw new Error("Display HTTP " + response.status);
          }
          previous = next;
        } catch (error) { report(error); }
      } while (dirty && !stopped);
    } finally {
      drawing = false;
      const done = finishDraw;
      finishDraw = undefined;
      drawDone = undefined;
      done?.();
      if (cardTimer !== undefined) { clearTimeout(cardTimer); cardTimer = undefined; }
      const now = Date.now();
      if (!stopped && (details ? !browsing && cardCountAt() > 1 : attentionAt().length > 1)) {
        cardTimer = setTimeout(() => { cardTimer = undefined; if (details) cardIndex++; else summaryIndex++; void draw(); }, 4000);
      }
      scheduleFreshness(now);
    }
  }

  function save(state: State): void {
    localStorage.setItem(state.key, JSON.stringify({ current: state.current, ...(state.cfg ? { cfg: state.cfg } : {}) }));
  }

  /** One worker. Navigation only reads state. */
  async function poll(force = false): Promise<void> {
    if (demo || stopped) return;
    if (force) (details ? [states[selected]] : states).forEach(state => { if (state !== checking) state.due = 0; });
    if (checking) { void draw(); return; }
    if (pollTimer !== undefined) { clearTimeout(pollTimer); pollTimer = undefined; }
    try {
      while (!stopped) {
        const now = Date.now();
        const state = details && states[selected].due <= now ? states[selected] : states.find(s => s.due <= now);
        if (!state) break;
        checking = state;
        void draw();
        const provider = state.provider;
        try {
          const data: LiveResult = await provider.read(provider.base, now, () => stopped, state.current ? state.liveEtag : undefined, state.options);
          if (stopped) break;
          const checkedAt = Date.now();
          state.current = data.unchanged && state.current
            ? { ...state.current, checkedAt }
            : applySummary(normalize(provider, data.summary!), checkedAt);
          state.fails = 0;
          state.liveEtag = data.etag;
          save(state);
        } catch (error) {
          if (stopped) break;
          state.fails++;
          report(provider.name + ": " + String(error));
        }
        state.due = Date.now() + (state.fails ? Math.min(30_000 * 2 ** (state.fails - 1), 30 * 60_000) : state.liveMs);
      }
    } finally {
      checking = undefined;
    }
    void draw();
    if (!stopped) {
      let next = Infinity;
      for (let i = 0; i < states.length; i++) if (states[i].due < next) next = states[i].due;
      pollTimer = setTimeout(() => { pollTimer = undefined; void poll().catch(report); }, Math.max(0, next - Date.now()));
    }
  }

  const unbind = listen("input", event => {
    if (stopped || (!states.length && event.key !== "back")) return;
    if (event.key === "encoder") {
      if (browsing && cardCountAt()) { cardIndex += event.delta; void draw(); }
      else if (details) {
        const next = (selected + event.delta + states.length) % states.length;
        if (next !== selected) cardIndex = 0;
        selected = next;
        void draw();
      } else if (attentionAt(true).length) {
        const items = attentionAt();
        for (let left = items.length; left--;) {
          summaryIndex = (summaryIndex + event.delta + items.length) % items.length;
          if (labelAt(items[summaryIndex]) === ISSUES) break;
        }
        void draw();
      }
      return;
    }
    if (event.action !== "short" && !(event.key === "ok" && event.action === "long" && details)) return;
    if (event.key === "start") {
      if (!details) {
        const att = attentionAt();
        if (att.length) selected = states.indexOf(visibleAt(att)!);
      }
      details = !details; browsing = false; void draw();
    }
    if (event.key === "ok") {
      if (details && event.action === "short") { browsing = !browsing && cardCountAt() > 0; void draw(); }
      else void poll(true).catch(report);
    }
    if (event.key === "back") {
      // Firmware clears its canvas on short Back, including unchanged widgets.
      displayCleared = true;
      if (browsing) { browsing = false; void draw(); return; }
      if (details) { details = false; void draw(); return; }
      stopped = true;
      setDrawWait(undefined);
      abortActiveStream();
      if (freshnessTimer !== undefined) { clearTimeout(freshnessTimer); freshnessTimer = undefined; }
      if (pollTimer !== undefined) { clearTimeout(pollTimer); pollTimer = undefined; }
      if (cardTimer !== undefined) { clearTimeout(cardTimer); cardTimer = undefined; }
      setTimeout(unbind, 0);
    }
  });
  void draw().then(async () => {
    let settings: RefreshSettings = {};
    try {
      settings = (await json("http://localhost/api/apps/settings?app_id=" + APP, 4096, () => stopped)).values;
    } catch (error) { if (!stopped) report(error); }
    showName = settings.provider_display === "name";
    debug = settings.debug === true;
    if (stopped) return;
    const replay = localStorage.getItem("demo-v1");
    let sample: { provider: string; at: number; summary: NonNullable<LiveResult["summary"]> } | null = null;
    if (replay) {
      localStorage.removeItem("demo-v1");
      try {
        const parsed = JSON.parse(replay) as { provider?: unknown; at?: unknown; summary?: unknown };
        if (typeof parsed?.provider === "string" && typeof parsed.at === "number" && parsed.summary && providers.some(p => p.id === parsed.provider)) {
          sample = parsed as { provider: string; at: number; summary: NonNullable<LiveResult["summary"]> };
        } else {
          report(new Error("Invalid demo replay"));
        }
      } catch (error) { report(error); }
    }
    const loadNow = Date.now();
    const loadState = (provider: Provider): State => {
      const key = provider.id + "-status-v1";
      const options = settings.providers?.[provider.id];
      const cfg = provider.id === "aws" && options?.ignore_middle_east !== false ? "no-me" : undefined;
      let raw: { current?: Current; cfg?: string } | null = null;
      try { raw = JSON.parse(localStorage.getItem(key) ?? "null"); }
      catch (error) { report(error); }
      // A changed AWS filter makes the saved status stale; check again instead of showing it.
      if (raw && raw.cfg !== cfg) raw = null;
      const current = raw?.current ?? null;
      const liveMs = refreshInterval(settings, provider.id);
      return { provider, key, current, fails: 0, liveMs, options, cfg,
        due: current ? Math.min(current.checkedAt + liveMs, loadNow + liveMs) : 0 };
    };
    if (sample) {
      try {
        const provider = providers.find(p => p.id === sample!.provider)!;
        const state = loadState(provider);
        state.current = applySummary(normalize(provider, sample.summary), sample.at, true);
        states = [state];
        demo = true;
      } catch (error) { report(error); }
    }
    if (!demo) {
      states = providers.filter(provider => settings.providers?.[provider.id]?.enabled !== false).map(loadState);
    }
    details = demo;
    emptyLabel = "OFF";
    void draw();
    if (states.length) await poll();
  }).catch(report);
}

main();
