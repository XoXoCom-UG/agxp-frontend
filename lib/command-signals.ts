/**
 * What the AI Project Architekt can already tell from a command, live, while
 * it is being typed — so the person sees which of the five things a consultant
 * asks first are still missing, and can add them before Run instead of being
 * asked across the interview (Patryk: more information up front, fewer tokens,
 * better methods at once).
 *
 * Plain word lists in English and German, no model call: it costs nothing and
 * answers on every keystroke. It is a nudge, never a gate — Run works with
 * anything. A false "found" only means one hint fewer.
 *
 * Relative imports only: the test runner does not know the "@/" alias.
 */

export type SignalId = "goal" | "people" | "timeline" | "today" | "scale";

export const SIGNALS: SignalId[] = ["goal", "people", "timeline", "today", "scale"];

const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december|"
  + "januar|februar|märz|maerz|mai|juni|juli|oktober|dezember";

const PATTERNS: Record<SignalId, RegExp> = {
  goal: new RegExp([
    "\\b(want|wants|wanted|goal|goals|aim|so that|in order to|should|need to|needs to|has to|plan to|hope to)\\b",
    "\\bto (reduce|cut|increase|improve|build|launch|replace|automate|grow|save|sell|create|introduce|roll out)\\b",
    "\\b(möchte|möchten|wollen|will|ziel|ziele|soll|sollen|damit|müssen|planen)\\b",
    "(purpose|zweck|business value|geschäftswert|project goal|projektziel)",
  ].join("|"), "i"),
  people: new RegExp([
    "\\b(team|teams|people|person|persons|employees|staff|colleagues|users|customers|clients|founders?|salespeople|sales team|department|departments|managers?|we are|tradespeople|stakeholders?)\\b",
    // German joins words ("Vertriebsteam", "Kundenservice"), so no word boundary in front here.
    "(mitarbeit|leute\\b|menschen|kunden|nutzer|abteilung|gründer|vertrieb|kollegen|wir sind|handwerker|team\\b)",
    "(who is involved|who will use|who works with|wer beteiligt|wer sie nutzen|wer damit arbeitet|your team|dein team)",
  ].join("|"), "i"),
  timeline: new RegExp([
    `\\b(${MONTHS})\\b`,
    "\\b(by|until|within|before|deadline|timeline|next (week|month|year|quarter)|this (year|quarter)|weeks?|months?|days?|q[1-4]|20\\d\\d)\\b",
    "\\b(end of the (year|month|quarter)|year end)\\b",
    "\\b(bis|innerhalb|frist|zeitrahmen|wochen?|monaten?|monat|tagen?|nächste[nm]? (woche|monat|jahr)|dieses jahr|ab wann|from when)\\b",
    "(jahresende|monatsende|quartalsende)",
  ].join("|"), "i"),
  today: new RegExp([
    "\\b(today|currently|at the moment|right now|now we|still|manual|manually|by hand|excel|spreadsheets?|paper|existing|so far|the process today|is solved today|we use|we have)\\b",
    "\\b(heute|derzeit|aktuell|momentan|bisher|noch|manuell|von hand|excel|papier|bestehend|wir nutzen|wir haben)\\b",
    "(what you have tried|was du schon versucht)",
  ].join("|"), "i"),
  scale: /\d|\b(budget|€|\$|eur|euro|dollars?|thousand|million|tausend|millionen|dozens?|hundreds?|small|large|big|klein|groß|gross|project size|projektgröße)\b/i,
};

/** Which of the five the command already says something about, in the order of SIGNALS. */
export function signalsOf(command: string): Record<SignalId, boolean> {
  const text = command.trim();
  const out = {} as Record<SignalId, boolean>;
  for (const id of SIGNALS) out[id] = text.length > 0 && PATTERNS[id].test(text);
  return out;
}

/** The first one still missing, for the one-line hint; null when all five are there. */
export function nextMissing(found: Record<SignalId, boolean>): SignalId | null {
  return SIGNALS.find(id => !found[id]) ?? null;
}
