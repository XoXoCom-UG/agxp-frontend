import { test } from "node:test";
import assert from "node:assert/strict";
import { TYPE_CATALOG } from "./agent-types.ts";
import { METHOD_RESEARCH, RESEARCH_AGENT_IDS, RESEARCH_LABELS, researchAgentsFor, methodsOfKind, isResearchAgentId } from "./method-sources.ts";

const catalogMethods = new Set(TYPE_CATALOG.consultant.flatMap(t => [...t.primary, ...t.secondary]));

test("every method of the catalog says what it is written from", () => {
  for (const method of catalogMethods) assert.ok(METHOD_RESEARCH[method], `missing: ${method}`);
  for (const method of Object.keys(METHOD_RESEARCH)) assert.ok(catalogMethods.has(method), `not in the catalog: ${method}`);
});

test("a method that needs research names its domain, and one that cannot use it names none", () => {
  for (const [method, r] of Object.entries(METHOD_RESEARCH)) {
    if (r.source === "research") assert.ok(r.needs.length > 0, method);
    if (r.source === "brief" || r.source === "internal" || r.source === "later") assert.equal(r.needs.length, 0, method);
    for (const id of [...r.needs, ...r.uses]) assert.ok(RESEARCH_AGENT_IDS.includes(id), `${method}: ${id}`);
  }
});

test("the research a set of methods would need, in a fixed order", () => {
  assert.deepEqual(researchAgentsFor(methodsOfKind("strategy")), ["competitors", "market", "tools"]);
  assert.deepEqual(researchAgentsFor(methodsOfKind("enterprise")), ["regulation"]);
  assert.deepEqual(researchAgentsFor(methodsOfKind("change")), []);
  assert.deepEqual(methodsOfKind("nonsense"), []);
  assert.deepEqual(researchAgentsFor(["Lexicon", "Risk Register"]), [], "uses alone needs nothing");
});

test("every research domain has a name; nothing else is one", () => {
  for (const id of RESEARCH_AGENT_IDS) assert.ok(RESEARCH_LABELS[id]);
  assert.ok(isResearchAgentId("market"));
  assert.ok(!isResearchAgentId("hacker"));
});
