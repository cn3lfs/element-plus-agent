import type {
  OptionSource,
  SearchOptionsArgs,
  SearchOptionsResult,
} from 'agent-protocol';

import { projectSafe, SearchOptionsArgsSchema } from 'agent-protocol';

import type { FieldRegistry, RegisteredField } from './fields';

import { FieldError } from './fields';

const ttl = 120_000;
export interface OptionProvider<T> {
  /** True only if selection already triggered the host's search. */
  apply(item: T): boolean | Promise<boolean>;
  disabled?(item: T): boolean;
  /** Only supply when apply selects by this identity, independently of the display label. */
  identity?(item: T): number | string;
  label(item: T): string;
  queryRequired?: boolean;
  /** Return all matches. Only the registry may truncate after checking display labels. */
  search(
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly T[]> | readonly T[];
  source: OptionSource;
}
export function defineOptionProvider<T>(config: OptionProvider<T>) {
  return config;
}

export interface OptionContext {
  bindingId: object | string;
  materialId: string;
  revision: number;
  scopeId: number | string;
}

interface Candidate extends OptionContext {
  ambiguous: boolean;
  disabled: boolean;
  expiresAt: number;
  field: RegisteredField;
  fieldKey: string;
  generation: number;
  identity?: number | string;
  label: string;
  raw: unknown;
}

function display(label: string) {
  if (
    typeof label !== 'string' ||
    !label.trim() ||
    projectSafe(label) !== label ||
    /(?:\d[\s().+-]*){7}/u.test(label.normalize('NFKC'))
  )
    throw new FieldError('MANUAL_REQUIRED');
  return label.trim().slice(0, 80);
}

function opaqueRef() {
  // Alphabetic encoding avoids accidental numeric matches in public projections.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `opt_${Array.from(bytes, (b) =>
    String.fromCodePoint(97 + (b >> 4), 97 + (b & 15)),
  ).join('')}`;
}

function checkContext(entry: OptionContext, current: OptionContext) {
  if (
    entry.bindingId !== current.bindingId ||
    entry.scopeId !== current.scopeId ||
    entry.materialId !== current.materialId
  )
    throw new FieldError('OPTION_SCOPE_MISMATCH');
  if (entry.revision !== current.revision)
    throw new FieldError('STALE_REVISION');
}

/** Create one registry per page. The private map is the only retained raw result. */
export class OptionRegistry {
  readonly #expiry = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #latest = new Map<string, number>();
  readonly #refs = new Map<string, Candidate>();
  #sequence = 0;
  constructor(
    private readonly fields: FieldRegistry,
    private readonly context: (phase: 'search' | 'select') => OptionContext,
  ) {}

  invalidate(field?: string) {
    if (field === undefined) {
      for (const timer of this.#expiry.values()) clearTimeout(timer);
      this.#expiry.clear();
      this.#latest.clear();
      this.#refs.clear();
      return;
    }
    clearTimeout(this.#expiry.get(field));
    this.#expiry.delete(field);
    this.#latest.delete(field);
    for (const [key, value] of this.#refs)
      if (value.fieldKey === field) this.#refs.delete(key);
  }

  async search(
    args: SearchOptionsArgs,
    signal?: AbortSignal,
  ): Promise<SearchOptionsResult> {
    if (!SearchOptionsArgsSchema.safeParse(args).success)
      throw new FieldError('BAD_REQUEST');
    const { field: fieldKey, limit = 10, query = '' } = args;
    const field = this.fields.available(fieldKey);
    const provider = field.provider;
    if (!provider) throw new FieldError('MANUAL_REQUIRED');
    this.invalidate(fieldKey);
    if (limit > 20 || query.length > 64)
      throw new FieldError('OPTION_LIMIT_EXCEEDED');
    if (provider.queryRequired && !query.trim())
      throw new FieldError('OPTION_QUERY_REQUIRED');
    if (signal?.aborted) throw new FieldError('OPTION_EXPIRED');
    const context = { ...this.context('search') };
    const generation = ++this.#sequence;
    this.#latest.set(fieldKey, generation);
    const rows = await provider.search(query.trim(), signal);
    if (signal?.aborted || this.#latest.get(fieldKey) !== generation)
      throw new FieldError('OPTION_EXPIRED');
    checkContext(context, this.context('search'));
    if (this.fields.available(fieldKey) !== field)
      throw new FieldError('FIELD_UNAVAILABLE');

    const now = Date.now();
    for (const [key, value] of this.#refs)
      if (value.expiresAt <= now) this.#refs.delete(key);
    // Each search replaces the field's entire batch, so at most 20 of its 50 refs can be live.
    const batchSize = Math.min(limit, rows.length);
    if (this.#refs.size + batchSize > 200)
      throw new FieldError('OPTION_LIMIT_EXCEEDED');
    const labels = new Map<string, Set<unknown>>();
    const items = rows.map((raw) => {
      const label = display(provider.label(raw));
      const identity = provider.identity?.(raw);
      if (
        provider.identity &&
        (typeof identity === 'string'
          ? !identity.trim()
          : !Number.isSafeInteger(identity))
      )
        throw new FieldError('OPTION_AMBIGUOUS');
      const key = label
        .normalize('NFKC')
        .replaceAll(/\s+/gu, ' ')
        .trim()
        .toLowerCase();
      const seen = labels.get(key) ?? new Set();
      if (seen.has(identity)) throw new FieldError('OPTION_AMBIGUOUS');
      seen.add(identity);
      labels.set(key, seen);
      return { identity, label, raw, seen };
    });
    const options = items.slice(0, limit).map(({ seen, ...item }) => {
      // Private IDs bind a selection but cannot distinguish two identical public labels.
      const ambiguous = seen.size > 1;
      const disabled = ambiguous || !!provider.disabled?.(item.raw);
      const optionRef = opaqueRef();
      this.#refs.set(optionRef, {
        ...context,
        ...item,
        ambiguous,
        disabled,
        expiresAt: now + ttl,
        field,
        fieldKey,
        generation,
      });
      return {
        label: item.label,
        optionRef,
        ...(disabled && { disabled: true }),
      };
    });
    // Drop raw items on time, even if the page stays open without another request.
    if (options.length > 0)
      this.#expiry.set(
        fieldKey,
        setTimeout(() => {
          if (this.#latest.get(fieldKey) !== generation) return;
          for (const ref of this.#refs.values()) {
            if (ref.generation === generation) {
              ref.raw = undefined;
              ref.identity = undefined;
              ref.label = '';
            }
          }
          this.#expiry.delete(fieldKey);
        }, ttl),
      );
    return { field: fieldKey, options, truncated: rows.length > limit };
  }

  async select(
    { field, optionRef }: { field: string; optionRef: string },
    signal?: AbortSignal,
  ) {
    const item = this.#refs.get(optionRef);
    if (!item) throw new FieldError('OPTION_NOT_FOUND');
    if (item.fieldKey !== field) throw new FieldError('OPTION_SCOPE_MISMATCH');
    if (
      signal?.aborted ||
      item.expiresAt <= Date.now() ||
      !this.#expiry.has(field) ||
      this.#latest.get(field) !== item.generation
    ) {
      this.#refs.delete(optionRef);
      throw new FieldError('OPTION_EXPIRED');
    }
    checkContext(item, this.context('select'));
    const control = this.fields.available(field);
    const provider = control.provider;
    if (item.field !== control || !provider)
      throw new FieldError('FIELD_UNAVAILABLE');
    if (item.ambiguous) throw new FieldError('OPTION_AMBIGUOUS');
    if (item.disabled || provider.disabled?.(item.raw))
      throw new FieldError('OPTION_DISABLED');
    if (
      provider.identity?.(item.raw) !== item.identity ||
      display(provider.label(item.raw)) !== item.label
    )
      throw new FieldError('OPTION_EXPIRED');
    this.invalidate(field);
    const applied = await provider.apply(item.raw);
    return { applied: applied === true, field, label: item.label };
  }
}
