import type {
  FieldMutation,
  FieldPrimitive,
  ProtocolErrorCode,
} from 'agent-protocol';

import type { OptionProvider } from './options';

export class FieldError extends Error {
  constructor(readonly code: ProtocolErrorCode) {
    super(code);
  }
}

export interface FieldConfig<T = unknown> {
  apply?: (mutation: FieldMutation) => unknown;
  disabled?: () => boolean;
  label?: string;
  primitive: FieldPrimitive;
  provider?: OptionProvider<T>;
  readonly?: () => boolean;
  type?: string;
}

export interface RegisteredField extends FieldConfig {
  apply: (mutation: FieldMutation) => unknown;
  disabled: () => boolean;
  readonly: () => boolean;
  type: string;
  write: (value: unknown) => void;
}

export class FieldRegistry extends Map<string, RegisteredField> {
  apply(key: string, mutation: FieldMutation) {
    return this.available(key).apply(mutation);
  }

  available(key: string) {
    const field = this.get(key);
    if (!field) throw new FieldError('FIELD_UNAVAILABLE');
    if (field.disabled() || field.readonly())
      throw new FieldError('FIELD_DISABLED');
    if (field.primitive === 'manual') throw new FieldError('MANUAL_REQUIRED');
    return field;
  }

  register<T>(key: string, config: FieldConfig<T>) {
    const entry: RegisteredField = {
      ...config,
      apply: (mutation) => {
        if (this.available(key) !== entry)
          throw new FieldError('FIELD_UNAVAILABLE');
        if (entry.provider || !config.apply)
          throw new FieldError('MANUAL_REQUIRED');
        return config.apply(mutation);
      },
      disabled: () => this.get(key) !== entry || !!config.disabled?.(),
      readonly: () => !!config.readonly?.(),
      type: config.type ?? config.primitive,
      write: (value) => entry.apply({ op: 'set', value }),
    };
    this.set(key, entry);
    return () => {
      if (this.get(key) === entry) this.delete(key);
    };
  }
}
