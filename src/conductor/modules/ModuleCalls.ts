import type { Value } from '../../types';

// Records whether anything asked for its outcome
class ModuleCall extends Promise<Value> {
  // What `then` returns is an ordinary promise: only the call itself is followed
  static override get [Symbol.species]() {
    return Promise;
  }

  observed = false;

  // `await` calls this, as the class is not `Promise` itself
  override then<A = Value, B = never>(
    onFulfilled?: ((value: Value) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    this.observed = true;
    return super.then(onFulfilled, onRejected);
  }
}

/**
 * The calls of module functions that a program in Full JavaScript makes. A call that the program
 * does not await would otherwise fail without a word.
 */
export class ModuleCalls {
  private pending: { call: ModuleCall; result: Promise<Value> }[] = [];

  track(result: Promise<Value>): Promise<Value> {
    const call = new ModuleCall((resolve, reject) => void result.then(resolve, reject));
    // Its rejection counts as handled, without counting as observed
    void Promise.prototype.then.call(call, undefined, () => {});
    this.pending.push({ call, result });
    return call;
  }

  /** Waits for the calls that nothing has awaited, and returns why those that failed did. */
  async unawaitedFailures(): Promise<unknown[]> {
    const failures: unknown[] = [];
    // A call that is waited for can make further calls, through a function of the program
    for (let next = this.pending.shift(); next; next = this.pending.shift()) {
      if (next.call.observed) continue;
      try {
        await next.result;
      } catch (error) {
        failures.push(error);
      }
    }
    return failures;
  }
}
