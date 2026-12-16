import { mount } from '@vue/test-utils';
import { ElForm, ElFormItem } from 'element-plus';
import { expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';

import {
  ConfirmationPort,
  defineOptionProvider,
  DialogStack,
  FieldRegistry,
} from '../src';
import {
  createEpField,
  EpAgentForm,
  EpAgentFormItem,
  EpAgentSelect,
} from '../src/components';

it('binds form item prop and label, inherits disabled and honors an explicit false', async () => {
  const fields = new FieldRegistry();
  const disabled = ref<boolean>();
  const write = vi.fn();
  const Custom = defineComponent({
    props: { disabled: { default: undefined, type: Boolean } },
    setup(props) {
      createEpField({
        attrs: { valueOnClear: null },
        fields,
        props,
        type: 'input',
        write,
      });
      return () => null;
    },
  });
  const view = mount(
    defineComponent({
      setup: () => () =>
        h(ElForm, { disabled: true }, () =>
          h(ElFormItem, { label: 'Name', prop: 'name' }, () =>
            h(Custom, { disabled: disabled.value }),
          ),
        ),
    }),
  );
  const input = fields.get('name');
  if (!input) throw new Error('Field missing');
  expect(input.label).toBe('Name');
  expect(() => input.write('x')).toThrow('FIELD_DISABLED');
  disabled.value = false;
  await nextTick();
  fields.apply('name', { op: 'set', value: 'ok' });
  expect(write).toHaveBeenCalledWith('ok');
  fields.apply('name', { op: 'clear' });
  expect(write).toHaveBeenLastCalledWith(null);
  disabled.value = true;
  await nextTick();
  expect(input.disabled()).toBe(true);
  view.unmount();
  expect(fields.size).toBe(0);
  expect(() => input.write('x')).toThrow();
});

it('only adapts remote choices with a provider and rejects direct writes', () => {
  const fields = new FieldRegistry();
  const provider = defineOptionProvider<string>({
    apply: () => true,
    label: (value) => value,
    search: () => ['x'],
    source: 'remote',
  });
  const view = mount(
    defineComponent({
      setup: () => () =>
        h(EpAgentForm, { fields }, () => [
          h(EpAgentFormItem, { prop: 'with' }, () =>
            h(EpAgentSelect, { agentOptions: provider, remote: true }),
          ),
          h(EpAgentSelect, { fieldKey: 'without', remote: true }),
        ]),
    }),
  );
  expect(fields.get('with')?.primitive).toBe('choice');
  expect(fields.get('without')?.primitive).toBe('manual');
  expect(() => fields.get('with')?.write('raw')).toThrow('MANUAL_REQUIRED');
  view.unmount();
});

it('keeps the top overlay active and cleans up only a closed overlay', () => {
  const close = vi.fn();
  const stack = new DialogStack<string>(close);
  stack.update('first', true);
  stack.update('second', true);
  expect(stack.current()).toBe('second');
  stack.update('second', false);
  expect(stack.current()).toBe('first');
  stack.update('second', false);
  expect(close).toHaveBeenCalledOnce();
  stack.update('first', false);
  expect(stack.current()).toBeUndefined();
});

it('waits for the host and rechecks state before submitting', async () => {
  const submit = vi.fn(async () => true);
  const ask = vi.fn(async () => true);
  const port = new ConfirmationPort(ask);
  ask.mockRejectedValueOnce('close');
  expect(await port.confirm(() => true, [], submit)).toBe('cancelled');
  expect(await port.confirm(() => false, [], submit)).toBe('stale');
  expect(submit).not.toHaveBeenCalled();
  expect(await port.confirm(() => true, [], submit)).toBe('completed');
  ask.mockResolvedValueOnce(false);
  expect(await port.confirm(() => true, [], submit)).toBe('cancelled');
  expect(ask).toHaveBeenCalledTimes(4);
  expect(submit).toHaveBeenCalledOnce();
});
