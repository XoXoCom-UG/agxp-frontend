/**
 * json-schema-check.ts — checks a value against the small part of JSON Schema
 * the structured-output schemas in this app use: object (properties, required,
 * additionalProperties: false), array (items), string, number, integer,
 * boolean, null, a type list and enum.
 *
 * Why not a library: the schema is written once and used twice — sent to the
 * API as `output_config.format` (which constrains what the model writes) and
 * checked here at runtime (a refusal or a cut-off reply can still break it).
 * The subset is the one the API itself accepts, so this stays small.
 */

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: JsonSchema;
  enum?: readonly (string | number | boolean | null)[];
  description?: string;
};

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function typeMatches(want: string, got: string): boolean {
  return want === got || (want === "number" && got === "integer");
}

/** The problems with `value`, each with its path; empty when it matches. */
export function schemaErrors(schema: JsonSchema, value: unknown, path = "$"): string[] {
  const got = typeOf(value);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some(t => typeMatches(t, got))) return [`${path}: expected ${types.join(" | ")}, got ${got}`];
  }
  if (schema.enum && !schema.enum.includes(value as never)) return [`${path}: ${JSON.stringify(value)} is not one of the allowed values`];

  const errors: string[] = [];
  if (got === "object" && schema.properties) {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in obj)) errors.push(`${path}.${key}: missing`);
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties[key];
      if (!sub) { if (schema.additionalProperties === false) errors.push(`${path}.${key}: not allowed`); continue; }
      errors.push(...schemaErrors(sub, v, `${path}.${key}`));
    }
  }
  if (got === "array" && schema.items) {
    (value as unknown[]).forEach((v, i) => errors.push(...schemaErrors(schema.items!, v, `${path}[${i}]`)));
  }
  return errors;
}

/** Parses the reply's JSON (a code fence or a lead-in is tolerated) and checks it against the schema. */
export function parseWithSchema<T>(text: string, schema: JsonSchema): { value: T } | { errors: string[] } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return { errors: ["no JSON object in the reply"] };
  let raw: unknown;
  try { raw = JSON.parse(text.slice(start, end + 1)); } catch { return { errors: ["the reply is not valid JSON"] }; }
  const errors = schemaErrors(schema, raw);
  return errors.length ? { errors } : { value: raw as T };
}

/* Small builders, so a schema reads like the type it describes. */
export const str = (description?: string): JsonSchema => ({ type: "string", ...(description ? { description } : {}) });
export const strOrNull = (description?: string): JsonSchema => ({ type: ["string", "null"], ...(description ? { description } : {}) });
export const numOrNull = (description?: string): JsonSchema => ({ type: ["number", "null"], ...(description ? { description } : {}) });
export const oneOf = (values: readonly string[], description?: string): JsonSchema =>
  ({ type: "string", enum: values, ...(description ? { description } : {}) });
export const list = (items: JsonSchema, description?: string): JsonSchema =>
  ({ type: "array", items, ...(description ? { description } : {}) });
/** An object whose every property is required and nothing else is allowed — what structured outputs ask for. */
export const obj = (properties: Record<string, JsonSchema>, description?: string): JsonSchema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
  ...(description ? { description } : {}),
});
