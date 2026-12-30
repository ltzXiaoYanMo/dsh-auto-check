import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../client.js", import.meta.url), "utf8");

class SettingsFormModel {
  constructor() {}
  actions() {
    return { edit() {}, save() {}, discard() {} };
  }
  bind() {
    return {
      getSnapshot() { return {}; },
      subscribe() { return () => {}; },
    };
  }
  shell() { return {}; }
  field() { return { text: "" }; }
  publish() {}
  dispose() {}
}

function loadClient() {
  let registration;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(value) { registration = value; },
      },
    },
    document: {
      querySelector() { return null; },
      createElement() { return { dataset: {}, textContent: "" }; },
      head: { appendChild() {} },
    },
  };
  vm.runInNewContext(source, sandbox, { filename: "client.js" });
  assert.ok(registration);
  assert.equal(registration.id, "dsh-auto-check");
  const localRequire = (id) => {
    if (id === "react") return { useRef: () => ({}), useEffect() {} };
    if (id === "react/jsx-runtime") return { jsx() {}, jsxs() {} };
    if (id === "@deepseek-ai/dsh-client-ui-primitives") {
      return {
        SettingsForm() {},
        SettingsFormModel,
        settingsNumberField(name) { return { name }; },
        settingsTextField(name) { return { name }; },
      };
    }
    throw new Error("unexpected require: " + id);
  };
  return registration.factory(localRequire);
}

function makeContext(services = {}) {
  const injected = [];
  let slotRegistration;
  const ctx = {
    locale: {
      bind: () => (key) => key,
      register: () => () => {},
    },
    configForms: {
      get: () => ({}),
      whileServed: (names, callback) => callback(new Set(names)),
    },
    slots: {
      inject: (owner, callback) => callback(),
      register: (options, component) => {
        slotRegistration = options;
        return () => {};
      },
    },
    // Mimic Cordis: ctx.remote has no namespace properties unless declared in
    // inject, while ctx.get() resolves any active service without an inject.
    remote: { $on: () => () => {} },
    get: (name) => services[name],
    effect: (callback) => callback(),
    inject: (deps, callback) => {
      injected.push(deps);
      return {};
    },
  };
  return { ctx, getSlot: () => slotRegistration, injected };
}

test("client does not require a DSH 0.3-only remote namespace to activate", () => {
  const plugin = loadClient();
  assert.deepEqual(Array.from(plugin.inject), ["slots", "locale", "remote", "configForms"]);
  const { ctx, getSlot, injected } = makeContext({});
  plugin.apply(ctx);
  assert.ok(getSlot());
  assert.deepEqual(injected.map((deps) => Array.from(deps)), [["remote.models"], ["remote.session"]]);
});

test("model catalog falls back to DSH 0.2 remote.session.modelCatalog", async () => {
  let calls = 0;
  const services = {
    "remote.session": {
      async modelCatalog() {
        calls += 1;
        return {
          ok: true,
          value: {
            groups: [{ id: "provider", name: "Provider", models: [{ id: "m", name: "M" }] }],
            failures: [],
          },
        };
      },
    },
  };
  const plugin = loadClient();
  const { ctx, getSlot } = makeContext(services);
  plugin.apply(ctx);
  const props = getSlot().inject();
  await props.refreshCatalog();
  assert.equal(calls, 1);
});

test("model catalog prefers DSH 0.3 remote.models.catalog when available", async () => {
  let modernCalls = 0;
  let legacyCalls = 0;
  const services = {
    "remote.models": {
      async catalog() {
        modernCalls += 1;
        return { ok: true, value: { groups: [], failures: [] } };
      },
    },
    "remote.session": {
      async modelCatalog() {
        legacyCalls += 1;
        return { ok: true, value: { groups: [], failures: [] } };
      },
    },
  };
  const plugin = loadClient();
  const { ctx, getSlot } = makeContext(services);
  plugin.apply(ctx);
  await getSlot().inject().retryCatalog();
  assert.equal(modernCalls, 1);
  assert.equal(legacyCalls, 0);
});
