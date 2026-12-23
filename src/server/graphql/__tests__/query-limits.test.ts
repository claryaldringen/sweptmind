import { describe, expect, it } from "vitest";
import { buildSchema, getIntrospectionQuery, parse, specifiedRules, validate } from "graphql";
import { createQueryLimitsRule, DEFAULT_QUERY_LIMITS, measureDocument } from "../query-limits";

const schema = buildSchema(`
  type User { id: String! name: String friends: [User!]! }
  input RegisterInput { email: String! }
  type Query { me: User }
  type Mutation { register(input: RegisterInput!): User }
`);

function errorsFor(query: string, limits = DEFAULT_QUERY_LIMITS): string[] {
  return validate(schema, parse(query), [...specifiedRules, createQueryLimitsRule(limits)]).map(
    (e) => e.message,
  );
}

describe("query limits", () => {
  it("lets ordinary operations through", () => {
    expect(errorsFor(`query { me { id name friends { id name } } }`)).toEqual([]);
    expect(errorsFor(`mutation { register(input: { email: "a@b.cz" }) { id } }`)).toEqual([]);
  });

  it("lets the introspection query through", () => {
    expect(errorsFor(getIntrospectionQuery())).toEqual([]);
  });

  it("rejects thousands of aliased register mutations", () => {
    const fields = Array.from(
      { length: 2000 },
      (_, i) => `r${i}: register(input: { email: "u${i}@example.com" }) { id }`,
    ).join("\n");

    const errors = errorsFor(`mutation { ${fields} }`);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Too many aliases/);
  });

  it("counts aliases hidden in fragments each time the fragment is spread", () => {
    const query = `
      query { me { ...F ...F ...F } }
      fragment F on User { a: id b: id }
    `;
    expect(errorsFor(query, { ...DEFAULT_QUERY_LIMITS, maxAliases: 6 })).toEqual([]);
    expect(errorsFor(query, { ...DEFAULT_QUERY_LIMITS, maxAliases: 5 })[0]).toMatch(
      /Too many aliases/,
    );
  });

  it("rejects too many top-level fields, also through inline fragments", () => {
    const query = `query { me { id } ... on Query { x: me { id } y: me { id } } }`;
    expect(errorsFor(query, { ...DEFAULT_QUERY_LIMITS, maxRootFields: 3 })).toEqual([]);
    expect(errorsFor(query, { ...DEFAULT_QUERY_LIMITS, maxRootFields: 2 })[0]).toMatch(
      /Too many top-level fields/,
    );
  });

  it("rejects too many fields overall", () => {
    const query = `query { me { id name friends { id name friends { id name } } } }`;
    expect(errorsFor(query, { ...DEFAULT_QUERY_LIMITS, maxFields: 9 })).toEqual([]);
    expect(errorsFor(query, { ...DEFAULT_QUERY_LIMITS, maxFields: 8 })[0]).toMatch(
      /Too many fields/,
    );
  });

  it("does not loop on cyclic fragments", () => {
    const document = parse(`
      query { me { ...A } }
      fragment A on User { id friends { ...B } }
      fragment B on User { id friends { ...A } }
    `);
    expect(measureDocument(document, DEFAULT_QUERY_LIMITS).fields).toBe(5);
  });

  it("stops counting once a limit is exceeded", () => {
    // Fragments nested so that full expansion would be 2^40 fields
    const levels = 40;
    const fragments = Array.from({ length: levels }, (_, i) =>
      i === levels - 1
        ? `fragment F${i} on User { id }`
        : `fragment F${i} on User { friends { ...F${i + 1} } friends { ...F${i + 1} } }`,
    ).join("\n");
    const document = parse(`query { me { ...F0 } }\n${fragments}`);

    const counts = measureDocument(document, DEFAULT_QUERY_LIMITS);
    expect(counts.fields).toBeGreaterThan(DEFAULT_QUERY_LIMITS.maxFields);
    expect(counts.fields).toBeLessThan(DEFAULT_QUERY_LIMITS.maxFields + 200);
  });
});
