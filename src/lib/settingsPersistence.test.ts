import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "./store";
import { SEED } from "./seed";
import { applyWorkspaceSnapshot, startSettingsAutosave } from "./client/settingsPersistence";
import { refreshWorkspace } from "./commandClient";

const initial = useStore.getState();
let stop: (() => void) | undefined;
let businessCounter = 0;
beforeEach(() => {
  useStore.setState(initial, true);
  vi.useFakeTimers();
  vi.stubGlobal("document", { cookie: "finos_csrf=test-token" });
});
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });

function loadWorkspace() {
  const payload = { ...SEED, business: { ...SEED.business, id: `test-${++businessCounter}` }, locations: [], appState: { settings: { language: "en" as const } } };
  applyWorkspaceSnapshot(payload);
  return payload;
}

describe("workspace settings drafts", () => {
  it("does not resend an unchanged business profile for a preference save", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: { saved: true } }));
    vi.stubGlobal("fetch", fetch);
    const snapshot = loadWorkspace();
    applyWorkspaceSnapshot({ ...snapshot, business: { ...snapshot.business, placeOfSupply: "" } });
    stop = startSettingsAutosave(vi.fn()).stop;
    useStore.getState().updateSettings({ language: "hi" });
    await vi.advanceTimersByTimeAsync(400);
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.settings.language).toBe("hi");
    expect(payload).not.toHaveProperty("business");
  });

  it("sends only edited profile fields instead of overwriting a stale full profile", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: { saved: true } }));
    vi.stubGlobal("fetch", fetch);
    loadWorkspace();
    stop = startSettingsAutosave(vi.fn()).stop;
    useStore.getState().updateBusiness({ name: "Changed name" });
    await vi.advanceTimersByTimeAsync(400);
    expect(JSON.parse(fetch.mock.calls[0][1].body).business).toEqual({ name: "Changed name" });
  });

  it("resets omitted workspace settings instead of retaining another workspace's values", () => {
    useStore.getState().updatePartner({ code: "OLD-WORKSPACE" });
    useStore.getState().updateSettings({ language: "hi" });
    useStore.getState().updateInvoiceTemplate({ defaultPaymentTermsDays: 99 });
    useStore.getState().replaceState({ ...SEED, locations: [], appState: {} });
    const defaults = useStore.getInitialState();
    expect(useStore.getState().partner).toEqual(defaults.partner);
    expect(useStore.getState().settings).toEqual(defaults.settings);
    expect(useStore.getState().invoiceTemplate).toEqual(defaults.invoiceTemplate);
  });

  it("passes a confirmed settings version to its caller", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: { saved: true }, meta: { version: "42" } })));
    loadWorkspace();
    const onVersion = vi.fn();
    stop = startSettingsAutosave(vi.fn(), onVersion).stop;
    useStore.getState().updateSettings({ language: "hi" });
    await vi.advanceTimersByTimeAsync(400);
    expect(onVersion).toHaveBeenCalledWith("42");
  });

  it("keeps settings saved after a workspace refresh started", async () => {
    let completeRead!: (response: Response) => void;
    const fetch = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>(resolve => { completeRead = resolve; }))
      .mockResolvedValue(Response.json({ data: { saved: true } }));
    vi.stubGlobal("fetch", fetch);
    const snapshot = loadWorkspace();
    stop = startSettingsAutosave(vi.fn()).stop;
    const refreshing = refreshWorkspace();
    useStore.getState().updateSettings({ language: "hi" });
    await vi.advanceTimersByTimeAsync(400);
    expect(fetch).toHaveBeenCalledTimes(2);
    completeRead(Response.json({ data: snapshot, meta: { version: "1" } }));
    await refreshing;
    expect(useStore.getState().settings.language).toBe("hi");
    await vi.advanceTimersByTimeAsync(400);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("can refresh financial records without replacing unsaved settings", () => {
    useStore.getState().updateBusiness({ name: "Unsaved name" });
    useStore.getState().updateSettings({ language: "hi" });
    useStore.getState().replaceState({ ...SEED, locations: [], appState: { settings: { language: "en" } } }, { preserveLocalSettings: true });
    expect(useStore.getState().business.name).toBe("Unsaved name");
    expect(useStore.getState().settings.language).toBe("hi");
    expect(useStore.getState().accounts).toEqual(SEED.accounts);
  });

  it("does not echo server hydration back as a settings write", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const snapshot = loadWorkspace();
    stop = startSettingsAutosave(vi.fn()).stop;
    applyWorkspaceSnapshot({ ...snapshot, business: { ...snapshot.business, name: "Server update" } });
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves and saves a local settings draft across a command refresh", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: { saved: true } }));
    vi.stubGlobal("fetch", fetch);
    const snapshot = loadWorkspace();
    stop = startSettingsAutosave(vi.fn()).stop;
    useStore.getState().updateSettings({ language: "hi" });
    applyWorkspaceSnapshot(snapshot);
    expect(useStore.getState().settings.language).toBe("hi");
    await vi.advanceTimersByTimeAsync(400);
    expect(JSON.parse(fetch.mock.calls[0][1].body).settings.language).toBe("hi");
  });

  it("serializes settings writes so an old request cannot commit after the latest edit", async () => {
    let completeFirst!: (response: Response) => void;
    const fetch = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>(resolve => { completeFirst = resolve; }))
      .mockResolvedValue(Response.json({ data: { saved: true } }));
    vi.stubGlobal("fetch", fetch);
    loadWorkspace();
    stop = startSettingsAutosave(vi.fn()).stop;
    useStore.getState().updateSettings({ language: "hi" });
    await vi.advanceTimersByTimeAsync(400);
    useStore.getState().updateSettings({ language: "mr" });
    await vi.advanceTimersByTimeAsync(400);
    expect(fetch).toHaveBeenCalledTimes(1);
    completeFirst(Response.json({ data: { saved: true } }));
    await vi.advanceTimersByTimeAsync(400);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1][1].body).settings.language).toBe("mr");
  });

  it("keeps a rejected draft and surfaces the server's validation message for retry", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { message: "Invalid fiscal month" } }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ data: { saved: true } }));
    vi.stubGlobal("fetch", fetch);
    loadWorkspace();
    const onError = vi.fn();
    const autosave = startSettingsAutosave(onError);
    stop = autosave.stop;
    useStore.getState().updateSettings({ language: "hi" });
    await vi.advanceTimersByTimeAsync(400);
    expect(onError).toHaveBeenLastCalledWith("Invalid fiscal month");
    expect(useStore.getState().settings.language).toBe("hi");
    autosave.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenLastCalledWith("");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
