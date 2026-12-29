import { InternalRuntimeError } from '../../errors/base';
import assert from '../../utils/assert';

/**
 * The result of attempting to find a topological ordering
 * of nodes on a DirectedGraph.
 */
export type TopologicalOrderResult =
  | {
      isValidTopologicalOrderFound: true;
      topologicalOrder: string[];
      firstCycleFound: null;
    }
  | {
      isValidTopologicalOrderFound: false;
      topologicalOrder: null;
      firstCycleFound: string[];
    };

/**
 * Represents a directed graph which disallows self-loops.
 */
export class DirectedGraph {
  private readonly adjacencyList: Map<string, Set<string>>;
  private readonly differentKeysError = new Error(
    'The keys of the adjacency list & the in-degree maps are not the same. This should never occur.',
  );

  constructor() {
    this.adjacencyList = new Map();
  }

  /**
   * Adds a directed edge to the graph from the source node to
   * the destination node. Self-loops are not allowed.
   *
   * @param sourceNode      The name of the source node.
   * @param destinationNode The name of the destination node.
   */
  public addEdge(sourceNode: string, destinationNode: string): void {
    if (sourceNode === destinationNode) {
      throw new InternalRuntimeError('Edges that connect a node to itself are not allowed.');
    }

    const neighbours = this.adjacencyList.get(sourceNode) ?? new Set();
    neighbours.add(destinationNode);
    this.adjacencyList.set(sourceNode, neighbours);

    // Create an entry for the destination node if it does not exist
    // in the adjacency list. This is so that the set of keys of the
    // adjacency list is the same as the set of nodes in the graph.
    if (!this.adjacencyList.has(destinationNode)) {
      this.adjacencyList.set(destinationNode, new Set());
    }
  }

  /**
   * Returns whether the directed edge from the source node to the
   * destination node exists in the graph.
   *
   * @param sourceNode      The name of the source node.
   * @param destinationNode The name of the destination node.
   */
  public hasEdge(sourceNode: string, destinationNode: string): boolean {
    if (sourceNode === destinationNode) {
      throw new InternalRuntimeError('Edges that connect a node to itself are not allowed.');
    }

    const neighbours = this.adjacencyList.get(sourceNode) ?? new Set();
    return neighbours.has(destinationNode);
  }

  /**
   * Calculates the in-degree of every node in the directed graph.
   *
   * The in-degree of a node is the number of edges coming into
   * the node.
   */
  private calculateInDegrees(): Map<string, number> {
    const inDegrees = new Map();
    for (const neighbours of this.adjacencyList.values()) {
      for (const neighbour of neighbours) {
        const inDegree = inDegrees.get(neighbour) ?? 0;
        inDegrees.set(neighbour, inDegree + 1);
      }
    }
    // Handle nodes which have an in-degree of 0.
    for (const node of this.adjacencyList.keys()) {
      if (!inDegrees.has(node)) {
        inDegrees.set(node, 0);
      }
    }
    return inDegrees;
  }

  /**
   * Finds a cycle of nodes in the directed graph. After Kahn's algorithm,
   * every cycle consists solely of nodes with non-zero in-degree, though
   * non-cycle nodes reachable from a cycle also retain non-zero in-degree.
   * A depth-first search over nodes with non-zero in-degree skips dead-end
   * downstream nodes and returns the first true cycle found.
   *
   * @param inDegrees The number of edges coming into each node after
   *                  running Kahn's algorithm.
   */
  private findCycle(inDegrees: Map<string, number>): string[] {
    const visited = new Set<string>();
    const pathIndex = new Map<string, number>();
    const path: string[] = [];

    const dfs = (node: string): string[] | null => {
      pathIndex.set(node, path.length);
      path.push(node);

      const neighbours = this.adjacencyList.get(node);
      if (neighbours === undefined) {
        throw this.differentKeysError;
      }

      for (const neighbour of neighbours) {
        if (inDegrees.get(neighbour) === 0) {
          continue;
        }
        const cycleStart = pathIndex.get(neighbour);
        if (cycleStart !== undefined) {
          return [...path.slice(cycleStart), neighbour];
        }
        if (!visited.has(neighbour)) {
          const cycle = dfs(neighbour);
          if (cycle !== null) {
            return cycle;
          }
        }
      }

      path.pop();
      pathIndex.delete(node);
      visited.add(node);
      return null;
    };

    let foundCycle: string[] | null = null;
    for (const [node, inDegree] of inDegrees) {
      if (inDegree !== 0 && !visited.has(node)) {
        foundCycle = dfs(node);
        if (foundCycle !== null) {
          break;
        }
      }
    }

    assert(foundCycle !== null, 'There are no cycles in this graph. This should never happen.');
    return foundCycle;
  }

  /**
   * Returns a topological ordering of the nodes in the directed
   * graph if the graph is acyclic. Otherwise, returns null.
   *
   * To get the topological ordering, Kahn's algorithm is used.
   */
  public getTopologicalOrder(): TopologicalOrderResult {
    let numOfVisitedNodes = 0;
    const inDegrees = this.calculateInDegrees();
    const topologicalOrder: string[] = [];

    const queue: string[] = [];
    for (const [node, inDegree] of inDegrees) {
      if (inDegree === 0) {
        queue.push(node);
      }
    }

    while (true) {
      const node = queue.shift();
      // 'node' is 'undefined' when the queue is empty.
      if (node === undefined) {
        break;
      }

      numOfVisitedNodes++;
      topologicalOrder.push(node);

      const neighbours = this.adjacencyList.get(node);
      if (neighbours === undefined) {
        throw this.differentKeysError;
      }
      for (const neighbour of neighbours) {
        const inDegree = inDegrees.get(neighbour);
        if (inDegree === undefined) {
          throw this.differentKeysError;
        }
        inDegrees.set(neighbour, inDegree - 1);

        if (inDegrees.get(neighbour) === 0) {
          queue.push(neighbour);
        }
      }
    }

    // If not all nodes are visited, then at least one
    // cycle exists in the graph and a topological ordering
    // cannot be found.
    if (numOfVisitedNodes !== this.adjacencyList.size) {
      const firstCycleFound = this.findCycle(inDegrees);
      return {
        isValidTopologicalOrderFound: false,
        topologicalOrder: null,
        firstCycleFound,
      };
    }

    return {
      isValidTopologicalOrderFound: true,
      topologicalOrder,
      firstCycleFound: null,
    };
  }
}
