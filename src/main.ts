import { id as APP } from "./appmeta/manifest.json";
import { providers, normalize, type Provider } from "./providers.ts";
import { ALL_UP, ISSUES, CHECKING, OFFLINE, applySummary, mergeHistory, summaryLabel, type Current, type History, type Summary } from "./status.ts";
import { screenElements } from "./screens.ts";
import { json } from "./transport.ts";
import { refreshInterval, type RefreshSettings } from "./refresh.ts";

interface State {
  provider: Provider; key: string; current: Current | null; history: History | null;
  fails: number; due: number; historyAt: number; historyDue: number;
  liveMs: number; historyMs: number;
}
const report = (error: unknown) => console.error(`${APP}: ${String(error)}`);

function main(): void {
  let states: State[] = [];
  let demo = false;
  let emptyLabel = CHECKING;
  let selected = 0;
  let showName = false;
  let summaryIndex = 0;
  let details = false;
  let browsing = false;
  let cardIndex = 0;
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let checking: State | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let drawing = false;
  let dirty = false;
  let displayCleared = false;
  let previous: Record<string, string> = {};

  const label = (state?: State) => state ? state.fails ? OFFLINE : summaryLabel(state.current, Date.now(), state.liveMs) : emptyLabel;
  const attention = (confirmed = false) => states.filter(state => confirmed ? label(state) === ISSUES : label(state) !== ALL_UP);

  function visible(): State | undefined {
    const issues = attention();
    return details ? states[selected] : issues[summaryIndex % issues.length] ?? states.reduce((a, b) => a.current!.checkedAt < b.current!.checkedAt ? a : b, states[0]);
  }

  function cardCount(): number {
    const state = states[selected];
    const status = label(state);
    return state?.current && (demo || status === ALL_UP || status === ISSUES) ? state.current.affected.length : 0;
  }

  async function draw(): Promise<void> {
    if (stopped) return;
    if (drawing) { dirty = true; return; }
    drawing = true;
    try {
      do {
        dirty = false;
        if (displayCleared) { previous = {}; displayCleared = false; }
        const now = Date.now();
        const state = visible();
        const issues = attention(true);
        if (demo && state?.current) state.current.checkedAt = now;
        const count = cardCount();
        if (!count) { cardIndex = 0; browsing = false; }
        else cardIndex = ((cardIndex % count) + count) % count;
        const elements = screenElements(state?.provider, state?.current ?? null, state?.history ?? null, details, label(state), now, demo, cardIndex, browsing, states.length, showName, !demo && !!state && (state === checking || !state.due || !state.fails && !state.historyDue), `${issues.indexOf(state!) + 1}/${issues.length}`);
        const next: Record<string, string> = {};
        const changed = elements.filter(element => {
          next[element.id] = JSON.stringify(element);
          return previous[element.id] !== next[element.id];
        });
        if (changed.length) {
          const response = await fetch("http://localhost/api/display/draw", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ application_name: APP, priority: 50, elements: changed }),
          });
          await response.text();
          if (!response.ok) throw new Error("Display HTTP " + response.status);
        }
        previous = next;
      } while (dirty && !stopped);
    } catch (error) { report(error); }
    finally {
      drawing = false;
      if (cardTimer !== undefined) clearTimeout(cardTimer);
      if (!stopped && (details ? !browsing && cardCount() > 1 : attention().length > 1)) {
        cardTimer = setTimeout(() => { if (details) cardIndex++; else summaryIndex++; void draw(); }, 4000);
      }
    }
  }

  function save(state: State): void {
    localStorage.setItem(state.key, JSON.stringify({ ...state.history, current: state.current, historyAt: state.historyAt }));
  }

  /** One worker. Navigation only reads state; current status always precedes history. */
  async function poll(force = false): Promise<void> {
    if (demo || stopped) return;
    if (force) (details ? [states[selected]] : states).forEach(state => {
      if (state === checking) return;
      state.due = 0;
      if (details && state.provider.history) state.historyDue = 0;
    });
    if (checking) { void draw(); return; }
    if (pollTimer !== undefined) clearTimeout(pollTimer);
    while (!stopped) {
      const now = Date.now();
      const live = details && states[selected].due <= now ? states[selected] : states.find(s => s.due <= now);
      const state = live ?? states.find(s => !s.fails && s.historyDue <= now);
      if (!state) break;
      checking = state;
      void draw();
      const provider = state.provider;
      if (!live) state.historyDue = now + state.historyMs;
      try {
        const data: { summary?: Summary; history?: History } = live
          ? await provider.read(provider.base, now, () => stopped)
          : { history: await provider.history!(provider.base, now, () => stopped, state.history) };
        if (stopped) break;
        const checkedAt = Date.now();
        if (live) {
          Object.assign(state, applySummary(normalize(provider, data.summary!), state.history, checkedAt));
          state.fails = 0;
        }
        if (data.history) {
          state.history = mergeHistory(state.history, data.history, checkedAt);
          state.historyAt = checkedAt;
        }
        save(state);
      } catch (error) {
        if (stopped) break;
        if (live) state.fails++;
        report(provider.name + ": " + String(error));
      }
      if (live) state.due = Date.now() + (state.fails ? Math.min(30_000 * 2 ** (state.fails - 1), 30 * 60_000) : state.liveMs);
    }
    checking = undefined;
    void draw();
    if (!stopped) {
      const next = Math.min(...states.map(s => Math.min(s.due, s.fails ? Infinity : s.historyDue)));
      pollTimer = setTimeout(() => { void poll().catch(report); }, Math.max(0, next - Date.now()));
    }
  }

  const freshnessTimer = setInterval(() => { void draw(); }, 60_000);
  const unbind = listen("input", event => {
    if (stopped || (!states.length && event.key !== "back")) return;
    if (event.key === "encoder") {
      if (browsing && cardCount()) { cardIndex += event.delta; void draw(); }
      else if (details) {
        const next = (selected + event.delta + states.length) % states.length;
        if (next !== selected) cardIndex = 0;
        selected = next;
        void draw();
      } else if (attention(true).length) {
        const items = attention();
        for (let left = items.length; left--;) {
          summaryIndex = (summaryIndex + event.delta + items.length) % items.length;
          if (label(items[summaryIndex]) === ISSUES) break;
        }
        void draw();
      }
      return;
    }
    if (event.action !== "short" && !(event.key === "ok" && event.action === "long" && details)) return;
    if (event.key === "start") { if (!details && attention().length) selected = states.indexOf(visible()!); details = !details; browsing = false; void draw(); }
    if (event.key === "ok") {
      if (details && event.action === "short") { browsing = !browsing && cardCount() > 0; void draw(); }
      else void poll(true).catch(report);
    }
    if (event.key === "back") {
      // Firmware clears its canvas on short Back, including unchanged widgets.
      displayCleared = true;
      if (browsing) { browsing = false; void draw(); return; }
      if (details) { details = false; void draw(); return; }
      stopped = true;
      clearInterval(freshnessTimer);
      if (pollTimer !== undefined) clearTimeout(pollTimer);
      if (cardTimer !== undefined) clearTimeout(cardTimer);
      setTimeout(unbind, 0);
    }
  });
  void draw().then(async () => {
    let settings: RefreshSettings = {};
    try {
      settings = (await json("http://localhost/api/apps/settings?app_id=" + APP, 1024, () => stopped)).values;
    } catch (error) { if (!stopped) report(error); }
    showName = settings.provider_display === "name";
    if (stopped) return;
    const replay = localStorage.getItem("demo-v1");
    states = providers.filter(provider => replay || settings.providers?.[provider.id]?.enabled !== false).map(provider => {
      const key = (provider.id === "github" ? "" : provider.id + "-") + "history-v1";
      let history: (History & { current?: Current; historyAt?: number }) | null = null;
      try { history = JSON.parse(localStorage.getItem(key) ?? "null"); }
      catch (error) { report(error); }
      const current = history?.current ?? null;
      const historyAt = history?.historyAt ?? 0;
      const liveMs = refreshInterval(settings, provider.id, "live");
      const historyMs = refreshInterval(settings, provider.id, "history");
      return { provider, key, current, history, historyAt, fails: 0,
        liveMs, historyMs, due: current ? current.checkedAt + liveMs : 0,
        historyDue: provider.history ? historyAt + historyMs : Infinity };
    });
    if (replay) {
      localStorage.removeItem("demo-v1");
      try {
        const sample = JSON.parse(replay) as { provider: string; at: number; summary: Summary };
        const state = states.find(s => s.provider.id === sample.provider)!;
        state.current = applySummary(normalize(state.provider, sample.summary), state.history, sample.at, true).current;
        states = [state];
        demo = true;
      } catch (error) { report(error); }
    }
    details = demo;
    emptyLabel = "OFF";
    void draw();
    if (states.length) await poll();
    else clearInterval(freshnessTimer);
  }).catch(report);
}

main();
