import {
  GraphQLError,
  Kind,
  type DocumentNode,
  type FragmentDefinitionNode,
  type SelectionSetNode,
  type ValidationRule,
} from "graphql";

export interface QueryLimits {
  /** Aliased fields in one request (aliases are how one request repeats a field many times) */
  maxAliases: number;
  /** Top-level fields of an operation, i.e. how many queries/mutations one request carries */
  maxRootFields: number;
  /** All fields of an operation, with fragments counted every time they are spread */
  maxFields: number;
}

export const DEFAULT_QUERY_LIMITS: QueryLimits = {
  maxAliases: 30,
  maxRootFields: 30,
  maxFields: 1000,
};

interface Counts {
  fields: number;
  aliases: number;
  rootFields: number;
}

/**
 * Counts fields and aliases of every operation in the document. Counting stops as soon as
 * a limit is exceeded, so a hostile document cannot make the counting itself expensive.
 */
export function measureDocument(document: DocumentNode, limits: QueryLimits): Counts {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition);
    }
  }

  const worst: Counts = { fields: 0, aliases: 0, rootFields: 0 };

  for (const definition of document.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) continue;

    const counts: Counts = { fields: 0, aliases: 0, rootFields: 0 };
    const exceeded = () =>
      counts.fields > limits.maxFields ||
      counts.aliases > limits.maxAliases ||
      counts.rootFields > limits.maxRootFields;

    const visit = (selectionSet: SelectionSetNode, isRoot: boolean, spreading: Set<string>) => {
      for (const selection of selectionSet.selections) {
        if (exceeded()) return;
        if (selection.kind === Kind.FIELD) {
          counts.fields++;
          if (isRoot) counts.rootFields++;
          if (selection.alias) counts.aliases++;
          if (selection.selectionSet) visit(selection.selectionSet, false, spreading);
        } else if (selection.kind === Kind.INLINE_FRAGMENT) {
          visit(selection.selectionSet, isRoot, spreading);
        } else {
          const name = selection.name.value;
          const fragment = fragments.get(name);
          // Unknown and cyclic spreads are reported by the standard validation rules
          if (!fragment || spreading.has(name)) continue;
          spreading.add(name);
          visit(fragment.selectionSet, isRoot, spreading);
          spreading.delete(name);
        }
      }
    };

    visit(definition.selectionSet, true, new Set());

    worst.fields = Math.max(worst.fields, counts.fields);
    worst.aliases = Math.max(worst.aliases, counts.aliases);
    worst.rootFields = Math.max(worst.rootFields, counts.rootFields);
  }

  return worst;
}

/**
 * Validation rule: one request must not carry an unreasonable number of fields — e.g.
 * thousands of aliased `register` mutations, which would slip under the per-request
 * rate limit.
 */
export function createQueryLimitsRule(limits: QueryLimits = DEFAULT_QUERY_LIMITS): ValidationRule {
  return (context) => ({
    Document(node) {
      const counts = measureDocument(node, limits);
      const reject = (message: string) =>
        context.reportError(
          new GraphQLError(message, { extensions: { code: "QUERY_TOO_COMPLEX" } }),
        );

      if (counts.aliases > limits.maxAliases) {
        reject(`Too many aliases in one request (max ${limits.maxAliases})`);
      } else if (counts.rootFields > limits.maxRootFields) {
        reject(`Too many top-level fields in one request (max ${limits.maxRootFields})`);
      } else if (counts.fields > limits.maxFields) {
        reject(`Too many fields in one request (max ${limits.maxFields})`);
      }
    },
  });
}
