import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { TYPE_CATALOG } from "./agent-types.ts";
import { CONSULTANT_DELIVERABLES } from "./deliverables.ts";
import { METHOD_RESEARCH } from "./method-sources.ts";
import { GOALS, INPUTS, METHOD_META, SITUATIONS, STAGES } from "./method-metadata.ts";
import {
  ALL_METHODS, EXPERTISE_PROFILES, METHOD_REGISTRY, METHOD_SOURCES,
  ALWAYS_INCLUDED, methodEntries, methodEntry, methodId, methodsForProject, methodPrompt, methodsInCategory, methodsOfProfile,
} from "./method-registry.ts";

const methods = Object.values(METHOD_REGISTRY);
const catalogMethods = [...new Set(TYPE_CATALOG.consultant.flatMap(t => [...t.primary, ...t.secondary]))];
/** The three every document opens with: they fit any project and serve no goal of their own. */
const SHARED = ["Knowledge Check", "Lexicon", "At a Glance"];

test("every catalog method is in the registry, and nothing else", () => {
  assert.deepEqual([...ALL_METHODS].sort(), [...catalogMethods].sort());
  assert.deepEqual(Object.keys(METHOD_META).sort(), [...catalogMethods].sort());
});

test("the categories are 10 / 12 / 41 / 18 / 5 (Knowledge Check is C, not E)", () => {
  const count = (c: "A" | "B" | "C" | "D" | "E") => methodsInCategory(c).length;
  assert.deepEqual([count("A"), count("B"), count("C"), count("D"), count("E")], [10, 12, 41, 18, 5]);
  assert.equal(METHOD_REGISTRY["Knowledge Check"].category, "C");
  const exec = { A: "research", B: "reasoning", C: "reasoning", D: "internal-data", E: "monitoring" };
  for (const m of methods) assert.equal(m.executionType, exec[m.category], m.name);
});

test("ids are unique slugs of the names, and a method is found by either", () => {
  const ids = methods.map(m => m.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const m of methods) {
    assert.match(m.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.equal(methodEntry(m.id), m);
    assert.equal(methodEntry(m.name), m);
  }
  assert.equal(methodId("Build / Buy / Partner Matrix"), "build-buy-partner-matrix");
});

test("every description is the one the migrations wrote into `methods`", () => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const fromSql: Record<string, string> = {};
  for (const f of readdirSync(dir).sort()) {
    const sql = readFileSync(new URL(f, dir), "utf8");
    for (const m of sql.matchAll(/\(\s*'((?:[^']|'')+)'\s*,\s*(?:true|false)\s*,\s*'((?:[^']|'')+)'\s*\)/g)) {
      fromSql[m[1].replace(/''/g, "'")] = m[2].replace(/''/g, "'");
    }
  }
  for (const m of methods) assert.equal(m.description, fromSql[m.name], m.name);
});

test("every station and section a method names exists in its home document", () => {
  for (const [name, src] of Object.entries(METHOD_SOURCES)) {
    assert.ok(CONSULTANT_DELIVERABLES[src.home], `${name}: unknown home ${src.home}`);
    const m = METHOD_REGISTRY[name];
    assert.equal(m.stations.length, src.stations.length, `${name}: a station is missing from ${src.home}`);
    assert.equal(m.sections.length, src.sections.length, `${name}: a section is missing from ${src.home}`);
    assert.ok(m.sections.length > 0, `${name}: writes nothing into the document`);
    assert.ok(m.output.blocks.length + m.output.columns.length > 0, `${name}: no block and no table read from its section`);
  }
});

test("no section is claimed by two methods", () => {
  const seen = new Map<string, string>();
  for (const m of methods) {
    for (const s of m.sections) {
      const key = `${m.home}:${s.title}`;
      assert.ok(!seen.has(key), `${s.title} claimed by ${seen.get(key)} and ${m.name}`);
      seen.set(key, m.name);
    }
  }
});

test("expertise areas are the types that have the method; the home is one of them", () => {
  assert.equal(EXPERTISE_PROFILES.length, 11);
  for (const m of methods) {
    assert.ok(m.expertiseAreas.length > 0, m.name);
    assert.ok(m.expertiseAreas.includes(m.home), `${m.name}: home ${m.home} is not among ${m.expertiseAreas.join(", ")}`);
  }
  // One method, several profiles, one implementation.
  assert.ok(METHOD_REGISTRY["Risk Register"].expertiseAreas.length > 5);
  for (const p of EXPERTISE_PROFILES) {
    assert.deepEqual(methodsOfProfile(p.id).map(m => m.name), p.methods, p.id);
    for (const name of p.methods) assert.ok(METHOD_REGISTRY[name].expertiseAreas.includes(p.id));
  }
  assert.deepEqual(methodsOfProfile("unknown"), []);
});

test("situations, goals, stages and inputs use the vocabularies, and every method has them", () => {
  for (const m of methods) {
    for (const s of m.applicableSituations) assert.ok(s in SITUATIONS, `${m.name}: situation ${s}`);
    for (const g of m.supportedGoals) assert.ok(g in GOALS, `${m.name}: goal ${g}`);
    for (const s of m.projectStages) assert.ok(s in STAGES, `${m.name}: stage ${s}`);
    for (const i of [...m.requiredInputs, ...m.optionalInputs]) assert.ok(i in INPUTS, `${m.name}: input ${i}`);
    assert.ok(m.applicableSituations.length > 0, `${m.name}: no situation`);
    assert.ok(m.projectStages.length > 0, `${m.name}: no stage`);
    assert.ok(!m.requiredInputs.some(i => m.optionalInputs.includes(i)), `${m.name}: an input is both required and optional`);
    if (!SHARED.includes(m.name)) {
      assert.ok(m.supportedGoals.length > 0, `${m.name}: no goal`);
      assert.ok(m.requiredInputs.length > 0, `${m.name}: needs nothing`);
    }
  }
});

test("research methods ask the web, reuse methods only through questions, and only for what inputs can fill", () => {
  const ids = new Set<string>();
  for (const m of methods) {
    assert.equal(m.researchDependencies, METHOD_RESEARCH[m.name].needs, m.name);
    assert.equal(m.optionalResearch, METHOD_RESEARCH[m.name].uses, m.name);
    // C, D and E never search; B may, through questions of its own or reused by id (SWOT).
    if (m.category !== "A" && m.category !== "B") { assert.deepEqual(m.researchQuestions, [], m.name); continue; }
    if (m.category === "A") assert.ok(m.researchQuestions.length > 0, `${m.name}: a research method with no question`);
    for (const rq of m.researchQuestions) {
      assert.ok(m.researchDependencies.includes(rq.agent), `${m.name}: asks ${rq.agent}, which it does not depend on`);
      assert.match(rq.id, /^[a-z0-9-]+\.[a-z0-9-]+$/, `${m.name}: question without a stable id`);
      assert.ok(rq.answer.length > 10, `${m.name}: the question says nothing about its answer`);
      assert.ok(rq.sourceTypes.length > 0, `${rq.id}: no preferred source`);
      // A question's placeholders are its OWN method's inputs; a reused one was checked with its method.
      if (!rq.id.startsWith(`${m.id}.`)) continue;
      ids.add(rq.id);
      for (const [, ph] of rq.question.matchAll(/\{([a-z-]+)\}/g)) {
        assert.ok(m.requiredInputs.includes(ph as never) || m.optionalInputs.includes(ph as never), `${m.name}: {${ph}} is not an input`);
      }
      assert.deepEqual(rq.inputs, [...new Set([...rq.question.matchAll(/\{([a-z-]+)\}/g)].map(x => x[1]))]);
    }
  }
  // Every question is asked under one id, and a dependency names a real question.
  for (const m of methods) for (const rq of m.researchQuestions) {
    for (const d of rq.dependsOn) assert.ok(ids.has(d), `${rq.id}: depends on unknown ${d}`);
  }
});

test("a method depends only on methods its own text names", () => {
  for (const m of methods) {
    const text = [...m.stations.map(s => s.goal), ...m.sections.map(s => s.must)].join(" ");
    for (const dep of m.methodDependencies) {
      const other = METHOD_REGISTRY[dep];
      assert.ok(other, `${m.name}: depends on unknown ${dep}`);
      assert.ok([other.name, ...other.sections.map(s => s.title)].some(k => text.includes(k)), `${m.name}: its text never names ${dep}`);
    }
  }
});

test("the trigger is the method's own 'only if', and methods without one have none", () => {
  assert.equal(METHOD_REGISTRY["Competitor Benchmark"].trigger, "der Nutzer veröffentlichen oder verkaufen will");
  assert.equal(METHOD_REGISTRY["Pain Point Heatmap"].trigger, "mehr als 4 Schmerzpunkte genannt wurden");
  assert.equal(METHOD_REGISTRY["SWOT"].trigger, null);
});

test("the output is read from the section: Competitor Benchmark's table, Scenario Planning's cards", () => {
  assert.deepEqual(METHOD_REGISTRY["Competitor Benchmark"].output.columns, [["Kriterium", "Deine Idee", "Alt 1", "Alt 2", "Alt 3"]]);
  assert.deepEqual(METHOD_REGISTRY["Scenario Planning"].output.blocks, ["agxp-cards"]);
});

test("methodPrompt carries the method's own words, unchanged", () => {
  const m = METHOD_REGISTRY["Competitor Benchmark"];
  const p = methodPrompt(m);
  assert.ok(p.includes(m.stations[0].goal));
  assert.ok(p.includes(`## ${m.sections[0].title}\n${m.sections[0].must}`));
});

test("methodEntries keeps order, drops unknown names, duplicates and disabled methods", () => {
  const got = methodEntries(["SWOT", "Made-up Method", "personas", "SWOT"]).map(m => m.name);
  assert.deepEqual(got, ["SWOT", "Personas"]);
  assert.equal(methodEntry("Made-up Method"), null);
  for (const m of methods) assert.equal(m.enabled, true);
  for (const m of methods) assert.equal(m.supportsPartialResults, true);
});

test("the Lexicon is in every project, whatever is chosen, and only once", () => {
  assert.deepEqual(ALWAYS_INCLUDED, ["Lexicon"]);
  assert.equal(METHOD_REGISTRY["Lexicon"].alwaysIncluded, true);
  assert.deepEqual(methods.filter(m => m.alwaysIncluded).map(m => m.name), ["Lexicon"]);
  assert.deepEqual(methodsForProject(["SWOT", "Personas"]).map(m => m.name), ["SWOT", "Personas", "Lexicon"]);
  assert.deepEqual(methodsForProject([]).map(m => m.name), ["Lexicon"]);
  assert.deepEqual(methodsForProject(["Made-up"]).map(m => m.name), ["Lexicon"]);
  assert.deepEqual(methodsForProject(["Lexicon", "SWOT"]).map(m => m.name), ["Lexicon", "SWOT"]);
});
