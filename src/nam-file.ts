/** What is wrong with the text of a `.nam` file: it is not JSON at all, or it is JSON but not a capture. */
export type NamProblem = 'json' | 'capture';

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Checks the outline of a NAM capture, so a wrong file is refused before anything is downloaded for it.
 * Null means it looks like a capture; whether the engine can run it is for the engine to say.
 * `weights` may be empty: a `SlimmableContainer` keeps them in `config.submodels`.
 */
export function namProblem(text: string): NamProblem | null {
  let nam: unknown;
  try {
    nam = JSON.parse(text);
  } catch {
    return 'json';
  }
  const ok = isObject(nam) && typeof nam.architecture === 'string' && nam.architecture.trim() !== '' && isObject(nam.config) && Array.isArray(nam.weights);
  return ok ? null : 'capture';
}
