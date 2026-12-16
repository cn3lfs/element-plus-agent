# element-plus-agent

Connect Element Plus controls to Vue agent actions. Keep validation, disabled states and confirmation in the page that owns the controls.

## Installation

Uses [agent-protocol](https://github.com/cn3lfs/agent-protocol) and [vue-agent](https://github.com/cn3lfs/vue-agent) from GitHub.

```sh
pnpm add vue@^3.5.0 element-plus@^2.14.0 github:cn3lfs/element-plus-agent#main
```

## Track nested dialogs

Create a stack per page. When a nested dialog closes, the previous dialog becomes active again.

```ts
import { DialogStack } from 'element-plus-agent';

const dialogs = new DialogStack<string>();
dialogs.update('editor', true);
dialogs.update('preview', true);
dialogs.update('preview', false);
console.log(dialogs.current()); // 'editor'
```

## Connect controls

- Use `element-plus-agent/components` for field registration and Element Plus form context.
- Use the main entry for search, table, form and button actions. Bind actions to existing page handlers.
- For remote choices, use `defineOptionProvider` to supply labels and keep raw items local. Resolve a fresh option reference after the query changes or a reference expires.

Recheck availability after confirmation and before applying a change.

## Development

Use Node.js 22 and pnpm 9 in a standalone checkout. The prepare script builds the ESM files and type declarations in `dist/`.

```sh
pnpm install --no-frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
```

## 中文简介

将 Element Plus 表单、表格和弹窗接入页面助手。候选项只分享标签和临时引用，校验与确认由原页面处理。

## License

[MIT](LICENSE) © 2026 cn3lfs
