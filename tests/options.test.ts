import { afterEach, expect, it, vi } from 'vitest';

import type { OptionProvider } from '../src';

import { defineOptionProvider, FieldRegistry, OptionRegistry } from '../src';

type Item = { disabled?: boolean; id: number; name: string; phone?: string };
const row = { id: 9_876_543, name: 'Shared', phone: '13800138000' };
function fixture(config: Partial<OptionProvider<Item>> = {}) {
  const fields = new FieldRegistry();
  const context = {
    bindingId: 'binding',
    materialId: 'form',
    revision: 10,
    scopeId: 1,
  };
  const apply = vi.fn((_item: Item) => false);
  const provider = defineOptionProvider<Item>({
    apply,
    disabled: (item) => !!item.disabled,
    label: (item) => item.name,
    search: () => [row],
    source: 'remote',
    ...config,
  });
  fields.register('choice', { primitive: 'choice', provider });
  const registry = new OptionRegistry(fields, () => context);
  async function resolve() {
    const result = await registry.search({ field: 'choice' });
    return { field: 'choice', optionRef: result.options[0]?.optionRef ?? '' };
  }
  return { apply, context, fields, provider, registry, resolve };
}
afterEach(() => vi.useRealTimers());

it('only projects labels and opaque refs and consumes the exact item once', async () => {
  const second = { ...row, id: 12_345, name: 'Other' };
  const { apply, registry } = fixture({
    identity: (item) => item.id,
    search: () => [row, second],
  });
  const result = await registry.search({ field: 'choice' });
  const refs = result.options.map((item) => item.optionRef);
  expect(new Set(refs).size).toBe(2);
  expect(result.options).toEqual(
    [row, second].map(({ name }, i) => ({ label: name, optionRef: refs[i] })),
  );
  expect(JSON.stringify(result)).not.toMatch(/13800138000|phone|9876543|12345/);
  const input = { field: 'choice', optionRef: refs[1] ?? '' };
  expect(await registry.select(input)).toEqual({
    applied: false,
    field: 'choice',
    label: 'Other',
  });
  expect(apply.mock.calls[0]?.[0]).toBe(second);
  await expect(registry.select(input)).rejects.toMatchObject({
    code: 'OPTION_NOT_FOUND',
  });
  expect(apply).toHaveBeenCalledOnce();
});

it.each(['scopeId', 'bindingId', 'materialId', 'revision', 'field'] as const)(
  'rejects changed %s',
  async (key) => {
    const { apply, context, registry, resolve } = fixture();
    const input = await resolve();
    if (key === 'field') input.field = 'other';
    else Object.assign(context, { [key]: 'changed' });
    await expect(registry.select(input)).rejects.toMatchObject({
      code: key === 'revision' ? 'STALE_REVISION' : 'OPTION_SCOPE_MISMATCH',
    });
    expect(apply).not.toHaveBeenCalled();
  },
);

it('expires at 120s, on requery, invalidation and adapter removal', async () => {
  vi.useFakeTimers();
  const { fields, registry, resolve } = fixture();
  const old = await resolve();
  vi.advanceTimersByTime(120_000);
  await expect(registry.select(old)).rejects.toMatchObject({
    code: 'OPTION_EXPIRED',
  });
  const first = await resolve();
  const latest = await resolve();
  await expect(registry.select(first)).rejects.toMatchObject({
    code: 'OPTION_NOT_FOUND',
  });
  registry.invalidate();
  await expect(registry.select(latest)).rejects.toMatchObject({
    code: 'OPTION_NOT_FOUND',
  });
  const active = await resolve();
  fields.delete('choice');
  await expect(registry.select(active)).rejects.toMatchObject({
    code: 'FIELD_UNAVAILABLE',
  });
});

it('drops old responses even after closing and reopening a scope', async () => {
  let finish!: (items: Item[]) => void;
  const { registry, resolve } = fixture({
    search: (keyword) =>
      keyword
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : [row],
  });
  for (const close of [false, true]) {
    const old = registry.search({ field: 'choice', query: 'old' });
    if (close) registry.invalidate();
    const latest = await resolve();
    finish([row]);
    await expect(old).rejects.toMatchObject({ code: 'OPTION_EXPIRED' });
    await expect(registry.select(latest)).resolves.toMatchObject({
      label: 'Shared',
    });
  }
});

it.each(['Shared', ' ＳＨＡＲＥＤ '])(
  'blocks identical display names with distinct IDs before limiting results (%s)',
  async (name) => {
    const { apply, registry } = fixture({
      identity: (item) => item.id,
      search: () => [row, { ...row, id: 2, name }],
    });
    const result = await registry.search({ field: 'choice', limit: 1 });
    expect(result).toMatchObject({
      options: [{ disabled: true }],
      truncated: true,
    });
    await expect(
      registry.select({
        field: 'choice',
        optionRef: result.options[0]?.optionRef ?? '',
      }),
    ).rejects.toMatchObject({ code: 'OPTION_AMBIGUOUS' });
    expect(apply).not.toHaveBeenCalled();
  },
);

it('rejects ambiguous names even beyond the limit and duplicate identities', async () => {
  for (const identity of [undefined, (item: Item) => item.id]) {
    const { registry } = fixture({ identity, search: () => [row, { ...row }] });
    await expect(
      registry.search({ field: 'choice', limit: 1 }),
    ).rejects.toMatchObject({ code: 'OPTION_AMBIGUOUS' });
  }
});

it('enforces field, option and disclosure rules', async () => {
  const { fields, provider, registry, resolve } = fixture({
    search: () => [{ ...row, disabled: true }],
  });
  await expect(registry.select(await resolve())).rejects.toMatchObject({
    code: 'OPTION_DISABLED',
  });
  fields.register('text', { primitive: 'manual' });
  await expect(registry.search({ field: 'text' })).rejects.toMatchObject({
    code: 'MANUAL_REQUIRED',
  });
  fields.register('choice', {
    primitive: 'choice',
    provider,
    readonly: () => true,
  });
  await expect(resolve()).rejects.toMatchObject({ code: 'FIELD_DISABLED' });
  await expect(
    fixture({ queryRequired: true }).resolve(),
  ).rejects.toMatchObject({ code: 'OPTION_QUERY_REQUIRED' });
  await expect(
    fixture({ label: () => row.phone }).resolve(),
  ).rejects.toMatchObject({ code: 'MANUAL_REQUIRED' });
});

it('bounds queries, labels, batches and the whole page', async () => {
  const { fields, provider, registry } = fixture({
    search: () =>
      Array.from({ length: 21 }, (_, i) => ({
        ...row,
        name: i + 'x'.repeat(90),
      })),
  });
  const result = await registry.search({ field: 'choice' });
  expect(result.options).toHaveLength(10);
  expect(result.truncated).toBe(true);
  expect(result.options[0]?.label).toHaveLength(80);
  for (const args of [{ limit: 21 }, { query: 'x'.repeat(65) }])
    await expect(
      registry.search({ field: 'choice', ...args }),
    ).rejects.toMatchObject({ code: 'OPTION_LIMIT_EXCEEDED' });
  for (let i = 0; i < 10; i++) {
    const field = `choice${i}`;
    fields.register(field, { primitive: 'choice', provider });
    const batch = await registry.search({ field, limit: 20 });
    expect(batch.options).toHaveLength(20);
  }
  await expect(registry.search({ field: 'choice' })).rejects.toMatchObject({
    code: 'OPTION_LIMIT_EXCEEDED',
  });
});
