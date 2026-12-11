import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { defaultThemeFor } from './themes/builtin';
import { applyTheme } from './themes/palette';
import './styles/main.scss';

// Paint the right theme before settings load, to avoid a flash.
applyTheme(defaultThemeFor(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

createApp(App).use(createPinia()).mount('#app');
