import { isObject } from '../lib/json';
import type Anthropic from '@anthropic-ai/sdk';

// JSON schema subset used by our tools. The schemas sent to the model are
// also the source of truth for the types passed to each handler.
interface Field {
  type?: 'string' | 'number' | 'boolean' | 'array' | 'object';
  properties?: Record<string, Field>;
  required?: string[] | null;
  items?: Field;
  [option: string]: unknown;
}

type Schema = Anthropic.Tool.InputSchema & { properties: Record<string, Field> };
type PropertyTypes<P> = { [K in keyof P]: Value<P[K]> };
type RequiredFields<S> = S extends { required: readonly (infer K)[] } ? K : never;
type Value<S> =
  S extends { type: 'string' } ? string :
  S extends { type: 'number' } ? number :
  S extends { type: 'boolean' } ? boolean :
  S extends { type: 'array'; items: infer T } ? Value<T>[] :
  S extends { type: 'object'; properties: infer P }
    ? Partial<PropertyTypes<P>> & Pick<PropertyTypes<P>, Extract<RequiredFields<S>, keyof P>> :
  S extends { type: 'object' } ? Record<string, unknown> : unknown;

function matches(field: Field, value: unknown): boolean {
  if (!field.type) return true;
  if (field.type === 'array') {
    const item = field.items;
    return Array.isArray(value) && (!item || value.every(entry => matches(item, entry)));
  }
  if (field.type !== 'object') return typeof value === field.type;
  if (!isObject(value)) return false;
  if (field.required?.some(key => !Object.hasOwn(value, key))) return false;
  return Object.entries(field.properties ?? {}).every(([key, child]) =>
    !Object.hasOwn(value, key) || matches(child, value[key]),
  );
}

function matchesInput<S extends Schema>(schema: S, value: unknown): value is Value<S> {
  return matches(schema, value);
}

export interface ToolDef {
  name: string;
  description: string;
  schema: Anthropic.Tool.InputSchema;
  handler: (input: unknown, agentRole: string) => Promise<string>;
}

export function defineTool<const S extends Schema>(definition: {
  name: string;
  description: string;
  schema: S;
  handler: (args: Value<S>, agentRole: string) => Promise<string>;
}): ToolDef {
  const { name, description, schema, handler } = definition;
  return {
    name, description, schema,
    async handler(input, agentRole) {
      if (!matchesInput(schema, input)) return `Error: Invalid arguments for ${name}`;
      return handler(input, agentRole);
    },
  };
}
