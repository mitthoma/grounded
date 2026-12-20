// The page tests import .vue files, which only Vite knows how to read.
declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent;
  export default component;
}
