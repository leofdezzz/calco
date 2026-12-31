import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { render, restore } = vi.hoisted(() => ({ render: vi.fn(), restore: vi.fn() }));
vi.mock('preact', async (original) => ({ ...(await original<typeof import('preact')>()), render }));
vi.mock('../src/ui/App', () => ({ App: () => null }));
vi.mock('../src/store', () => ({
  restore, song: {}, shared: {}, stage: { value: 'empty' }, opening: { value: false }, listening: { value: null },
}));

function blocked(): never {
  throw new DOMException('Site data blocked', 'SecurityError');
}

const worker = { register: vi.fn(async (_url: string) => ({})), addEventListener: vi.fn() };

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal('document', { documentElement: {}, getElementById: () => ({}) });
  vi.stubGlobal('navigator', { language: 'es-MX', serviceWorker: worker });
  vi.stubGlobal('addEventListener', vi.fn());
  vi.stubGlobal('crossOriginIsolated', false);
  vi.stubGlobal('location', { search: '', reload: vi.fn() });
});

afterEach(() => { vi.unstubAllGlobals(); });

function blockProperty(key: 'localStorage' | 'sessionStorage') {
  vi.stubGlobal(key, undefined);
  Object.defineProperty(globalThis, key, { configurable: true, get: blocked });
}

it('uses the browser language and allows changes when localStorage itself throws', async () => {
  blockProperty('localStorage');
  const { lang, setLang } = await import('../src/i18n');
  expect(lang.value).toBe('es');
  setLang('en');
  expect(lang.value).toBe('en');
  expect(document.documentElement.lang).toBe('en');
});

it('falls back to English when the read fails and the locale is unsupported', async () => {
  vi.stubGlobal('navigator', { language: 'zz-ZZ' });
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
  const { lang, setLang } = await import('../src/i18n');
  expect(lang.value).toBe('en');
  setLang('es');
  expect(lang.value).toBe('es');
  expect(document.documentElement.lang).toBe('es');
});

it('prefers a saved language and persists changes', async () => {
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => 'en', setItem });
  const { lang, setLang } = await import('../src/i18n');
  expect(lang.value).toBe('en');
  setLang('es');
  expect(setItem).toHaveBeenCalledWith('calco-lang', 'es');
});

for (const failure of ['property', 'read', 'write']) {
  it(`renders without an automatic reload on sessionStorage ${failure} failure`, async () => {
    if (failure === 'property') blockProperty('sessionStorage');
    else vi.stubGlobal('sessionStorage', { getItem: failure === 'read' ? blocked : () => null, setItem: blocked });
    await import('../src/main');
    expect(worker.register).not.toHaveBeenCalled();
    expect(worker.addEventListener).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledOnce();
  });
}

it('reloads an idle first visit once and skips registration on the next load', async () => {
  const data = new Map<string, string>();
  vi.stubGlobal('sessionStorage', { getItem: data.get.bind(data), setItem: data.set.bind(data) });
  await import('../src/main');
  expect(data.get('calco-sw')).toBe('1');
  expect(worker.register).toHaveBeenCalledWith('./sw.js');
  const [event, change, options] = worker.addEventListener.mock.calls[0];
  expect(event).toBe('controllerchange');
  expect(options.once).toBe(true);
  change();
  expect(location.reload).toHaveBeenCalledOnce();
  vi.resetModules();
  await import('../src/main');
  expect(worker.register).toHaveBeenCalledOnce();
  expect(render).toHaveBeenCalledTimes(2);
});
