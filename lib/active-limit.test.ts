import { test } from "node:test";
import assert from "node:assert/strict";
import { activeConsultants, placesToFree, openProjectsOf, archiveCandidates, consultantToArchiveWith } from "./active-limit.ts";

const agent = (id: string, extra: Partial<{ type: "consultant" | "coach"; archived_at: string | null; created_at: string }> = {}) =>
  ({ id, type: "consultant" as "consultant" | "coach", archived_at: null as string | null, created_at: "2026-12-01T00:00:00Z", ...extra });
const project = (id: string, consultant: string | null, last: string, status = "In Progress") =>
  ({ id, consultant_agent_id: consultant, status: status as "In Progress" | "Archived", last_activity_at: last });

test("the Assistant and archived consultants hold no place", () => {
  const team = [agent("a"), agent("b", { archived_at: "2026-12-02" }), agent("c", { type: "coach" })];
  assert.deepEqual(activeConsultants(team).map(a => a.id), ["a"]);
});

test("below the limit nothing has to go; at it one; over it the difference", () => {
  const two = [agent("a"), agent("b")];
  assert.equal(placesToFree(two, 4), 0);
  assert.equal(placesToFree(two, 2), 1);
  // Free: the one project there is goes to the archive.
  assert.equal(placesToFree([agent("a")], 1), 1);
  // A plan that shrank under the team: 5 active on a plan of 4 → 2 must go.
  assert.equal(placesToFree([agent("a"), agent("b"), agent("c"), agent("d"), agent("e")], 4), 2);
  assert.equal(placesToFree([], 1), 0);
});

test("a consultant's open projects, the most recent first", () => {
  const ps = [
    project("p1", "a", "2026-12-01T10:00:00Z"),
    project("p2", "a", "2026-12-03T10:00:00Z"),
    project("p3", "a", "2026-12-04T10:00:00Z", "Archived"),
    project("p4", "b", "2026-12-05T10:00:00Z"),
  ];
  assert.deepEqual(openProjectsOf("a", ps).map(p => p.id), ["p2", "p1"]);
});

test("the window lists the one used longest ago first, a consultant with no project before all", () => {
  const team = [agent("new"), agent("old"), agent("idle", { created_at: "2026-12-05T00:00:00Z" }), agent("gone", { archived_at: "x" })];
  const ps = [project("p1", "new", "2026-12-07T00:00:00Z"), project("p2", "old", "2026-11-20T00:00:00Z")];
  assert.deepEqual(archiveCandidates(team, ps).map(c => c.agent.id), ["idle", "old", "new"]);
});

test("archiving a project takes its consultant along, unless it still has another open project", () => {
  const ps = [project("p1", "a", "1"), project("p2", "b", "2"), project("p3", "b", "3"), project("p4", "c", "4"), project("p5", "c", "5", "Archived")];
  assert.equal(consultantToArchiveWith(ps[0], ps), "a");
  assert.equal(consultantToArchiveWith(ps[1], ps), null);
  assert.equal(consultantToArchiveWith(ps[3], ps), "c");
  assert.equal(consultantToArchiveWith(project("p6", null, "6"), ps), null);
});
