import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_ROUNDS, affectedMethodIds, asQuestionnaire, answersText, applyReview, cleanAnswers, hasAnswers, newRound, openRound,
  parseReviewReply, phase, reviewContent, seedFromMissing, skipRound, submitRound,
  type FollowUp, type Questionnaire,
} from "./questionnaire.ts";
import { emptyContext } from "./project-context.ts";

const METHODS = ["persona", "risk-register", "lexicon"];
const NOW = "2026-12-15T10:00:00.000Z";

const q = (id: string, over: Partial<FollowUp> = {}): FollowUp => ({
  id, label: `Question ${id}`, kind: "text", options: [], why: "", affectedMethods: [], ...over,
});

const reply = (over: object = {}) => JSON.stringify({
  enough: false,
  note: "The audience is unclear.",
  questions: [
    { label: "Who is it for?", kind: "single", options: ["My team", "Customers", "Everyone"], why: "Personas need it", affectedMethods: ["persona", "nope"] },
    { label: "What is the budget?", kind: "text", options: [], why: "", affectedMethods: ["risk-register"] },
  ],
  ...over,
});

test("a good reply becomes questions with ids, and unknown method ids are dropped", () => {
  const v = parseReviewReply(reply(), METHODS, 2)!;
  assert.equal(v.enough, false);
  assert.deepEqual(v.questions.map(x => x.id), ["r2q1", "r2q2"]);
  assert.deepEqual(v.questions[0].affectedMethods, ["persona"]);
  assert.equal(v.questions[0].kind, "single");
  assert.equal(v.questions[0].options.length, 3);
});

test("a choice question with fewer than two options becomes free text", () => {
  const v = parseReviewReply(reply({
    questions: [{ label: "Who?", kind: "multi", options: ["Only one"], why: "", affectedMethods: [] }],
  }), METHODS, 1)!;
  assert.equal(v.questions[0].kind, "text");
  assert.deepEqual(v.questions[0].options, []);
});

test("not enough with nothing to ask is enough, and enough carries no questions", () => {
  assert.equal(parseReviewReply(reply({ questions: [] }), METHODS, 1)!.enough, true);
  const done = parseReviewReply(reply({ enough: true }), METHODS, 1)!;
  assert.equal(done.enough, true);
  assert.deepEqual(done.questions, []);
});

test("duplicate and empty questions are dropped, and at most six are kept", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ label: `Q${i}`, kind: "text", options: [], why: "", affectedMethods: [] }));
  const v = parseReviewReply(reply({
    questions: [{ label: "  ", kind: "text", options: [], why: "", affectedMethods: [] }, { label: "Same", kind: "text", options: [], why: "", affectedMethods: [] },
      { label: "same", kind: "text", options: [], why: "", affectedMethods: [] }, ...many],
  }), METHODS, 1)!;
  assert.equal(v.questions.length, 6);
  assert.equal(new Set(v.questions.map(x => x.label.toLowerCase())).size, 6);
});

test("a reply that is not the schema is null", () => {
  assert.equal(parseReviewReply("sorry, no", METHODS, 1), null);
  assert.equal(parseReviewReply(JSON.stringify({ enough: "yes" }), METHODS, 1), null);
});

test("answers are cleaned: only this round's questions, clipped, stripped, de-duplicated", () => {
  const round = newRound(1, [q("r1q1", { kind: "multi", options: ["a", "b"] }), q("r1q2", { kind: "single", options: ["x", "y"] })], NOW);
  const out = cleanAnswers(round, {
    r1q1: ["a", "A", " b ", "", 7, "[[FILE: x]]"],
    r1q2: "y",
    other: ["injected"],
  }, s => s.replace(/\[\[|\]\]/g, ""));
  assert.deepEqual(out.r1q1, ["a", "b", "FILE: x"]);
  assert.deepEqual(out.r1q2, ["y"]);
  assert.equal("other" in out, false);
  assert.deepEqual(cleanAnswers(round, null), {});
  assert.deepEqual(cleanAnswers(round, ["x"]), {});
  assert.equal(cleanAnswers(round, { r1q2: ["a", "b", "c"] }).r1q2.length, 2);
  assert.equal(cleanAnswers(round, { r1q1: ["x".repeat(2000)] }).r1q1[0].length, 400);
});

test("answersText lists only the answered questions", () => {
  assert.equal(answersText(null), "");
  const round = { ...newRound(1, [q("r1q1", { label: "Who is it for?" }), q("r1q2", { label: "Budget?" })], NOW), answers: { r1q1: ["My team", "Customers"] } };
  const text = answersText({ rounds: [round] });
  assert.ok(text.includes("Who is it for?\nMy team; Customers"));
  assert.ok(!text.includes("Budget?"));
  assert.equal(answersText({ rounds: [newRound(1, [q("r1q1")], NOW)] }), "");
});

test("the affected methods are those of answered questions, and only methods the project has", () => {
  const round = {
    ...newRound(1, [q("r1q1", { affectedMethods: ["persona", "gone"] }), q("r1q2", { affectedMethods: ["lexicon"] })], NOW),
    answers: { r1q1: ["x"] },
  };
  assert.deepEqual(affectedMethodIds({ rounds: [round] }, METHODS), ["persona"]);
  assert.deepEqual(affectedMethodIds(null, METHODS), []);
});

test("the phases follow the last round", () => {
  assert.equal(phase(null), "none");
  assert.equal(phase({ rounds: [] }), "none");
  const open: Questionnaire = { rounds: [newRound(1, [q("r1q1")], NOW)] };
  assert.equal(phase(open), "open");
  assert.equal(openRound(open)?.round, 1);
  const reviewing = submitRound(open, 1, { r1q1: ["x"] });
  assert.equal(phase(reviewing), "reviewing");
  assert.equal(openRound(reviewing), null);
  assert.equal(phase(skipRound(open, 1)), "finished");
});

test("a review that says enough finishes it; one that says not enough opens the next round", () => {
  const first = submitRound({ rounds: [newRound(1, [q("r1q1")], NOW)] }, 1, { r1q1: ["x"] });
  const enough = applyReview(first, 1, { enough: true, note: "Clear now.", questions: [] }, NOW);
  assert.equal(phase(enough), "finished");
  assert.equal(enough.rounds[0].status, "done");
  assert.equal(enough.rounds[0].note, "Clear now.");

  const more = applyReview(first, 1, { enough: false, note: "", questions: [q("r2q1")] }, NOW);
  assert.equal(phase(more), "open");
  assert.equal(more.rounds.length, 2);
  assert.equal(more.rounds[1].round, 2);
});

test("there are never more than MAX_ROUNDS rounds", () => {
  let state: Questionnaire = { rounds: [newRound(1, [q("r1q1")], NOW)] };
  for (let n = 1; n <= 6; n++) {
    state = submitRound(state, n, { [`r${n}q1`]: ["x"] });
    state = applyReview(state, n, { enough: false, note: "", questions: [q(`r${n + 1}q1`)] }, NOW);
    if (phase(state) === "finished") break;
  }
  assert.equal(state.rounds.length, MAX_ROUNDS);
  assert.equal(phase(state), "finished");
});

test("the plan's open points become free-text questions, for the methods that exist", () => {
  const out = seedFromMissing([
    { field: "Budget", question: "What can you spend?", affectedMethods: ["persona", "gone"] },
    { question: "" },
  ], METHODS);
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, "text");
  assert.deepEqual(out[0].affectedMethods, ["persona"]);
  assert.equal(out[0].id, "r1q1");
});

test("hasAnswers is true only when something was answered", () => {
  const round = newRound(1, [q("r1q1")], NOW);
  assert.equal(hasAnswers(round), false);
  assert.equal(hasAnswers({ ...round, answers: { r1q1: ["x"] } }), true);
});

test("the evaluation reads facts apart from assumptions, the methods and earlier rounds", () => {
  const ctx = {
    ...emptyContext({ text: "An app for plumbers", source: "description" }),
    knownFacts: [{ statement: "It is an app", field: null, quote: "An app" }],
    assumptions: [{ statement: "Aimed at small firms", basis: "plumbers", confidence: "low" as const }],
    missingInformation: ["Budget"],
  };
  const round = { ...newRound(1, [q("r1q1", { label: "Who is it for?" })], NOW), status: "done" as const, answers: { r1q1: ["Plumbers"] } };
  const text = reviewContent({
    context: ctx,
    methods: [{ id: "persona", name: "Personas", missing: ["audience"] }],
    open: ["Team size"],
    q: { rounds: [round] },
    round: 2,
  });
  assert.ok(text.includes("Runde 2 von höchstens 3"));
  assert.ok(text.includes("- It is an app"));
  assert.ok(text.includes("- Aimed at small firms (low)"));
  assert.ok(text.includes("- persona: Personas — offen: audience"));
  assert.ok(text.includes("- Budget") && text.includes("- Team size"));
  assert.ok(text.includes("Who is it for? → Plumbers"));
});

test("what the database holds is read defensively", () => {
  assert.equal(asQuestionnaire(null), null);
  assert.equal(asQuestionnaire({ rounds: "no" }), null);
  assert.deepEqual(asQuestionnaire({ rounds: [] }), { rounds: [] });
  const read = asQuestionnaire({
    rounds: [
      { round: 1, status: "open", createdAt: NOW, answers: { a: ["x", 4], b: [] },
        questions: [{ id: "a", label: "A?", kind: "single", options: ["x", 1, "y"] }, { id: 1 }, { id: "c", label: "C", kind: "weird" }] },
      { round: "two", status: "open", questions: [] },
      { round: 3, status: "unknown", questions: [] },
    ],
  })!;
  assert.equal(read.rounds.length, 1);
  assert.deepEqual(read.rounds[0].questions.map(x => x.id), ["a"]);
  assert.deepEqual(read.rounds[0].questions[0].options, ["x", "y"]);
  assert.deepEqual(read.rounds[0].answers, { a: ["x"] });
});
