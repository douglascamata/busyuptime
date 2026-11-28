import { screenElements } from "../src/screens.ts";
import type { History } from "../src/status.ts";

const APP = "io.github.douglascamata.uptime.design-demo";
export interface DemoSeed {
  at: number;
  providers: { id: string; name: string; history: History }[];
}

/** Healthy layout preview. Saved history is real; live health and refresh are simulated. */
export function demoFrame(seed: DemoSeed, selected: number, refreshing: boolean, auto: boolean) {
  const provider = seed.providers[selected];
  const frame = screenElements(provider, { level: 0, incidents: 0, checkedAt: seed.at, affected: [] }, provider.history, true, "ALL UP", seed.at, false, 0, false, 1, false, refreshing, "", true);
  const get = (id: string) => frame.find(element => element.id === id)!;
  Object.assign(get("back-text-0"), { text: "DEMO: " + provider.name, x: 8, y: 7, font: "small" });
  Object.assign(get("back-animation-0"), { path: "animations/blank.anim", loop: false });
  Object.assign(get("back-text-1"), { text: "Wheel: provider", x: 8, y: 55, font: "small" });
  Object.assign(get("back-text-2"), { text: auto ? "OK: pause" : "OK: play", x: 8, y: 67, font: "small" });
  return frame;
}

export function startDemo(seed: DemoSeed): void {
  let selected = 0;
  let refreshing = true;
  let auto = true;
  let stopped = false;
  let drawing = false;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout>;
  let previous: Record<string, string> = {};

  async function draw() {
    if (stopped) return;
    if (drawing) { dirty = true; return; }
    drawing = true;
    try {
      do {
        dirty = false;
        const next: Record<string, string> = {};
        const elements = demoFrame(seed, selected, refreshing, auto).filter(element => {
          next[element.id] = JSON.stringify(element);
          return next[element.id] !== previous[element.id];
        });
        if (elements.length) {
          const response = await fetch("http://localhost/api/display/draw", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ application_name: APP, priority: 50, elements }),
          });
          await response.text();
          if (!response.ok) throw new Error("Display HTTP " + response.status);
        }
        previous = next;
      } while (dirty && !stopped);
    } catch (error) { console.error(APP + ": " + String(error)); }
    finally { drawing = false; }
  }

  function schedule() {
    clearTimeout(timer);
    if (refreshing || auto) timer = setTimeout(() => {
      if (refreshing) { refreshing = false; void draw(); schedule(); }
      else select(1);
    }, 2000);
  }
  function select(delta: number) {
    selected = (selected + delta + seed.providers.length) % seed.providers.length;
    refreshing = true;
    void draw();
    schedule();
  }
  const unbind = listen("input", event => {
    if (stopped) return;
    if (event.key === "encoder") { select(event.delta); return; }
    if (event.key === "ok" && event.action === "long") { refreshing = true; void draw(); schedule(); }
    if (event.action !== "short") return;
    if (event.key === "ok") { auto = !auto; void draw(); schedule(); }
    if (event.key === "back") {
      stopped = true;
      clearTimeout(timer);
      setTimeout(unbind, 0);
    }
  });
  void draw();
  schedule();
}
