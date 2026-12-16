import { defineBuildConfig } from 'unbuild';

export default defineBuildConfig({
  clean: true,
  declaration: true,
  entries: [
    { input: 'src/index', name: 'index' },
    { input: 'src/components/index', name: 'components/index' },
  ],
  externals: ['vue', 'element-plus', 'vue-agent', 'agent-protocol'],
});
