import type { AgentAction, PageArgs } from 'vue-agent';

import { nextTick, shallowRef } from 'vue';

import type { OptionRegistry } from './options';

import { FieldError } from './fields';

export type ActionSpecFactory = (id: string) => Omit<AgentAction, 'run'>;
export interface SearchAdapter {
  apply: (args: PageArgs) => void;
  options?: OptionRegistry;
  reset: () => unknown;
  search: () => unknown;
}
export function searchActions(
  spec: ActionSpecFactory,
  adapter: SearchAdapter,
): AgentAction[] {
  const actions: AgentAction[] = [
    {
      ...spec('set_filters'),
      run(args) {
        adapter.apply(args);
        return { applied: false };
      },
    },
    { ...spec('search'), run: adapter.search },
    { ...spec('reset_filters'), run: adapter.reset },
  ];
  if (adapter.options) actions.push(...optionActions(spec, adapter.options));
  return actions;
}
export function optionActions(
  spec: ActionSpecFactory,
  options: OptionRegistry,
): AgentAction[] {
  return [
    {
      ...spec('search_options'),
      run({ field, limit, query }, signal) {
        if (
          typeof field !== 'string' ||
          (query !== undefined && typeof query !== 'string') ||
          (limit !== undefined && typeof limit !== 'number')
        )
          throw new FieldError('BAD_REQUEST');
        return options.search({ field, limit, query }, signal);
      },
    },
    {
      ...spec('select_option'),
      run({ field, optionRef }, signal) {
        if (typeof field !== 'string' || typeof optionRef !== 'string')
          throw new FieldError('BAD_REQUEST');
        return options.select({ field, optionRef }, signal);
      },
    },
  ];
}

export interface TableAdapter<Row> {
  locate?: (row: Row, index: number) => object;
  pagination?: {
    change: (page: number, size: number) => unknown;
    size: () => number;
    total: () => number;
  };
  rows: () => readonly Row[];
  selection?: {
    current: () => readonly Row[];
    enabled: () => boolean;
    replace: (rows: Row[]) => boolean;
    selectable?: (row: Row) => boolean;
    summary: () => object;
  };
  sort?: {
    enabled: () => boolean;
    run: (field?: string, direction?: 'ascending' | 'descending') => unknown;
  };
  unavailable: () => string | undefined;
}
export function tableActions<Row>(
  spec: ActionSpecFactory,
  source: TableAdapter<Row>,
  ids?: { locate: string; select: string; sort?: string },
): AgentAction[] {
  const actions: AgentAction[] = [];
  const { locate, pagination, selection, sort, unavailable } = source;
  function rowAt(n: unknown) {
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1)
      throw new Error('无效行号');
    const row = source.rows()[n - 1];
    if (!row) throw new Error('行号不在当前页');
    return row;
  }
  if (pagination)
    actions.push({
      ...spec('change_page'),
      disabledReason: unavailable,
      run({ pageNo, pageSize }) {
        const size = pageSize ?? pagination.size();
        if (
          typeof size !== 'number' ||
          size <= 0 ||
          typeof pageNo !== 'number' ||
          !Number.isSafeInteger(pageNo) ||
          pageNo < 1 ||
          pageNo > Math.max(1, Math.ceil(pagination.total() / size))
        )
          throw new Error('分页参数超出当前结果范围');
        return pagination.change(pageNo, size);
      },
    });
  if (sort)
    actions.push({
      ...spec(ids?.sort ?? 'sort_rows'),
      disabledReason: () =>
        unavailable() ?? (sort.enabled() ? undefined : '当前表格没有可排序列'),
      run({ direction, field }) {
        if (field === undefined && direction === undefined) return sort.run();
        if (
          typeof field !== 'string' ||
          (direction !== 'ascending' && direction !== 'descending')
        )
          throw new Error('请同时提供排序列和方向');
        return sort.run(field, direction);
      },
    });
  if (selection)
    actions.push({
      ...spec(ids?.select ?? 'select_rows'),
      disabledReason: () =>
        unavailable() ?? (selection.enabled() ? undefined : '当前表格不可勾选'),
      run({ mode = 'replace', rowNumbers }) {
        const whole = mode === 'all' || mode === 'clear';
        if (whole ? rowNumbers !== undefined : !Array.isArray(rowNumbers))
          throw new Error('请核对行号');
        const visible = source.rows();
        const allowed = (row: Row) => selection.selectable?.(row) ?? true;
        const requested = new Set(
          mode === 'all'
            ? visible.filter((row) => allowed(row))
            : Array.isArray(rowNumbers)
              ? rowNumbers.map((n) => rowAt(n))
              : [],
        );
        const current = selection.current();
        if (
          current.some((row) => !visible.includes(row)) ||
          [...requested].some((row) => !allowed(row))
        )
          throw new Error('当前表格不可勾选');
        const next = new Set(
          mode === 'add' || mode === 'remove' ? current : [],
        );
        for (const row of requested) {
          if (mode === 'remove') next.delete(row);
          else next.add(row);
        }
        const changed = visible.filter(
          (row) => next.has(row) !== current.includes(row),
        );
        if (
          changed.length > 20 ||
          requested.size > 20 ||
          changed.some((row) => !allowed(row))
        )
          throw new Error('超出可勾选范围');
        if (!selection.replace([...next])) throw new Error('当前表格不可勾选');
        return { selected: selection.summary() };
      },
    });
  if (locate)
    actions.push({
      ...spec(ids?.locate ?? 'locate_row'),
      disabledReason: unavailable,
      run: ({ rowNumber }) => locate(rowAt(rowNumber), Number(rowNumber)),
    });
  return actions;
}

// 明细和清空复用表单的原编辑入口，字段可用性随模式变化。
export function formActions(
  spec: ActionSpecFactory,
  base: readonly AgentAction[],
  policy: { clear: PageArgs; fields: (properties: PageArgs) => PageArgs },
): AgentAction[] {
  const edit = base.find((item) => item.id === 'edit_draft');
  if (!edit) return [...base];
  const fields = () => {
    const properties = { ...(edit.inputSchema?.properties as PageArgs) };
    return policy.fields(properties);
  };
  const detail = spec('edit_detail_row');
  return [
    ...base.map((action) =>
      action === edit
        ? {
            ...edit,
            schema: () => ({ ...edit.inputSchema, properties: fields() }),
          }
        : action,
    ),
    {
      ...detail,
      disabledReason: edit.disabledReason,
      run: edit.run,
      tool: edit.tool,
    },
    {
      ...spec('clear_fields'),
      disabledReason: edit.disabledReason,
      run: (_, signal) => edit.run(policy.clear, signal),
      tool: edit.tool,
      visible: () =>
        Object.keys(policy.clear).every((key) => Object.hasOwn(fields(), key)),
    },
  ];
}

export interface ActionContext<R> {
  available: () => boolean;
  dialog: () => string | undefined;
  entity?: {
    key: (row: R) => string | undefined;
    label?: string;
    maxSelection?: number;
  };
  hasAccess: (codes: string[]) => boolean;
  mini: () => boolean;
  project: (row: R) => object;
  rowLabel?: string;
  rows: () => R[];
  selected: () => R[];
}
export interface ActionButton<R> {
  access?: string;
  available?: (row: R) => boolean;
  busy?: () => boolean;
  description: string;
  desktop?: boolean;
  label: string;
  run: (row: R, signal?: AbortSignal) => unknown;
  target: 'query' | 'row' | 'selection';
}
export function createActions<R, K extends string, B extends ActionButton<R>>(
  buttons: Record<K, B>,
  context: ActionContext<R>,
  key: (row: R) => string | undefined,
  entityLabel: string,
  spec: (rowMode: boolean, id: K) => Omit<AgentAction, 'run'>,
  receipt: (button: B, id: K, result: unknown) => unknown,
) {
  const maxSelection = context.entity?.maxSelection ?? 20;
  const target = shallowRef<R>();
  const located = () =>
    target.value && context.rows().includes(target.value)
      ? target.value
      : undefined;
  function visible(button: B, row?: R) {
    return (
      (!button.access || context.hasAccess([button.access])) &&
      (!button.desktop || !context.mini()) &&
      (button.target !== 'row' ||
        (!!row && (!button.available || button.available(row))))
    );
  }
  const entries = Object.keys(buttons) as K[];
  function actions(rowMode = false): AgentAction[] {
    return entries
      .filter((id) => (buttons[id].target === 'row') === rowMode)
      .map((id) => {
        const button = buttons[id];
        const disabledReason = () => {
          if (context.dialog()) return '请先处理当前弹窗';
          if (button.busy?.() || !context.available()) return '操作正在处理';
          if (button.target === 'selection') {
            const selected = context.selected();
            if (selected.length === 0) return `请先勾选当前页${entityLabel}`;
            const rows = context.rows();
            const keys = selected.map((row) => key(row));
            if (
              selected.length > maxSelection ||
              selected.some((row) => !rows.includes(row)) ||
              keys.some((value) => !value?.trim()) ||
              new Set(keys).size !== selected.length
            )
              return '当前勾选范围不可用';
            if (
              button.available &&
              selected.some((row) => !button.available?.(row))
            )
              return `当前${entityLabel}状态不支持该操作`;
          }
          return undefined;
        };
        return {
          ...spec(rowMode, id),
          disabledReason,
          async run(_, signal) {
            const row = located();
            if (signal.aborted || disabledReason() || !visible(button, row))
              throw new Error('页面状态变化');
            const result = await button.run(row as R, signal);
            await nextTick();
            return receipt(button, id, result);
          },
          visible: () => visible(button, located()),
        };
      });
  }
  return {
    actions,
    locate: (row?: R) => {
      target.value = row;
    },
    located,
    summary(row?: R) {
      return entries
        .filter((id) => (buttons[id].target === 'row') === !!row)
        .map((id) => {
          const button = buttons[id];
          return {
            description: button.description,
            disabled:
              !!button.busy?.() ||
              (button.target === 'selection' &&
                context.selected().length === 0),
            label: button.label,
            visible: visible(button, row),
          };
        });
    },
    visible,
  };
}
