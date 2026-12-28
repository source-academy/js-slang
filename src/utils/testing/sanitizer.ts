import type acorn from 'acorn';
import type es from 'estree';

import { simple } from '../ast/walkers';

const locationKeys = ['loc', 'start', 'end'];

// Certain properties on each type of node are only present sometimes
// For our purposes, those properties aren't important, so we can
// remove them from the corresponding node

// The AST produced by acorn differs slightly from the specification provided
// by estree. We need to consider the properties that acorn introduces, hence
// its node type is in use here.
const propertiesToDelete: {
  [K in acorn.AnyNode['type']]?: (keyof Extract<acorn.AnyNode, { type: K }>)[];
} = {
  CallExpression: ['optional'],
  FunctionDeclaration: ['expression', 'generator'],
  Literal: ['raw'],
};

const sanitizers = Object.entries(propertiesToDelete).reduce(
  (res, [nodeType, props]) => ({
    ...res,
    [nodeType](node: acorn.AnyNode) {
      for (const prop of props) {
        delete node[prop as keyof typeof node];
      }
    },
  }),
  {},
);

/**
 * Strips out extra properties from an AST and converts Nodes to regular
 * javascript objects
 *
 * The local imports test suites only care about the structure of the
 * transformed AST. The line & column numbers, as well as the character
 * offsets of each node in the ASTs derived from parsing the pre-transform
 * code & the equivalent post-transform code will not be the same.
 * Note that it is insufficient to pass in 'locations: false' into the acorn
 * parser as there will still be 'start' & 'end' properties attached to nodes
 * which represent character offsets.
 *
 * @param node The AST which should be stripped of extra properties
 */
export function sanitizeAST(node: es.Node) {
  const convertNode = (obj: es.Node): es.Node => {
    const entries = Object.entries(obj)
      // Filter out location related properties and don't
      // return them with the created object
      .filter(([key]) => !locationKeys.includes(key))
      .map(([key, value]) => {
        if (Array.isArray(value)) return [key, value.map(convertNode)];
        if (typeof value === 'object' && value !== null) return [key, convertNode(value)];
        return [key, value];
      });

    // The keys are those of `obj`, minus locations that the callers do not read.
    return Object.fromEntries(entries) as es.Node;
  };

  simple(node, sanitizers);

  return convertNode(node);
}
