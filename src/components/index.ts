import type { FieldPrimitive } from 'agent-protocol';
import type { Component, InjectionKey, PropType } from 'vue';

import {
  ElCheckbox,
  ElCheckboxGroup,
  ElDatePicker,
  ElForm,
  ElFormItem,
  ElInput,
  ElInputNumber,
  ElOption,
  ElRadio,
  ElSelect,
  ElSwitch,
  useEmptyValues,
  useFormItem,
} from 'element-plus';
import { defineComponent, h, inject, provide, ref, watch } from 'vue';

import type { OptionProvider } from '../core/options';

import { FieldError, FieldRegistry } from '../core/fields';

export { formContextKey, formItemContextKey } from 'element-plus';

export const createFields = () => new FieldRegistry();
export const group: InjectionKey<{
  disabled: () => boolean;
  fields: FieldRegistry;
}> = Symbol('fields');
export const field: InjectionKey<() => string> = Symbol('field');

interface FieldProps {
  agentOptions?: OptionProvider<unknown>;
  disabled?: boolean;
  fieldKey?: string;
  manual?: boolean | string;
  readonly?: boolean;
  remote?: boolean;
}
interface Control {
  disabled?: () => boolean;
  primitive?: FieldPrimitive;
  readonly?: () => boolean;
  type: string;
  write: (value: unknown) => void;
}
const enabled = (value: unknown) => value === '' || !!value;

/** Called in setup. useFormItem injects the public formContextKey and formItemContextKey. */
export function createEpField(
  config: Control & {
    attrs?: Record<string, unknown>;
    fields?: FieldRegistry;
    props: FieldProps;
  },
) {
  const { form, formItem } = useFormItem();
  const parent = inject(group, null);
  const key = inject(field, () => '');
  const { attrs = {}, props } = config;
  const { valueOnClear } = useEmptyValues(attrs);
  const fields = config.fields ?? parent?.fields;
  if (!fields) return;
  return watch(
    () => {
      const prop = formItem?.prop;
      return [
        enabled(props.manual)
          ? ''
          : (props.fieldKey ??
            (Array.isArray(prop) ? prop.join('.') : prop) ??
            key()),
        formItem?.label,
        props.agentOptions,
        enabled(props.remote ?? attrs.remote),
      ] as const;
    },
    ([name, label, provider, remote], _, cleanup) => {
      if (!name) return;
      cleanup(
        fields.register(name, {
          apply: (mutation) =>
            config.write(
              mutation.op === 'clear' ? valueOnClear.value : mutation.value,
            ),
          disabled: () =>
            !!config.disabled?.() ||
            (props.disabled ??
              (attrs.disabled === undefined
                ? (form?.disabled ?? parent?.disabled() ?? false)
                : enabled(attrs.disabled))),
          label,
          primitive: provider
            ? 'choice'
            : remote
              ? 'manual'
              : (config.primitive ?? 'scalar'),
          provider,
          readonly: () =>
            !!config.readonly?.() || enabled(props.readonly ?? attrs.readonly),
          type: config.type,
        }),
      );
    },
    { flush: 'sync', immediate: true },
  );
}

export function useField(props: FieldProps, control: Control) {
  return createEpField({ ...control, props });
}

function forward(expose: (api: object) => void) {
  const instance = ref();
  expose(
    new Proxy(
      {},
      {
        get: (_, key) => instance.value?.[key],
        has: (_, key) => !!instance.value && key in instance.value,
      },
    ),
  );
  return instance;
}
function form(name: string) {
  return defineComponent({
    inheritAttrs: false,
    name,
    props: {
      agent: Object as PropType<{ mount: () => void }>,
      fields: Object as PropType<FieldRegistry>,
    },
    setup(props, { attrs, expose, slots }) {
      const instance = forward(expose);
      provide(group, {
        disabled: () => enabled(attrs.disabled),
        fields: props.fields ?? createFields(),
      });
      props.agent?.mount();
      return () => h(ElForm, { ...attrs, ref: instance }, slots);
    },
  });
}
function formItem(name: string) {
  return defineComponent({
    inheritAttrs: false,
    name,
    setup(_, { attrs, slots }) {
      provide(field, () => String(attrs.prop ?? ''));
      return () => h(ElFormItem, attrs, slots);
    },
  });
}
function control(
  name: string,
  component: Component,
  primitive: FieldPrimitive = 'scalar',
) {
  return defineComponent({
    inheritAttrs: false,
    name,
    props: {
      agentOptions: Object as PropType<OptionProvider<unknown>>,
      disabled: { default: undefined, type: Boolean },
      fieldKey: String,
      manual: [Boolean, String],
    },
    setup(props, { attrs, expose, slots }) {
      const instance = forward(expose);
      createEpField({
        attrs,
        primitive,
        props,
        type: name,
        write(value) {
          const update = attrs['onUpdate:modelValue'];
          if (typeof update !== 'function')
            throw new FieldError('FIELD_DISABLED');
          update(value);
        },
      });
      return () =>
        h(
          component,
          { ...attrs, disabled: props.disabled, ref: instance },
          slots,
        );
    },
  });
}

export function createEpControls(
  prefix = 'EpAgent',
  names: { date?: string; field?: string; number?: string } = {},
) {
  return {
    Checkbox: control(`${prefix}Checkbox`, ElCheckbox, 'choice'),
    CheckboxGroup: control(`${prefix}CheckboxGroup`, ElCheckboxGroup, 'choice'),
    DatePicker: control(
      names.date ?? `${prefix}DatePicker`,
      ElDatePicker,
      'range',
    ),
    Form: form(`${prefix}Form`),
    FormItem: formItem(names.field ?? `${prefix}FormItem`),
    Input: control(`${prefix}Input`, ElInput),
    InputNumber: control(names.number ?? `${prefix}InputNumber`, ElInputNumber),
    Option: ElOption,
    Radio: control(`${prefix}Radio`, ElRadio, 'choice'),
    SearchForm: form(`${prefix}SearchForm`),
    Select: control(`${prefix}Select`, ElSelect, 'choice'),
    Switch: control(`${prefix}Switch`, ElSwitch),
  };
}
export const {
  Checkbox: EpAgentCheckbox,
  CheckboxGroup: EpAgentCheckboxGroup,
  DatePicker: EpAgentDatePicker,
  Form: EpAgentForm,
  FormItem: EpAgentFormItem,
  Input: EpAgentInput,
  InputNumber: EpAgentInputNumber,
  Option: EpAgentOption,
  Radio: EpAgentRadio,
  SearchForm: EpAgentSearchForm,
  Select: EpAgentSelect,
  Switch: EpAgentSwitch,
} = createEpControls();
