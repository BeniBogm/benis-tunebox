const tests = [];

export const test = (name, fn) => tests.push({ name, fn });

export function ok(value, what) {
  if (!value) throw new Error(what);
}
export function equal(actual, expected, what) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}
export function near(actual, expected, within, what) {
  if (!(Math.abs(actual - expected) <= within)) throw new Error(`${what}: expected about ${expected}, got ${actual}`);
}
export async function rejects(promise, code, what) {
  let error = null;
  try { await promise; } catch (e) { error = e; }
  if (!error) throw new Error(`${what}: expected it to fail, but it worked`);
  if (code && error.code !== code) throw new Error(`${what}: expected code "${code}", got "${error.code}" (${error.message})`);
  return error;
}

export async function run(only = '') {
  const results = { passed: 0, failed: 0, failures: [] };
  for (const { name, fn } of tests.filter(t => t.name.includes(only))) {
    try {
      const limit = new Promise((_, no) => setTimeout(() => no(new Error('took longer than 20 s')), 20000));
      await Promise.race([fn(), limit]);
      results.passed++;
    } catch (e) {
      results.failed++;
      results.failures.push(`${name} -> ${e.message}`);
    }
  }
  return results;
}
