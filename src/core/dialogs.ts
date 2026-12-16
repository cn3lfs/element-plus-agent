import type { InjectionKey } from 'vue';

import { inject, onBeforeUnmount, shallowRef, watch } from 'vue';

export class DialogStack<T> {
  private readonly stack = shallowRef<T[]>([]);
  constructor(private readonly onClose?: (dialog: T) => void) {}
  current = () => this.stack.value.at(-1);
  update = (dialog: T, open: boolean) => {
    const next = this.stack.value.filter((item) => item !== dialog);
    if (open) next.push(dialog);
    else if (next.length === this.stack.value.length) return;
    this.stack.value = next;
    if (!open) this.onClose?.(dialog);
  };
}
export function createDialogPort<T>() {
  const stackKey: InjectionKey<DialogStack<T>['update']> = Symbol('dialogs');
  function useDialog(visible: () => boolean, dialog: T) {
    const update = inject(stackKey, null);
    if (!update) return;
    watch(visible, (open) => update(dialog, open), {
      flush: 'sync',
      immediate: true,
    });
    onBeforeUnmount(() => update(dialog, false));
  }
  return { stackKey, useDialog };
}
