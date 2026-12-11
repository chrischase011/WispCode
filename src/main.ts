import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { applyPalette, palettes } from './themes/palette';
import './styles/main.scss';

// Paint the right theme before settings load, to avoid a flash.
applyPalette(window.matchMedia('(prefers-color-scheme: dark)').matches ? palettes.dark : palettes.light);

createApp(App).use(createPinia()).mount('#app');
