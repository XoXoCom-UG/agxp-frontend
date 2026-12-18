/**
 * dependency-resolver.ts — from a validated plan to the order things run in
 * (Ana, 2026-12-10).
 *
 * A directed acyclic graph with two kinds of node:
 *
 *   research:<agent>   one research agent (competitors, market, tools, regulation)
 *   method:<id>        one consulting method module
 *
 * and these kinds of dependency for every selected method:
 *
 *   research   — the agents it is written from (researchDependencies): an edge.
 *                A method needing competitor facts waits for the competitor
 *                RESEARCH, never for the Competitor Benchmark document.
 *   research, optional — agents it uses only when another method started them
 *                (optionalResearch): an edge only when that agent is in the graph.
 *   output     — another method's result it builds on (methodDependencies): an
 *                edge when that method is selected; otherwise it runs without.
 *   user info  — the inputs it needs from the person: required or optional,
 *                given or still missing. They never block: the method marks
 *                what is missing and the consultant asks.
 *   satisfied  — research or method results that already exist (`available`)
 *                are no node and no wait.
 *
 * Kahn's algorithm orders the graph into waves: everything in a wave can run in
 * parallel, the next wave waits for the one before. A dependency the registry
 * does not know, or a cycle, is an error. Within a wave essential work comes
 * first; methods that need nothing (no research, no other method) sit in the
 * first wave beside the research, so cheap results arrive early.
 */

import { METHOD_REGISTRY, methodEntry, type ConsultingMethod } from "./method-registry.ts";
import type { InputId } from "./method-metadata.ts";
import type { ProjectContext } from "./project-context.ts";
import type { ResearchAgentId } from "./method-sources.ts";

export type Priority = "essential" | "supporting";

export interface InputNeeds {
  required: InputId[];
  optional: InputId[];
  /** Required inputs the person has not given yet: the method marks them "offen", the consultant asks. */
  missingRequired: InputId[];
  missingOptional: InputId[];
}

export interface OutputDependency {
  methodId: string;
  /** planned: waits for it · satisfied: its result exists already · not-planned: runs without it. */
  status: "planned" | "satisfied" | "not-planned";
}

export interface ExecutionNode {
  /** "research:competitors" or "method:swot". */
  id: string;
  kind: "research" | "method";
  agent?: ResearchAgentId;
  methodId?: string;
  priority: Priority;
  /** Node ids this one waits for. */
  dependsOn: string[];
  /** For a method: no research and no other method to wait for — an early result. */
  independent: boolean;
  /** For a method: what it needs from research, other methods and the person. */
  research?: { required: ResearchAgentId[]; optional: ResearchAgentId[]; satisfied: ResearchAgentId[] };
  outputs?: OutputDependency[];
  inputs?: InputNeeds;
}

export interface ExecutionPlan {
  nodes: ExecutionNode[];
  /** Node ids, wave by wave: a wave runs in parallel after the one before it. */
  waves: string[][];
  /** Methods with nothing to wait for: they can deliver first. */
  earlyResults: string[];
  /** Unknown dependencies and cycles. Non-empty means the plan cannot run as it is. */
  errors: string[];
}

export interface Available {
  /** Research agents whose facts the project already has. */
  research?: ResearchAgentId[];
  /** Method ids whose result the project already has. */
  methods?: string[];
}

const researchNode = (a: ResearchAgentId) => `research:${a}`;
const methodNode = (id: string) => `method:${id}`;
const byId = (id: string): ConsultingMethod | null => Object.values(METHOD_REGISTRY).find(m => m.id === id) ?? null;
const RANK: Record<Priority, number> = { essential: 0, supporting: 1 };

/**
 * `research: false` builds the graph without research nodes, as the workflow
 * does: its research jobs are added per question set by ensureResearch
 * (lib/workflow-server.ts), so a method waits here only for the methods it
 * builds on, and `research.required` says what it would need.
 */
export function resolveExecution(
  selected: { methodId: string; priority: Priority }[],
  ctx: Pick<ProjectContext, "providedInputs"> | null,
  available: Available = {},
  options: { research?: boolean } = {},
): ExecutionPlan {
  const withResearch = options.research !== false;
  const errors: string[] = [];
  const doneResearch = new Set(available.research ?? []);
  const doneMethods = new Set(available.methods ?? []);
  const given = new Set(ctx?.providedInputs ?? []);

  const methods = selected
    .map(s => ({ s, m: byId(s.methodId) }))
    .filter((x): x is { s: typeof x.s; m: ConsultingMethod } => {
      if (!x.m) errors.push(`unknown method "${x.s.methodId}"`);
      return Boolean(x.m);
    });
  const planned = new Map(methods.map(x => [x.m.id, x.s.priority] as const));

  // The research the plan must start: what a selected method needs and the project does not have yet.
  const researchPriority = new Map<ResearchAgentId, Priority>();
  for (const { s, m } of withResearch ? methods : []) {
    for (const a of m.researchDependencies) {
      if (doneResearch.has(a)) continue;
      const was = researchPriority.get(a);
      researchPriority.set(a, was === "essential" || s.priority === "essential" ? "essential" : "supporting");
    }
  }

  const nodes: ExecutionNode[] = [...researchPriority].map(([agent, priority]) => ({
    id: researchNode(agent), kind: "research", agent, priority, dependsOn: [], independent: true,
  }));

  for (const { s, m } of methods) {
    const required = m.researchDependencies.filter(a => !doneResearch.has(a));
    const optional = m.optionalResearch.filter(a => !doneResearch.has(a) && researchPriority.has(a));
    const satisfied = [...m.researchDependencies, ...m.optionalResearch].filter(a => doneResearch.has(a));

    const outputs: OutputDependency[] = [];
    for (const name of m.methodDependencies) {
      const dep = methodEntry(name);
      if (!dep) { errors.push(`${m.id} builds on "${name}", which the registry does not have`); continue; }
      outputs.push({
        methodId: dep.id,
        status: doneMethods.has(dep.id) ? "satisfied" : planned.has(dep.id) ? "planned" : "not-planned",
      });
    }

    const dependsOn = [
      ...(withResearch ? required.map(researchNode) : []),
      ...optional.map(researchNode),
      ...outputs.filter(o => o.status === "planned").map(o => methodNode(o.methodId)),
    ];
    nodes.push({
      id: methodNode(m.id),
      kind: "method",
      methodId: m.id,
      priority: s.priority,
      dependsOn,
      independent: dependsOn.length === 0,
      research: { required, optional, satisfied },
      outputs,
      inputs: {
        required: m.requiredInputs,
        optional: m.optionalInputs,
        missingRequired: m.requiredInputs.filter(i => !given.has(i)),
        missingOptional: m.optionalInputs.filter(i => !given.has(i)),
      },
    });
  }

  const { waves, cycle } = waveOrder(nodes);
  if (cycle.length) errors.push(`circular dependency between ${cycle.join(", ")}`);

  return {
    nodes,
    waves,
    earlyResults: nodes.filter(n => n.kind === "method" && n.independent).map(n => n.methodId!),
    errors,
  };
}

/**
 * Kahn's algorithm, level by level. Within a wave: essential first, then the
 * cheap (method nodes that wait for nothing), then research, then registry order.
 * Nodes left over sit on a cycle.
 */
export function waveOrder(nodes: Pick<ExecutionNode, "id" | "dependsOn" | "priority" | "kind" | "independent">[]): { waves: string[][]; cycle: string[] } {
  const byNode = new Map(nodes.map(n => [n.id, n] as const));
  const waiting = new Map(nodes.map(n => [n.id, n.dependsOn.filter(d => byNode.has(d)).length] as const));
  const after = new Map<string, string[]>();
  for (const n of nodes) for (const d of n.dependsOn) if (byNode.has(d)) after.set(d, [...(after.get(d) ?? []), n.id]);

  const order = nodes.map(n => n.id);
  const sortWave = (ids: string[]) => ids.sort((a, b) => {
    const x = byNode.get(a)!, y = byNode.get(b)!;
    return RANK[x.priority] - RANK[y.priority]
      || Number(!(x.kind === "method" && x.independent)) - Number(!(y.kind === "method" && y.independent))
      || order.indexOf(a) - order.indexOf(b);
  });

  const waves: string[][] = [];
  let ready = sortWave(nodes.filter(n => waiting.get(n.id) === 0).map(n => n.id));
  const placed = new Set<string>();
  while (ready.length) {
    waves.push(ready);
    for (const id of ready) placed.add(id);
    const next: string[] = [];
    for (const id of ready) {
      for (const child of after.get(id) ?? []) {
        const left = waiting.get(child)! - 1;
        waiting.set(child, left);
        if (left === 0) next.push(child);
      }
    }
    ready = sortWave(next);
  }
  return { waves, cycle: nodes.map(n => n.id).filter(id => !placed.has(id)) };
}

/** The graph as text, for logs and debugging: each node with what it waits for. */
export function describeExecution(plan: ExecutionPlan): string {
  return plan.waves.map((wave, i) => `Wave ${i + 1}:\n` + wave.map(id => {
    const n = plan.nodes.find(x => x.id === id)!;
    return `  ${id} (${n.priority})${n.dependsOn.length ? ` ← ${n.dependsOn.join(", ")}` : ""}`;
  }).join("\n")).join("\n");
}
