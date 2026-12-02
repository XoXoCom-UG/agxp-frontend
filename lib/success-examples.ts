/**
 * Success Examples (Patryk's mockup "XoXoCom Strategy Hub", 2026-12-02): what
 * a good first command looks like, and what it leads to — which consultant,
 * which methods, what the plan comes to. Illustrative, not customer stories:
 * the page says "example", and a click writes the command into the Command Pad
 * so it can be changed and run.
 *
 * The consultant and its methods are read from the catalog (lib/agent-types.ts)
 * at the point of use, so an example can never name a method the app does not
 * have. Title, command and result are English here and translated on screen.
 */

export interface SuccessExample {
  id: string;
  /** A few words: the project. */
  title: string;
  /** The command, as someone would type it. */
  prompt: string;
  /** The consultant type it is meant to lead to (a TYPE_CATALOG id). */
  kind: string;
  /** What the plan comes to, in one line. */
  result: string;
}

export const SUCCESS_EXAMPLES: SuccessExample[] = [
  {
    id: "sales-ai",
    title: "An AI assistant for the sales team",
    prompt: "I lead a sales team of 15 people. We want an AI tool that writes our offers, so each sale costs less. A pilot should run by March.",
    kind: "transformation",
    result: "A pilot with three salespeople in six weeks, then the whole team.",
  },
  {
    id: "bakery-forecast",
    title: "Less bread thrown away",
    prompt: "We run 12 bakeries and throw away too much bread. We want AI to predict how much each shop should bake every day.",
    kind: "data-scientist",
    result: "A forecast per shop, tested in two shops before all twelve.",
  },
  {
    id: "first-app",
    title: "A first app, built lean",
    prompt: "We are two founders without a developer. We want an app where tradespeople get booked for jobs. The first version should be live in three months.",
    kind: "startup-cto",
    result: "One core loop built first, everything else after the first real users.",
  },
  {
    id: "crm",
    title: "A CRM instead of Excel",
    prompt: "Our company of 40 people replaces its Excel lists with a CRM. Sales, service and finance each need something different from it.",
    kind: "business-analyst",
    result: "Requirements ranked Must, Should and Could, agreed with every team.",
  },
];
